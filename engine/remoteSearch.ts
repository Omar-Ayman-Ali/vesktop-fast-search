/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { TTLMap } from "@utils/TTLMap";
import { ChannelStore, GuildStore, RestAPI, SortedGuildStore } from "@webpack/common";

import { settings } from "../settings";
import type { MessageResult, ParsedQuery, SearchScope, SortMode } from "../types";
import { getChannelLabel, getUserAvatar } from "../utils/navigation";
import { snowflakeToTimestamp } from "../utils/snowflake";
import { indexRawMessages, normalizeRawMessageForIndex } from "./localIndex";
import { matchesParsedQuery } from "./queryParser";

const SEARCH_CACHE_TTL_MS = 120_000;
const SEARCH_CACHE_MAX_ENTRIES = 100;
const searchCache = new TTLMap<string, CachedRemoteResponse>(SEARCH_CACHE_TTL_MS);

let dmTabsSupported = true;

interface CachedRemoteResponse {
    results: MessageResult[];
    totalResults: number | null;
    nextCursor: Record<string, unknown> | string | null;
    hasMore: boolean;
}

export interface RemoteSearchParams {
    parsed: ParsedQuery;
    scope: SearchScope;
    guildId?: string;
    channelId?: string;
    sort: SortMode;
    offset?: number;
    cursor?: Record<string, unknown> | string | null;
    resolvedAuthorIds: Set<string>;
    resolvedChannelIds: Set<string>;
    resolvedMentionIds: Set<string>;
    signal?: AbortSignal;
    onIndexing?: (indexing: boolean, detail?: string) => void;
    onBatch?: (batch: MessageResult[]) => void;
}

export interface RemoteSearchResult {
    results: MessageResult[];
    totalResults: number | null;
    hasMore: boolean;
    nextOffset: number;
    nextCursor: Record<string, unknown> | string | null;
    searchedGuildIds: string[];
    availableGuildIds: string[];
    latencyMs: number;
    fromCache: boolean;
}

function setCacheEntry(key: string, val: CachedRemoteResponse): void {
    if (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
        const firstKey = searchCache.keys().next().value;
        if (firstKey !== undefined) searchCache.delete(firstKey);
    }
    searchCache.set(key, val);
}

export function invalidateSearchCache(channelId?: string, guildId?: string): void {
    if (!channelId && !guildId) {
        searchCache.clear();
        return;
    }
    for (const key of Array.from(searchCache.keys())) {
        if (
            (channelId && key.includes(channelId)) ||
            (guildId && key.includes(guildId)) ||
            key.startsWith("dm_tabs|") ||
            key.includes("|all_dms|") ||
            key.includes("|everything|")
        ) {
            searchCache.delete(key);
        }
    }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
    }
}

function isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === "AbortError";
}

function getApiSupportedHasTypes(hasTypes: ParsedQuery["hasTypes"]): string[] {
    const allowed = new Set(["link", "embed", "file", "video", "image", "sound", "sticker", "poll", "forward"]);
    return hasTypes.filter(h => allowed.has(h));
}

export function canQueryRemoteApi(parsed: ParsedQuery, params: {
    resolvedAuthorIds: Set<string>;
    resolvedChannelIds: Set<string>;
    resolvedMentionIds: Set<string>;
}): boolean {
    if (parsed.apiContent.length >= 1) return true;
    if (parsed.orGroups.length > 0) return true;
    if (params.resolvedAuthorIds.size > 0) return true;
    if (params.resolvedChannelIds.size > 0) return true;
    if (params.resolvedMentionIds.size > 0) return true;
    if (parsed.hasTypes.length > 0) return true;
    if (parsed.pinned !== null) return true;
    if (parsed.minId !== null || parsed.maxId !== null) return true;
    return false;
}

function buildSearchFilterPayload(
    parsed: ParsedQuery,
    resolvedAuthorIds: Set<string>,
    resolvedMentionIds: Set<string>,
    contentOverride?: string,
): Record<string, any> {
    const payload: Record<string, any> = {};
    const content = contentOverride !== undefined ? contentOverride : parsed.apiContent;
    if (content) payload.content = content;

    if (resolvedAuthorIds.size === 1) {
        payload.author_id = Array.from(resolvedAuthorIds)[0];
    } else if (resolvedAuthorIds.size > 1) {
        payload.author_id = Array.from(resolvedAuthorIds).slice(0, 10);
    }

    if (resolvedMentionIds.size > 0) {
        payload.mentions = Array.from(resolvedMentionIds).slice(0, 5);
    }

    const apiHas = getApiSupportedHasTypes(parsed.hasTypes);
    if (apiHas.length > 0) payload.has = apiHas;

    if (parsed.pinned !== null) payload.pinned = parsed.pinned;
    if (parsed.minId) payload.min_id = parsed.minId;
    if (parsed.maxId) payload.max_id = parsed.maxId;

    return payload;
}

function mapRawHitToResult(raw: any, parsed: ParsedQuery, params: {
    resolvedAuthorIds: Set<string>;
    resolvedChannelIds: Set<string>;
    resolvedMentionIds: Set<string>;
    guildIdHint?: string;
}): MessageResult | null {
    const doc = normalizeRawMessageForIndex(raw, params.guildIdHint);
    if (!doc) return null;

    const evalRes = matchesParsedQuery(doc.contentNorm, doc.extraNorm, parsed, {
        authorId: doc.authorId,
        channelId: doc.channelId,
        ts: doc.ts,
        hasMask: doc.hasMask,
        pinned: doc.pinned,
        attachmentNames: doc.attachmentNames,
        mentionIds: doc.mentionIds,
        rawText: doc.content,
        resolvedAuthorIds: params.resolvedAuthorIds,
        resolvedChannelIds: params.resolvedChannelIds,
        resolvedMentionIds: params.resolvedMentionIds,
    });

    if (!evalRes.matched) return null;

    const label = getChannelLabel(doc.channelId);
    return {
        id: doc.id,
        channelId: doc.channelId,
        guildId: doc.guildId ?? label.guildId,
        channelName: label.name,
        guildName: label.guildName,
        isDm: label.isDm,
        authorId: doc.authorId,
        authorUsername: doc.authorUsername,
        authorDisplay: doc.authorDisplay,
        authorAvatarUrl: getUserAvatar(doc.authorId, doc.authorAvatar),
        content: doc.content,
        embedSummary: doc.embedSummary || undefined,
        attachments: doc.attachments,
        pinned: doc.pinned,
        timestampMs: doc.ts || snowflakeToTimestamp(doc.id),
        source: "api",
        score: evalRes.score,
        mentionIds: doc.mentionIds,
    };
}

function extractHitsAndIndex(
    groups: any[][],
    parsed: ParsedQuery,
    params: {
        resolvedAuthorIds: Set<string>;
        resolvedChannelIds: Set<string>;
        resolvedMentionIds: Set<string>;
        guildIdHint?: string;
    },
): MessageResult[] {
    const allRaw: any[] = [];
    const hitRaws: any[] = [];

    for (const group of groups) {
        if (!Array.isArray(group)) continue;
        for (const msg of group) {
            if (msg?.id) {
                allRaw.push(msg);
                if (msg.hit) hitRaws.push(msg);
            }
        }
        if (group.length > 0 && !group.some(m => m?.hit) && group[0]?.id) {
            hitRaws.push(group[0]);
        }
    }

    if (allRaw.length > 0) {
        indexRawMessages(allRaw, params.guildIdHint);
    }

    const mapped: MessageResult[] = [];
    for (const hit of hitRaws) {
        const res = mapRawHitToResult(hit, parsed, params);
        if (res) mapped.push(res);
    }
    return mapped;
}

async function executeWithRetry(
    doRequest: () => Promise<any>,
    signal?: AbortSignal,
    onIndexing?: (indexing: boolean, detail?: string) => void,
): Promise<any> {
    let indexAttempts = 0;
    let rateLimitAttempts = 0;

    while (true) {
        throwIfAborted(signal);
        try {
            const res = await doRequest();
            if (res?.status === 202) {
                indexAttempts++;
                if (indexAttempts > 3) {
                    onIndexing?.(false);
                    return res;
                }
                const retryAfter = Number(res?.headers?.["retry-after"] ?? res?.body?.retry_after ?? 2.5);
                const waitMs = Math.min(5000, Math.max(1200, Math.ceil((Number.isFinite(retryAfter) ? retryAfter : 2.5) * 1000)));
                onIndexing?.(true, "Discord is indexing older messages...");
                await sleep(waitMs, signal);
                continue;
            }
            onIndexing?.(false);
            return res;
        } catch (err: any) {
            if (isAbortError(err)) throw err;

            const status = Number(err?.status ?? err?.statusCode ?? 0);
            if (status === 202) {
                indexAttempts++;
                if (indexAttempts > 3) {
                    onIndexing?.(false);
                    return { body: err?.body ?? {} };
                }
                const retryAfter = Number(err?.body?.retry_after ?? 2.5);
                const waitMs = Math.min(5000, Math.max(1200, Math.ceil((Number.isFinite(retryAfter) ? retryAfter : 2.5) * 1000)));
                onIndexing?.(true, "Discord is indexing older messages...");
                await sleep(waitMs, signal);
                continue;
            }

            if (status === 429 && rateLimitAttempts < 2) {
                rateLimitAttempts++;
                const retryAfter = Number(err?.body?.retry_after ?? 1.5);
                const waitMs = Math.min(6000, Math.max(600, Math.ceil((Number.isFinite(retryAfter) ? retryAfter : 1.5) * 1000) + 150));
                await sleep(waitMs, signal);
                continue;
            }

            onIndexing?.(false);
            throw err;
        }
    }
}

async function fetchSingleEndpoint(
    url: string,
    query: Record<string, any>,
    params: RemoteSearchParams,
    guildIdHint?: string,
): Promise<CachedRemoteResponse> {
    const cacheKey = `${url}|${JSON.stringify(query)}|${params.parsed.raw}`;
    const cached = searchCache.get(cacheKey);
    if (cached) return cached;

    const res = await executeWithRetry(
        () => RestAPI.get({ url, query, oldFormErrors: true }),
        params.signal,
        params.onIndexing,
    );

    const body = res?.body ?? {};
    const groups: any[][] = Array.isArray(body.messages) ? body.messages : [];
    const totalResults = typeof body.total_results === "number" ? body.total_results : null;

    const results = extractHitsAndIndex(groups, params.parsed, {
        resolvedAuthorIds: params.resolvedAuthorIds,
        resolvedChannelIds: params.resolvedChannelIds,
        resolvedMentionIds: params.resolvedMentionIds,
        guildIdHint,
    });

    const offset = Number(query.offset ?? 0);
    const hasMore = totalResults !== null ? offset + groups.length < totalResults : groups.length >= 25;

    const response: CachedRemoteResponse = {
        results,
        totalResults,
        nextCursor: null,
        hasMore,
    };

    setCacheEntry(cacheKey, response);
    return response;
}

async function fetchDmTabs(
    params: RemoteSearchParams,
    filterPayload: Record<string, any>,
): Promise<CachedRemoteResponse> {
    const includeNsfw = settings?.store?.includeNsfw !== false;
    const channelIds = params.resolvedChannelIds.size > 0
        ? Array.from(params.resolvedChannelIds).slice(0, 15)
        : undefined;

    const tabQuery: Record<string, any> = {
        sort_by: "timestamp",
        sort_order: params.sort === "oldest" ? "asc" : "desc",
        ...filterPayload,
        limit: 25,
    };
    if (typeof tabQuery.author_id === "string") {
        tabQuery.author_id = [tabQuery.author_id];
    }
    if (params.cursor) tabQuery.cursor = params.cursor;

    const body: Record<string, any> = {
        include_nsfw: includeNsfw,
        ...(channelIds ? { channel_ids: channelIds } : {}),
        tabs: {
            messages: tabQuery,
        },
        track_exact_total_hits: false,
    };

    const cacheKey = `dm_tabs|${JSON.stringify(body)}|${params.parsed.raw}`;
    const cached = searchCache.get(cacheKey);
    if (cached) return cached;

    const res = await executeWithRetry(
        () => RestAPI.post({
            url: "/users/@me/messages/search/tabs",
            body,
            oldFormErrors: true,
        }),
        params.signal,
        params.onIndexing,
    );

    const msgTab = res?.body?.tabs?.messages ?? {};
    const groups: any[][] = Array.isArray(msgTab.messages) ? msgTab.messages : [];
    const totalResults = typeof msgTab.total_results === "number" ? msgTab.total_results : null;
    const rawCursor = msgTab.cursor;
    const nextCursor: Record<string, unknown> | string | null = rawCursor == null
        ? null
        : typeof rawCursor === "object"
            ? (Object.keys(rawCursor).length > 0 ? rawCursor as Record<string, unknown> : null)
            : (String(rawCursor).length > 0 ? String(rawCursor) : null);

    const results = extractHitsAndIndex(groups, params.parsed, {
        resolvedAuthorIds: params.resolvedAuthorIds,
        resolvedChannelIds: params.resolvedChannelIds,
        resolvedMentionIds: params.resolvedMentionIds,
    });

    const response: CachedRemoteResponse = {
        results,
        totalResults,
        nextCursor,
        hasMore: Boolean(nextCursor) || (totalResults !== null && groups.length < totalResults && groups.length >= 25),
    };

    setCacheEntry(cacheKey, response);
    return response;
}

async function fetchActiveDmsFallback(
    params: RemoteSearchParams,
    filterPayload: Record<string, any>,
): Promise<CachedRemoteResponse> {
    let targetIds: string[] = [];
    if (params.resolvedChannelIds.size > 0) {
        targetIds = Array.from(params.resolvedChannelIds).slice(0, 10);
    } else {
        try {
            targetIds = (ChannelStore?.getSortedPrivateChannels?.() ?? [])
                .map(c => c.id)
                .filter(Boolean)
                .slice(0, 10);
        } catch {
            targetIds = [];
        }
    }

    if (targetIds.length === 0) {
        return { results: [], totalResults: 0, nextCursor: null, hasMore: false };
    }

    const collected: MessageResult[] = [];
    let total = 0;

    for (let i = 0; i < targetIds.length; i += 2) {
        throwIfAborted(params.signal);
        const pair = targetIds.slice(i, i + 2);
        const batchResults = await Promise.all(pair.map(async dmId => {
            try {
                const query: Record<string, any> = {
                    sort_by: "timestamp",
                    sort_order: params.sort === "oldest" ? "asc" : "desc",
                    offset: params.offset ?? 0,
                    ...filterPayload,
                };
                return await fetchSingleEndpoint(`/channels/${dmId}/messages/search`, query, params);
            } catch (err) {
                if (isAbortError(err)) throw err;
                return { results: [], totalResults: 0, nextCursor: null, hasMore: false };
            }
        }));

        const batchHits: MessageResult[] = [];
        for (const r of batchResults) {
            if (r.totalResults) total += r.totalResults;
            batchHits.push(...r.results);
        }
        if (batchHits.length > 0) {
            collected.push(...batchHits);
            params.onBatch?.(batchHits);
        }

        if (i + 2 < targetIds.length) {
            await sleep(350, params.signal);
        }
    }

    return {
        results: collected,
        totalResults: total,
        nextCursor: null,
        hasMore: false,
    };
}

async function searchAllDms(
    params: RemoteSearchParams,
    filterPayload: Record<string, any>,
): Promise<CachedRemoteResponse> {
    if (dmTabsSupported) {
        try {
            return await fetchDmTabs(params, filterPayload);
        } catch (err: any) {
            if (isAbortError(err)) throw err;
            const status = Number(err?.status ?? err?.statusCode ?? 0);
            if (status === 400 || status === 403 || status === 404) {
                dmTabsSupported = false;
            } else {
                throw err;
            }
        }
    }
    return fetchActiveDmsFallback(params, filterPayload);
}

function getPrioritizedGuildIds(currentGuildId?: string): string[] {
    const ordered: string[] = [];
    const seen = new Set<string>();

    const push = (id?: string) => {
        if (id && !seen.has(id)) {
            seen.add(id);
            ordered.push(id);
        }
    };

    push(currentGuildId);

    try {
        for (const id of SortedGuildStore?.getFlattenedGuildIds?.() ?? []) {
            push(id);
        }
        for (const g of GuildStore?.getGuildsArray?.() ?? []) {
            push(g.id);
        }
    } catch {
        // Ignore store read error
    }

    return ordered;
}

function expandContentVariants(parsed: ParsedQuery, params: RemoteSearchParams): string[] | null {
    if (
        !parsed.apiContent &&
        parsed.orGroups.length > 0 &&
        params.resolvedAuthorIds.size === 0 &&
        params.resolvedChannelIds.size === 0 &&
        params.resolvedMentionIds.size === 0 &&
        parsed.hasTypes.length === 0 &&
        parsed.pinned === null &&
        !parsed.minId &&
        !parsed.maxId
    ) {
        return parsed.orGroups[0].slice(0, 3);
    }
    return null;
}

function deduplicateResults(items: MessageResult[]): MessageResult[] {
    const seen = new Map<string, MessageResult>();
    for (const item of items) {
        if (!seen.has(item.id)) seen.set(item.id, item);
    }
    return Array.from(seen.values());
}

export async function searchRemoteApi(params: RemoteSearchParams): Promise<RemoteSearchResult> {
    const startMs = performance.now();
    throwIfAborted(params.signal);

    const includeNsfw = settings?.store?.includeNsfw !== false;
    const sortOrder = params.sort === "oldest" ? "asc" : "desc";
    const offset = params.offset ?? 0;

    const variants = expandContentVariants(params.parsed, params);
    const contentList = variants ?? [params.parsed.apiContent];

    const availableGuildIds = getPrioritizedGuildIds(params.guildId);
    const searchedGuildIds: string[] = [];

    if (params.scope === "current_channel") {
        if (!params.channelId) {
            return {
                results: [],
                totalResults: 0,
                hasMore: false,
                nextOffset: 0,
                nextCursor: null,
                searchedGuildIds: [],
                availableGuildIds,
                latencyMs: 0,
                fromCache: false,
            };
        }

        const responses = await Promise.all(contentList.map(c => {
            const filters = buildSearchFilterPayload(
                params.parsed,
                params.resolvedAuthorIds,
                params.resolvedMentionIds,
                c,
            );
            const url = params.guildId
                ? `/guilds/${params.guildId}/messages/search`
                : `/channels/${params.channelId}/messages/search`;
            const query: Record<string, any> = {
                sort_by: "timestamp",
                sort_order: sortOrder,
                offset,
                ...(includeNsfw ? { include_nsfw: true } : {}),
                ...(params.guildId ? { channel_id: params.channelId } : {}),
                ...filters,
            };
            return fetchSingleEndpoint(url, query, params, params.guildId);
        }));

        const merged = deduplicateResults(responses.flatMap(r => r.results));
        const total = responses.reduce((acc, r) => acc + (r.totalResults ?? 0), 0);
        if (params.guildId) searchedGuildIds.push(params.guildId);

        return {
            results: merged,
            totalResults: responses.some(r => r.totalResults !== null) ? total : null,
            hasMore: responses.some(r => r.hasMore),
            nextOffset: offset + 25,
            nextCursor: null,
            searchedGuildIds,
            availableGuildIds,
            latencyMs: performance.now() - startMs,
            fromCache: false,
        };
    }

    if (params.scope === "current_guild") {
        if (!params.guildId) {
            return {
                results: [],
                totalResults: 0,
                hasMore: false,
                nextOffset: 0,
                nextCursor: null,
                searchedGuildIds: [],
                availableGuildIds,
                latencyMs: 0,
                fromCache: false,
            };
        }

        const channelIds = Array.from(params.resolvedChannelIds).slice(0, 10);
        const responses = await Promise.all(contentList.map(c => {
            const filters = buildSearchFilterPayload(
                params.parsed,
                params.resolvedAuthorIds,
                params.resolvedMentionIds,
                c,
            );
            const query: Record<string, any> = {
                sort_by: "timestamp",
                sort_order: sortOrder,
                offset,
                ...(includeNsfw ? { include_nsfw: true } : {}),
                ...(channelIds.length === 1 ? { channel_id: channelIds[0] } : channelIds.length > 1 ? { channel_id: channelIds } : {}),
                ...filters,
            };
            return fetchSingleEndpoint(`/guilds/${params.guildId}/messages/search`, query, params, params.guildId);
        }));

        const merged = deduplicateResults(responses.flatMap(r => r.results));
        const total = responses.reduce((acc, r) => acc + (r.totalResults ?? 0), 0);
        searchedGuildIds.push(params.guildId);

        return {
            results: merged,
            totalResults: responses.some(r => r.totalResults !== null) ? total : null,
            hasMore: responses.some(r => r.hasMore),
            nextOffset: offset + 25,
            nextCursor: null,
            searchedGuildIds,
            availableGuildIds,
            latencyMs: performance.now() - startMs,
            fromCache: false,
        };
    }

    if (params.scope === "all_dms") {
        const responses = await Promise.all(contentList.map(c => {
            const filters = buildSearchFilterPayload(
                params.parsed,
                params.resolvedAuthorIds,
                params.resolvedMentionIds,
                c,
            );
            return searchAllDms(params, filters);
        }));

        const merged = deduplicateResults(responses.flatMap(r => r.results));
        const total = responses.reduce((acc, r) => acc + (r.totalResults ?? 0), 0);
        const nextCursor = responses[0]?.nextCursor ?? null;

        return {
            results: merged,
            totalResults: responses.some(r => r.totalResults !== null) ? total : null,
            hasMore: responses.some(r => r.hasMore),
            nextOffset: offset + 25,
            nextCursor,
            searchedGuildIds: [],
            availableGuildIds,
            latencyMs: performance.now() - startMs,
            fromCache: false,
        };
    }

    // scope === "everything": search All DMs + current guild (or top 3 servers if not in a guild) in parallel
    const initialGuilds = params.guildId
        ? [params.guildId]
        : availableGuildIds.slice(0, 3);

    const tasks: Array<Promise<MessageResult[]>> = [];

    // All DMs task
    tasks.push((async () => {
        try {
            const filters = buildSearchFilterPayload(
                params.parsed,
                params.resolvedAuthorIds,
                params.resolvedMentionIds,
                contentList[0],
            );
            const res = await searchAllDms(params, filters);
            if (res.results.length > 0) params.onBatch?.(res.results);
            return res.results;
        } catch (err) {
            if (isAbortError(err)) throw err;
            return [];
        }
    })());

    // Initial guilds task
    for (const gid of initialGuilds) {
        searchedGuildIds.push(gid);
        tasks.push((async () => {
            try {
                const filters = buildSearchFilterPayload(
                    params.parsed,
                    params.resolvedAuthorIds,
                    params.resolvedMentionIds,
                    contentList[0],
                );
                const query: Record<string, any> = {
                    sort_by: "timestamp",
                    sort_order: sortOrder,
                    offset: 0,
                    ...(includeNsfw ? { include_nsfw: true } : {}),
                    ...filters,
                };
                const res = await fetchSingleEndpoint(`/guilds/${gid}/messages/search`, query, params, gid);
                if (res.results.length > 0) params.onBatch?.(res.results);
                return res.results;
            } catch (err) {
                if (isAbortError(err)) throw err;
                return [];
            }
        })());
    }

    const parts = await Promise.all(tasks);
    const merged = deduplicateResults(parts.flat());

    return {
        results: merged,
        totalResults: merged.length,
        hasMore: false,
        nextOffset: 25,
        nextCursor: null,
        searchedGuildIds,
        availableGuildIds,
        latencyMs: performance.now() - startMs,
        fromCache: false,
    };
}

export async function searchAdditionalGuilds(
    params: RemoteSearchParams,
    alreadySearchedIds: string[],
    batchLimit: number | "all" = 4,
    onGuildSearched?: (guildId: string) => void,
): Promise<{
    results: MessageResult[];
    newlySearchedIds: string[];
}> {
    const alreadySet = new Set(alreadySearchedIds);
    const available = getPrioritizedGuildIds(params.guildId);
    const allRemaining = available.filter(id => !alreadySet.has(id));
    const remaining = batchLimit === "all" ? allRemaining : allRemaining.slice(0, batchLimit);

    if (remaining.length === 0) {
        return { results: [], newlySearchedIds: [] };
    }

    const includeNsfw = settings?.store?.includeNsfw !== false;
    const sortOrder = params.sort === "oldest" ? "asc" : "desc";
    const filters = buildSearchFilterPayload(
        params.parsed,
        params.resolvedAuthorIds,
        params.resolvedMentionIds,
    );

    const collected: MessageResult[] = [];
    const newlySearchedIds: string[] = [];

    for (let i = 0; i < remaining.length; i += 2) {
        throwIfAborted(params.signal);
        const chunk = remaining.slice(i, i + 2);
        await Promise.all(chunk.map(async gid => {
            newlySearchedIds.push(gid);
            try {
                const query: Record<string, any> = {
                    sort_by: "timestamp",
                    sort_order: sortOrder,
                    offset: 0,
                    ...(includeNsfw ? { include_nsfw: true } : {}),
                    ...filters,
                };
                const res = await fetchSingleEndpoint(`/guilds/${gid}/messages/search`, query, params, gid);
                if (res.results.length > 0) {
                    collected.push(...res.results);
                    params.onBatch?.(res.results);
                }
            } catch (err) {
                if (isAbortError(err)) throw err;
            } finally {
                if (!params.signal?.aborted) {
                    onGuildSearched?.(gid);
                }
            }
        }));

        if (i + 2 < remaining.length) {
            await sleep(300, params.signal);
        }
    }

    return {
        results: deduplicateResults(collected),
        newlySearchedIds,
    };
}
