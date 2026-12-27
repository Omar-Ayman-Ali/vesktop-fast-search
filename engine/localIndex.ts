/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChannelStore, MessageCache, RestAPI, UserStore } from "@webpack/common";

import { settings } from "../settings";
import type {
    IndexedAttachment,
    IndexedMessage,
    MessageResult,
    ParsedQuery,
    SearchScope,
    SortMode,
} from "../types";
import { getChannelLabel, getUserAvatar } from "../utils/navigation";
import { snowflakeToTimestamp } from "../utils/snowflake";
import {
    HAS_MASK,
    hasAnyQueryCriteria,
    matchesParsedQuery,
    normalizeGuildId,
    normalizeText,
    tokenize,
} from "./queryParser";

const DB_NAME = "VesktopFastSearchDB";
const DB_VERSION = 1;
const STORE_NAME = "messages";
const FLUSH_DEBOUNCE_MS = 2000;

const docs = new Map<string, IndexedMessage>();
const invertedIndex = new Map<string, Set<string>>();
const channelIndex = new Map<string, Set<string>>();
const docTokens = new Map<string, string[]>();

const pendingUpserts = new Set<string>();
const pendingDeletes = new Set<string>();

let dbPromise: Promise<IDBDatabase | null> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let hydrated = false;
let seededCache = false;

function isLocalIndexEnabled(): boolean {
    try {
        return settings?.store?.enableLocalIndex !== false;
    } catch {
        return true;
    }
}

function getMaxIndexedLimit(): number {
    try {
        const val = Number(settings?.store?.maxIndexedMessages);
        return Number.isFinite(val) && val >= 5000 ? val : 50000;
    } catch {
        return 50000;
    }
}

function openDatabase(): Promise<IDBDatabase | null> {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") {
        dbPromise = Promise.resolve(null);
        return dbPromise;
    }

    dbPromise = new Promise<IDBDatabase | null>(resolve => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
                    store.createIndex("ts", "ts", { unique: false });
                    store.createIndex("channelId", "channelId", { unique: false });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
    return dbPromise;
}

function removeFromMemoryIndices(id: string): void {
    const existing = docs.get(id);
    if (!existing) return;

    const prevTokens = docTokens.get(id);
    if (prevTokens) {
        for (const tok of prevTokens) {
            const posting = invertedIndex.get(tok);
            if (posting) {
                posting.delete(id);
                if (posting.size === 0) invertedIndex.delete(tok);
            }
        }
        docTokens.delete(id);
    }

    const chSet = channelIndex.get(existing.channelId);
    if (chSet) {
        chSet.delete(id);
        if (chSet.size === 0) channelIndex.delete(existing.channelId);
    }

    docs.delete(id);
}

function addToMemoryIndices(doc: IndexedMessage): void {
    if (docs.has(doc.id)) {
        removeFromMemoryIndices(doc.id);
    }

    docs.set(doc.id, doc);

    let chSet = channelIndex.get(doc.channelId);
    if (!chSet) {
        chSet = new Set<string>();
        channelIndex.set(doc.channelId, chSet);
    }
    chSet.add(doc.id);

    const combined = doc.extraNorm ? `${doc.contentNorm} ${doc.extraNorm}` : doc.contentNorm;
    const rawTokens = tokenize(combined);
    const uniqueTokens = Array.from(new Set(rawTokens));
    docTokens.set(doc.id, uniqueTokens);

    for (const tok of uniqueTokens) {
        let posting = invertedIndex.get(tok);
        if (!posting) {
            posting = new Set<string>();
            invertedIndex.set(tok, posting);
        }
        posting.add(doc.id);
    }
}

function scheduleFlush(): void {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushPendingWrites();
    }, FLUSH_DEBOUNCE_MS);
}

export async function flushPendingWrites(): Promise<void> {
    if (pendingUpserts.size === 0 && pendingDeletes.size === 0) return;

    const upsertIds = Array.from(pendingUpserts);
    const deleteIds = Array.from(pendingDeletes);
    pendingUpserts.clear();
    pendingDeletes.clear();

    const db = await openDatabase();
    if (!db) return;

    await new Promise<void>(resolve => {
        try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            const store = tx.objectStore(STORE_NAME);
            for (const id of deleteIds) {
                store.delete(id);
            }
            for (const id of upsertIds) {
                const doc = docs.get(id);
                if (doc) store.put(doc);
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
        } catch {
            resolve();
        }
    });
}

function evictIfNeeded(maxCount: number): void {
    if (docs.size <= maxCount) return;

    const targetDrop = Math.max(1, Math.floor(docs.size * 0.1));
    const entries = Array.from(docs.values()).sort((a, b) => a.ts - b.ts);
    const toRemove = entries.slice(0, targetDrop);
    for (const doc of toRemove) {
        removeFromMemoryIndices(doc.id);
        pendingUpserts.delete(doc.id);
        pendingDeletes.add(doc.id);
    }
    if (toRemove.length > 0) scheduleFlush();
}

export function upsertIndexedDoc(doc: IndexedMessage, persist = false): void {
    addToMemoryIndices(doc);
    if (persist) {
        pendingDeletes.delete(doc.id);
        pendingUpserts.add(doc.id);
        scheduleFlush();
    }
}

function computeHasMask(raw: any, content: string, attachments: IndexedAttachment[], embeds: any[]): number {
    let mask = 0;
    if (/https?:\/\/[^\s<]+/i.test(content)) mask |= HAS_MASK.link;
    if (embeds.length > 0) {
        mask |= HAS_MASK.embed;
        for (const e of embeds) {
            if (e?.url) mask |= HAS_MASK.link;
            if (e?.type === "image" || e?.image?.url || e?.thumbnail?.url) mask |= HAS_MASK.image;
            if (e?.type === "video" || e?.video?.url) mask |= HAS_MASK.video;
        }
    }
    if (attachments.length > 0) {
        mask |= HAS_MASK.file;
        for (const att of attachments) {
            const ct = (att.contentType ?? "").toLowerCase();
            const fn = att.filename.toLowerCase();
            if (ct.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|svg)$/.test(fn)) mask |= HAS_MASK.image;
            else if (ct.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/.test(fn)) mask |= HAS_MASK.video;
            else if (ct.startsWith("audio/") || /\.(mp3|ogg|wav|flac|m4a)$/.test(fn)) mask |= HAS_MASK.sound;
        }
    }
    const stickers = raw?.stickerItems ?? raw?.sticker_items;
    if (Array.isArray(stickers) && stickers.length > 0) {
        mask |= HAS_MASK.sticker;
    }
    if (raw?.poll != null) mask |= HAS_MASK.poll;
    const snapshots = raw?.messageSnapshots ?? raw?.message_snapshots;
    if (Array.isArray(snapshots) && snapshots.length > 0) {
        mask |= HAS_MASK.forward;
    }
    return mask;
}

export function normalizeRawMessageForIndex(raw: any, guildIdHint?: string): IndexedMessage | null {
    if (!raw?.id || !raw?.channel_id) return null;

    const id = String(raw.id);
    const channelId = String(raw.channel_id);
    let guildId = normalizeGuildId(raw.guild_id) ?? normalizeGuildId(guildIdHint);
    if (!guildId) {
        try {
            guildId = normalizeGuildId(ChannelStore?.getChannel?.(channelId)?.guild_id);
        } catch {
            // Ignore when outside Discord runtime
        }
    }

    const author = raw.author ?? {};
    const authorId = String(author.id ?? raw.author_id ?? "");
    const authorUsername = String(author.username ?? "unknown");
    const authorDisplay = String(author.globalName ?? author.global_name ?? author.username ?? "unknown");
    const authorAvatar = author.avatar ? String(author.avatar) : null;

    const content = String(raw.content ?? "");
    const rawAttachments: any[] = Array.isArray(raw.attachments) ? raw.attachments : [];
    const attachments: IndexedAttachment[] = rawAttachments.map(a => ({
        filename: String(a.filename ?? "attachment"),
        url: a.url ? String(a.url) : undefined,
        contentType: a.content_type ? String(a.content_type) : a.contentType ? String(a.contentType) : undefined,
        size: typeof a.size === "number" ? a.size : undefined,
    }));

    const embeds: any[] = Array.isArray(raw.embeds) ? raw.embeds : [];
    const embedParts: string[] = [];
    for (const e of embeds) {
        if (e?.title) embedParts.push(String(e.title));
        if (e?.description) embedParts.push(String(e.description));
        if (e?.author?.name) embedParts.push(String(e.author.name));
        if (e?.footer?.text) embedParts.push(String(e.footer.text));
        if (e?.url) embedParts.push(String(e.url));
        if (Array.isArray(e?.fields)) {
            for (const f of e.fields) {
                if (f?.name) embedParts.push(String(f.name));
                if (f?.value) embedParts.push(String(f.value));
            }
        }
    }

    const snapshots: any[] = Array.isArray(raw.messageSnapshots ?? raw.message_snapshots)
        ? (raw.messageSnapshots ?? raw.message_snapshots)
        : [];
    for (const snap of snapshots) {
        if (snap?.message?.content) embedParts.push(String(snap.message.content));
    }

    const embedSummary = embedParts.join(" ").trim();
    const attachmentNames = attachments.map(a => a.filename);
    const extraText = [authorDisplay, authorUsername, ...attachmentNames, embedSummary]
        .filter(Boolean)
        .join(" ");

    let ts = 0;
    if (raw.timestamp) {
        const parsedTs = typeof raw.timestamp === "number"
            ? raw.timestamp
            : typeof raw.timestamp?.valueOf === "function"
                ? Number(raw.timestamp.valueOf())
                : Date.parse(String(raw.timestamp));
        if (Number.isFinite(parsedTs)) ts = parsedTs;
    }
    if (!ts) ts = snowflakeToTimestamp(id);

    const mentionIds: string[] = Array.isArray(raw.mentions)
        ? raw.mentions.map((m: any) => String(typeof m === "string" ? m : m?.id ?? "")).filter(Boolean)
        : [];

    const hasMask = computeHasMask(raw, content, attachments, embeds);

    return {
        id,
        channelId,
        guildId,
        authorId,
        authorUsername,
        authorDisplay,
        authorAvatar,
        content,
        contentNorm: normalizeText(content),
        extraNorm: normalizeText(extraText),
        ts,
        hasMask,
        pinned: Boolean(raw.pinned),
        attachmentNames,
        attachments,
        embedSummary,
        mentionIds,
    };
}

export function indexRawMessages(rawMessages: any[], guildIdHint?: string): number {
    if (!isLocalIndexEnabled() || !Array.isArray(rawMessages) || rawMessages.length === 0) return 0;

    let added = 0;
    for (const raw of rawMessages) {
        const doc = normalizeRawMessageForIndex(raw, guildIdHint);
        if (!doc) continue;
        upsertIndexedDoc(doc, true);
        added++;
    }

    if (added > 0) {
        evictIfNeeded(getMaxIndexedLimit());
    }
    return added;
}

export function removeIndexedMessages(ids: string[]): void {
    if (!ids.length) return;
    let changed = false;
    for (const id of ids) {
        if (docs.has(id)) {
            removeFromMemoryIndices(id);
            changed = true;
        }
        pendingUpserts.delete(id);
        pendingDeletes.add(id);
    }
    if (changed) scheduleFlush();
}

export function seedFromMessageCache(): number {
    if (!isLocalIndexEnabled() || seededCache) return 0;
    seededCache = true;

    try {
        const map = (MessageCache as any)?._channelMessages;
        if (!map) return 0;

        let total = 0;
        const iterateChannel = (channelMessages: any) => {
            const arr: any[] = channelMessages?._array ?? channelMessages?._messages ?? [];
            if (!Array.isArray(arr) || arr.length === 0) return;
            for (const msg of arr) {
                const doc = normalizeRawMessageForIndex(msg);
                if (doc && !docs.has(doc.id)) {
                    upsertIndexedDoc(doc, true);
                    total++;
                }
            }
        };

        if (map instanceof Map) {
            for (const chMsgs of map.values()) iterateChannel(chMsgs);
        } else if (typeof map === "object") {
            for (const key of Object.keys(map)) iterateChannel(map[key]);
        }

        if (total > 0) evictIfNeeded(getMaxIndexedLimit());
        return total;
    } catch {
        return 0;
    }
}

export async function initLocalIndex(): Promise<void> {
    if (!isLocalIndexEnabled()) return;

    const db = await openDatabase();
    if (db && !hydrated) {
        hydrated = true;
        await new Promise<void>(resolve => {
            try {
                const tx = db.transaction(STORE_NAME, "readonly");
                const store = tx.objectStore(STORE_NAME);
                const req = store.getAll();
                req.onsuccess = () => {
                    const rows = Array.isArray(req.result) ? req.result as IndexedMessage[] : [];
                    for (const row of rows) {
                        if (row?.id && !docs.has(row.id)) {
                            let normGuild = normalizeGuildId(row.guildId);
                            if (!normGuild) {
                                try {
                                    normGuild = normalizeGuildId(ChannelStore?.getChannel?.(row.channelId)?.guild_id);
                                } catch {
                                    // Ignore when outside Discord runtime
                                }
                            }
                            row.guildId = normGuild;
                            addToMemoryIndices(row);
                        }
                    }
                    evictIfNeeded(getMaxIndexedLimit());
                    resolve();
                };
                req.onerror = () => resolve();
            } catch {
                resolve();
            }
        });
    }

    seedFromMessageCache();
}

export function disposeLocalIndex(): void {
    if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    void flushPendingWrites();
}

export async function clearLocalIndex(): Promise<void> {
    docs.clear();
    invertedIndex.clear();
    channelIndex.clear();
    docTokens.clear();
    pendingUpserts.clear();
    pendingDeletes.clear();
    seededCache = false;

    const db = await openDatabase();
    if (!db) return;

    await new Promise<void>(resolve => {
        try {
            const tx = db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        } catch {
            resolve();
        }
    });
}

export function getLocalIndexStats(): { count: number; channelCount: number; hydrated: boolean; } {
    return {
        count: docs.size,
        channelCount: channelIndex.size,
        hydrated,
    };
}

function collectPrefixPostings(tokenPrefix: string): Set<string> {
    const exact = invertedIndex.get(tokenPrefix);
    const result = new Set<string>(exact ?? []);

    // Prefix expansion for partial keywords (e.g., "disc" matches "discord")
    if (tokenPrefix.length >= 2) {
        for (const [key, posting] of invertedIndex.entries()) {
            if (key.length > tokenPrefix.length && key.startsWith(tokenPrefix)) {
                for (const id of posting) result.add(id);
            }
        }
    }
    return result;
}

function intersectSets(a: Set<string>, b: Set<string>): Set<string> {
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    const out = new Set<string>();
    for (const item of small) {
        if (large.has(item)) out.add(item);
    }
    return out;
}

function resolveDocGuildId(doc: IndexedMessage): string | undefined {
    const direct = normalizeGuildId(doc.guildId);
    if (direct) return direct;
    try {
        return normalizeGuildId(ChannelStore?.getChannel?.(doc.channelId)?.guild_id);
    } catch {
        return undefined;
    }
}

function isDocDm(doc: IndexedMessage): boolean {
    if (resolveDocGuildId(doc)) return false;
    try {
        const ch = ChannelStore?.getChannel?.(doc.channelId);
        if (!ch) return true;
        return Boolean(ch.isDM?.() || ch.isGroupDM?.() || ch.type === 1 || ch.type === 3);
    } catch {
        return true;
    }
}

function toMessageResult(doc: IndexedMessage, score: number): MessageResult {
    const label = getChannelLabel(doc.channelId);
    let { authorDisplay, authorUsername } = doc;
    try {
        const user = doc.authorId ? UserStore?.getUser?.(doc.authorId) : undefined;
        if (user) {
            authorDisplay = user.globalName || user.username || authorDisplay;
            authorUsername = user.username || authorUsername;
        }
    } catch {
        // Ignore outside Discord runtime
    }

    return {
        id: doc.id,
        channelId: doc.channelId,
        guildId: resolveDocGuildId(doc) ?? normalizeGuildId(label.guildId),
        channelName: label.name,
        guildName: label.guildName,
        isDm: label.isDm,
        authorId: doc.authorId,
        authorUsername,
        authorDisplay,
        authorAvatarUrl: getUserAvatar(doc.authorId, doc.authorAvatar),
        content: doc.content,
        embedSummary: doc.embedSummary || undefined,
        attachments: doc.attachments,
        pinned: doc.pinned,
        timestampMs: doc.ts,
        source: "local",
        score,
        mentionIds: doc.mentionIds,
    };
}

export function searchLocalIndex(
    parsed: ParsedQuery,
    options: {
        scope: SearchScope;
        channelId?: string;
        guildId?: string;
        resolvedAuthorIds?: Set<string>;
        resolvedChannelIds?: Set<string>;
        resolvedMentionIds?: Set<string>;
        sort: SortMode;
        limit?: number;
    },
): { results: MessageResult[]; totalMatched: number; elapsedMs: number; } {
    const startMs = performance.now();
    if (!isLocalIndexEnabled() || !hasAnyQueryCriteria(parsed) || docs.size === 0) {
        return { results: [], totalMatched: 0, elapsedMs: 0 };
    }

    const limit = options.limit ?? 60;
    const hasChannelFilter = parsed.channelQueries.length > 0;
    let effectiveGuildId = normalizeGuildId(options.guildId);
    if (options.channelId) {
        try {
            const ch = ChannelStore?.getChannel?.(options.channelId);
            if (ch?.isDM?.() || ch?.isGroupDM?.() || ch?.isPrivate?.() || ch?.type === 1 || ch?.type === 3) {
                effectiveGuildId = undefined;
            } else if (!effectiveGuildId) {
                effectiveGuildId = normalizeGuildId(ch?.guild_id);
            }
        } catch {
            // Ignore when outside Discord runtime
        }
    }

    // Fail closed when required scope identifiers or explicit in: filters are unresolved
    if (hasChannelFilter && (!options.resolvedChannelIds || options.resolvedChannelIds.size === 0)) {
        return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
    }
    if (!hasChannelFilter && options.scope === "current_channel" && !options.channelId) {
        return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
    }
    if (options.scope === "current_guild" && !effectiveGuildId) {
        return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
    }

    // Step 1: Narrow candidate set via inverted index & channel index
    let candidateIds: Set<string> | null = null;

    if (hasChannelFilter && options.resolvedChannelIds) {
        const union = new Set<string>();
        for (const chId of options.resolvedChannelIds) {
            const chSet = channelIndex.get(chId);
            if (!chSet) continue;
            for (const id of chSet) union.add(id);
        }
        if (union.size === 0) {
            return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
        }
        candidateIds = union;
    } else if (options.scope === "current_channel" && options.channelId) {
        const chSet = channelIndex.get(options.channelId);
        if (!chSet || chSet.size === 0) {
            return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
        }
        candidateIds = new Set(chSet);
    }

    const indexTokens: string[] = [];
    for (const term of parsed.positiveTerms) {
        for (const tok of tokenize(term)) indexTokens.push(tok);
    }
    for (const phrase of parsed.quotedPhrases) {
        for (const tok of tokenize(phrase)) indexTokens.push(tok);
    }

    if (indexTokens.length > 0) {
        const postingSets = indexTokens.map(tok => collectPrefixPostings(tok));
        postingSets.sort((a, b) => a.size - b.size);

        for (const set of postingSets) {
            if (set.size === 0) {
                return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
            }
            candidateIds = candidateIds === null ? set : intersectSets(candidateIds, set);
            if (candidateIds.size === 0) {
                return { results: [], totalMatched: 0, elapsedMs: performance.now() - startMs };
            }
        }
    }

    const iterableDocs: Iterable<IndexedMessage> = candidateIds !== null
        ? (function* () {
            for (const id of candidateIds!) {
                const doc = docs.get(id);
                if (doc) yield doc;
            }
        })()
        : docs.values();

    const matched: Array<{ doc: IndexedMessage; score: number; }> = [];

    for (const doc of iterableDocs) {
        if (hasChannelFilter) {
            if (!options.resolvedChannelIds?.has(doc.channelId)) continue;
        } else if (options.scope === "current_channel") {
            if (!options.channelId || doc.channelId !== options.channelId) continue;
        }
        if (options.scope === "current_guild") {
            if (!effectiveGuildId || resolveDocGuildId(doc) !== effectiveGuildId) continue;
        }
        if (options.scope === "all_dms") {
            if (!isDocDm(doc)) continue;
        }

        const evalRes = matchesParsedQuery(doc.contentNorm, doc.extraNorm, parsed, {
            authorId: doc.authorId,
            channelId: doc.channelId,
            ts: doc.ts,
            hasMask: doc.hasMask,
            pinned: doc.pinned,
            attachmentNames: doc.attachmentNames,
            mentionIds: doc.mentionIds,
            rawText: doc.content,
            resolvedAuthorIds: options.resolvedAuthorIds,
            resolvedChannelIds: options.resolvedChannelIds,
            resolvedMentionIds: options.resolvedMentionIds,
        });

        if (evalRes.matched) {
            matched.push({ doc, score: evalRes.score });
        }
    }

    if (options.sort === "newest") {
        matched.sort((a, b) => b.doc.ts - a.doc.ts);
    } else if (options.sort === "oldest") {
        matched.sort((a, b) => a.doc.ts - b.doc.ts);
    } else {
        matched.sort((a, b) => b.score - a.score || b.doc.ts - a.doc.ts);
    }

    const results = matched.slice(0, limit).map(item => toMessageResult(item.doc, item.score));
    return {
        results,
        totalMatched: matched.length,
        elapsedMs: performance.now() - startMs,
    };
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

export async function indexChannelHistory(
    channelId: string,
    maxPages = 10,
    signal?: AbortSignal,
    onProgress?: (totalIndexed: number) => void,
): Promise<number> {
    if (!channelId || !RestAPI?.get) return 0;

    let beforeId = "";
    let totalAdded = 0;
    let guildIdHint: string | undefined;
    try {
        guildIdHint = normalizeGuildId(ChannelStore?.getChannel?.(channelId)?.guild_id);
    } catch {
        guildIdHint = undefined;
    }

    for (let page = 0; page < maxPages; page++) {
        if (signal?.aborted) break;

        const query: Record<string, any> = { limit: 100 };
        if (beforeId) query.before = beforeId;

        let res: any;
        try {
            res = await RestAPI.get({
                url: `/channels/${channelId}/messages`,
                query,
            });
        } catch (err: any) {
            const status = Number(err?.status ?? err?.statusCode ?? 0);
            if (status === 429) {
                const retryAfterSec = Number(err?.body?.retry_after ?? 1.5);
                const waitMs = Math.max(500, Math.ceil(retryAfterSec * 1000) + 150);
                await sleep(waitMs, signal);
                page--;
                continue;
            }
            break;
        }

        const rows: any[] = Array.isArray(res?.body) ? res.body : [];
        if (rows.length === 0) break;

        totalAdded += indexRawMessages(rows, guildIdHint);
        onProgress?.(totalAdded);

        const oldest = rows[rows.length - 1];
        if (!oldest?.id || rows.length < 100) break;
        beforeId = String(oldest.id);

        if (page + 1 < maxPages) {
            await sleep(400, signal);
        }
    }

    return totalAdded;
}
