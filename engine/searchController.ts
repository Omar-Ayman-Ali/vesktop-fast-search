/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    ChannelStore,
    SelectedChannelStore,
    SelectedGuildStore,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "@webpack/common";

import { getDefaultScopeSetting, settings } from "../settings";
import type {
    ActiveTokenInfo,
    AutocompleteSuggestion,
    EntityResult,
    MessageResult,
    ParsedQuery,
    RemoteSearchState,
    ResultCategory,
    SearchScope,
    SortMode,
} from "../types";
import { jumpToChannel, jumpToGuild, jumpToMessage, openDmWithUser } from "../utils/navigation";
import {
    getAutocompleteSuggestions,
    resolveAuthorQueryToIds,
    resolveChannelQueryToIds,
    searchEntities,
} from "./entitySearch";
import { indexChannelHistory, searchLocalIndex, seedFromMessageCache } from "./localIndex";
import { getActiveTokenAtCursor, hasAnyQueryCriteria, normalizeGuildId, parseSearchQuery } from "./queryParser";
import {
    loadRecentSearches,
    removeRecentSearch,
    saveRecentSearch,
} from "./recentSearches";
import {
    canQueryRemoteApi,
    searchAdditionalGuilds,
    searchRemoteApi,
} from "./remoteSearch";

export interface HeaderBarHandle {
    focus: (initialScope?: SearchScope) => void;
    close: () => void;
}

export interface SpotlightState {
    open: boolean;
    scope: SearchScope;
    initialQuery: string;
    guildId?: string;
    channelId?: string;
}

let activeHeaderBar: HeaderBarHandle | null = null;
let spotlightState: SpotlightState = {
    open: false,
    scope: "everything",
    initialQuery: "",
};
const spotlightListeners = new Set<(state: SpotlightState) => void>();

// Queries already sent to the API. Repeating one skips the debounce, as it is normally cached.
const sentRemoteQueries = new Set<string>();

function emitSpotlight(): void {
    for (const listener of spotlightListeners) {
        try {
            listener(spotlightState);
        } catch {
            // Ignore listener errors
        }
    }
}

export function registerHeaderBar(handle: HeaderBarHandle): void {
    activeHeaderBar = handle;
}

export function unregisterHeaderBar(handle: HeaderBarHandle): void {
    if (activeHeaderBar === handle) {
        activeHeaderBar = null;
    }
}

export function subscribeSpotlight(listener: (state: SpotlightState) => void): () => void {
    spotlightListeners.add(listener);
    listener(spotlightState);
    return () => spotlightListeners.delete(listener);
}

export function resolveEffectiveContext(
    guildId?: string | null,
    channelId?: string | null,
    allowSelectedFallback = false,
): { guildId?: string; channelId?: string; } {
    let resolvedChannelId = channelId ? String(channelId) : undefined;
    let resolvedGuildId = normalizeGuildId(guildId);

    if (resolvedChannelId) {
        try {
            const ch = ChannelStore?.getChannel?.(resolvedChannelId);
            if (ch?.isDM?.() || ch?.isGroupDM?.() || ch?.isPrivate?.() || ch?.type === 1 || ch?.type === 3) {
                resolvedGuildId = undefined;
            } else {
                const chGuildId = normalizeGuildId(ch?.guild_id);
                if (chGuildId) resolvedGuildId = chGuildId;
            }
        } catch {
            // Ignore store access errors
        }
        return { guildId: resolvedGuildId, channelId: resolvedChannelId };
    }

    if (allowSelectedFallback) {
        try {
            const selectedChannelId = SelectedChannelStore?.getChannelId?.();
            if (selectedChannelId) {
                const ch = typeof ChannelStore?.getChannel === "function"
                    ? ChannelStore.getChannel(selectedChannelId)
                    : undefined;
                if (ch) {
                    const isPrivate = Boolean(
                        ch.isDM?.() || ch.isGroupDM?.() || ch.isPrivate?.() || ch.type === 1 || ch.type === 3,
                    );
                    const chGuildId = isPrivate ? undefined : normalizeGuildId(ch.guild_id);
                    if (!resolvedGuildId || chGuildId === resolvedGuildId) {
                        resolvedChannelId = String(selectedChannelId);
                        resolvedGuildId = isPrivate ? undefined : (resolvedGuildId ?? chGuildId);
                    }
                } else if (typeof ChannelStore?.getChannel !== "function") {
                    resolvedChannelId = String(selectedChannelId);
                }
            }
            if (!resolvedGuildId && !resolvedChannelId) {
                resolvedGuildId = normalizeGuildId(SelectedGuildStore?.getGuildId?.());
            }
        } catch {
            // Ignore store access errors
        }
    }

    return { guildId: resolvedGuildId, channelId: resolvedChannelId };
}

export function openSpotlight(opts?: {
    scope?: SearchScope;
    initialQuery?: string;
    guildId?: string;
    channelId?: string;
}): void {
    const rawChannelId = opts?.channelId ?? SelectedChannelStore?.getChannelId?.() ?? undefined;
    const rawGuildId = opts?.guildId ?? SelectedGuildStore?.getGuildId?.() ?? undefined;
    const resolved = resolveEffectiveContext(rawGuildId, rawChannelId, false);
    const allowed = getAvailableScopes(resolved.guildId, resolved.channelId);
    const requestedScope = opts?.scope ?? "everything";
    const scope = allowed.includes(requestedScope) ? requestedScope : allowed[0];

    activeHeaderBar?.close();
    spotlightState = {
        open: true,
        scope,
        initialQuery: opts?.initialQuery ?? "",
        guildId: resolved.guildId,
        channelId: resolved.channelId,
    };
    emitSpotlight();
}

export function closeSpotlight(): void {
    if (!spotlightState.open) return;
    spotlightState = {
        ...spotlightState,
        open: false,
    };
    emitSpotlight();
}

export function isSpotlightOpen(): boolean {
    return spotlightState.open;
}

export function handleFocusSearchEvent(prefillCurrentChannel: boolean): void {
    const resolved = resolveEffectiveContext(
        SelectedGuildStore?.getGuildId?.(),
        SelectedChannelStore?.getChannelId?.(),
        true,
    );
    const allowed = getAvailableScopes(resolved.guildId, resolved.channelId);
    const defaultScope = getDefaultScopeSetting();
    const targetScope: SearchScope = prefillCurrentChannel && resolved.channelId
        ? (allowed.includes(defaultScope) ? defaultScope : allowed[0])
        : "everything";

    if (prefillCurrentChannel && settings.store.replaceHeaderSearchBar && activeHeaderBar) {
        activeHeaderBar.focus(targetScope);
        return;
    }

    openSpotlight({
        scope: targetScope,
        guildId: resolved.guildId,
        channelId: resolved.channelId,
    });
}

export type FlattenedResultItem =
    | { kind: "entity"; entity: EntityResult; }
    | { kind: "message"; message: MessageResult; };

const INITIAL_REMOTE_STATE: RemoteSearchState = {
    loading: false,
    indexing: false,
    indexingMessage: undefined,
    error: null,
    totalResults: null,
    hasMore: false,
    nextOffset: 0,
    nextCursor: null,
    searchedGuildsCount: 0,
    totalGuildsAvailable: 0,
    latencyMs: null,
};

function mergeMessageResults(
    localResults: MessageResult[],
    remoteResults: MessageResult[],
    sort: SortMode,
): MessageResult[] {
    const byId = new Map<string, MessageResult>();

    for (const msg of localResults) {
        byId.set(msg.id, msg);
    }

    for (const msg of remoteResults) {
        const existing = byId.get(msg.id);
        if (existing) {
            byId.set(msg.id, {
                ...existing,
                ...msg,
                source: "both",
                score: Math.max(existing.score, msg.score) + 15,
            });
        } else {
            byId.set(msg.id, msg);
        }
    }

    const merged = Array.from(byId.values());
    if (sort === "newest") {
        merged.sort((a, b) => b.timestampMs - a.timestampMs);
    } else if (sort === "oldest") {
        merged.sort((a, b) => a.timestampMs - b.timestampMs);
    } else {
        merged.sort((a, b) => b.score - a.score || b.timestampMs - a.timestampMs);
    }
    return merged;
}

export function getAvailableScopes(guildId?: string | null, channelId?: string | null): SearchScope[] {
    const scopes: SearchScope[] = [];
    if (channelId) scopes.push("current_channel");
    if (normalizeGuildId(guildId)) scopes.push("current_guild");
    scopes.push("all_dms", "everything");
    return scopes;
}

export function useFastSearch(options: {
    guildId?: string;
    channelId?: string;
    initialScope: SearchScope;
    isOpen: boolean;
    onClose?: () => void;
    allowSelectedFallback?: boolean;
}) {
    const {
        guildId: rawGuildId,
        channelId: rawChannelId,
        initialScope,
        isOpen,
        onClose,
        allowSelectedFallback = false,
    } = options;

    const effectiveContext = resolveEffectiveContext(rawGuildId, rawChannelId, allowSelectedFallback);
    const guildId = effectiveContext.guildId;
    const channelId = effectiveContext.channelId;
    const availableScopes = useMemo(
        () => getAvailableScopes(guildId, channelId),
        [guildId, channelId],
    );

    const [query, setQuery] = useState("");
    const [cursorPos, setCursorPos] = useState(0);
    const [scope, setScopeState] = useState<SearchScope>(
        availableScopes.includes(initialScope) ? initialScope : availableScopes[0],
    );
    const setScope = useCallback((next: SearchScope) => {
        setScopeState(availableScopes.includes(next) ? next : availableScopes[0]);
    }, [availableScopes]);
    const [sort, setSort] = useState<SortMode>("newest");
    const [category, setCategory] = useState<ResultCategory>("all");

    const [localResults, setLocalResults] = useState<MessageResult[]>([]);
    const [localElapsedMs, setLocalElapsedMs] = useState<number>(0);
    const [remoteResults, setRemoteResults] = useState<MessageResult[]>([]);
    const [remoteState, setRemoteState] = useState<RemoteSearchState>(INITIAL_REMOTE_STATE);

    const [entityResults, setEntityResults] = useState<{
        channels: EntityResult[];
        people: EntityResult[];
        servers: EntityResult[];
        elapsedMs: number;
    }>({ channels: [], people: [], servers: [], elapsedMs: 0 });

    const [recentSearches, setRecentSearches] = useState<string[]>([]);
    const [selectedIndex, setSelectedIndex] = useState<number>(0);
    const [autocompleteIndex, setAutocompleteIndex] = useState<number>(0);

    const [isIndexingChannel, setIsIndexingChannel] = useState(false);
    const [channelIndexProgress, setChannelIndexProgress] = useState(0);
    const channelIndexerAbortRef = useRef<AbortController | null>(null);

    const searchedGuildIdsRef = useRef<string[]>([]);
    const remoteAbortRef = useRef<AbortController | null>(null);
    const requestSeqRef = useRef(0);

    // Sync initial scope when chat context changes
    useEffect(() => {
        if (!availableScopes.includes(initialScope)) {
            setScopeState(availableScopes[0]);
        } else {
            setScopeState(initialScope);
        }
    }, [guildId, channelId, initialScope, availableScopes]);

    // Immediately abort in-flight remote calls and drop stale results on context/scope/sort changes
    useEffect(() => {
        remoteAbortRef.current?.abort();
        remoteAbortRef.current = null;
        requestSeqRef.current++;
        searchedGuildIdsRef.current = [];
        setRemoteResults([]);
        setRemoteState(INITIAL_REMOTE_STATE);
    }, [guildId, channelId, scope, sort]);

    useEffect(() => {
        if (!isOpen) return;
        seedFromMessageCache();
        void loadRecentSearches().then(setRecentSearches);
    }, [isOpen]);

    const parsed: ParsedQuery = useMemo(() => parseSearchQuery(query), [query]);

    useEffect(() => {
        if (parsed.entityType) {
            setCategory(parsed.entityType);
        } else if (scope === "current_channel") {
            setCategory("all");
        }
    }, [parsed.entityType, scope]);

    const resolvedAuthorIds = useMemo(() => {
        const set = new Set<string>();
        for (const aq of parsed.authorQueries) {
            for (const id of resolveAuthorQueryToIds(aq, guildId, channelId)) {
                set.add(id);
            }
        }
        return set;
    }, [parsed.authorQueries, guildId, channelId]);

    const resolvedChannelIds = useMemo(() => {
        const set = new Set<string>();
        for (const cq of parsed.channelQueries) {
            const ids = scope === "current_guild"
                ? resolveChannelQueryToIds(cq, guildId, { restrictToGuild: true })
                : scope === "current_channel"
                    ? resolveChannelQueryToIds(cq, guildId, { preferGuild: true })
                    : scope === "all_dms"
                        ? resolveChannelQueryToIds(cq, undefined, { onlyDms: true })
                        : resolveChannelQueryToIds(cq, guildId);
            for (const id of ids) {
                set.add(id);
            }
        }
        return set;
    }, [parsed.channelQueries, scope, guildId]);

    const resolvedMentionIds = useMemo(() => {
        const set = new Set<string>();
        for (const mq of parsed.mentionQueries) {
            for (const id of resolveAuthorQueryToIds(mq, guildId, channelId)) {
                set.add(id);
            }
        }
        return set;
    }, [parsed.mentionQueries, guildId, channelId]);

    const activeToken: ActiveTokenInfo | null = useMemo(
        () => getActiveTokenAtCursor(query, cursorPos),
        [query, cursorPos],
    );

    const autocompleteSuggestions: AutocompleteSuggestion[] = useMemo(
        () => getAutocompleteSuggestions(activeToken, { guildId, channelId, scope }),
        [activeToken, guildId, channelId, scope],
    );

    useEffect(() => {
        setAutocompleteIndex(0);
    }, [autocompleteSuggestions.length, activeToken?.prefixText]);

    // Instant 0ms Local Index + Scoped Entity Search
    useEffect(() => {
        if (!isOpen) return;

        const hasCriteria = hasAnyQueryCriteria(parsed);
        if (!hasCriteria) {
            remoteAbortRef.current?.abort();
            requestSeqRef.current++;
            searchedGuildIdsRef.current = [];
            setLocalResults([]);
            setLocalElapsedMs(0);
            setEntityResults({ channels: [], people: [], servers: [], elapsedMs: 0 });
            setRemoteResults([]);
            setRemoteState(INITIAL_REMOTE_STATE);
            setCategory("all");
            return;
        }

        const local = searchLocalIndex(parsed, {
            scope,
            channelId,
            guildId,
            resolvedAuthorIds,
            resolvedChannelIds,
            resolvedMentionIds,
            sort,
            limit: 60,
        });
        setLocalResults(local.results);
        setLocalElapsedMs(local.elapsedMs);

        // Never mix other chats/rooms/people/servers when searching inside current_channel
        const entityQuery = parsed.apiContent.replaceAll("\"", "").trim();
        if (
            scope !== "current_channel" &&
            entityQuery.length >= 1 &&
            parsed.authorQueries.length === 0 &&
            parsed.hasTypes.length === 0 &&
            parsed.channelQueries.length === 0
        ) {
            const entities = searchEntities(entityQuery, { guildId, channelId, scope, limitPerKind: 6 });
            setEntityResults(entities);
        } else {
            setEntityResults({ channels: [], people: [], servers: [], elapsedMs: 0 });
        }

        setSelectedIndex(0);
    }, [
        isOpen,
        parsed,
        scope,
        sort,
        guildId,
        channelId,
        resolvedAuthorIds,
        resolvedChannelIds,
        resolvedMentionIds,
    ]);

    const runRemoteSearch = useCallback(async (opts?: { appendOffset?: number; appendCursor?: Record<string, unknown> | string | null; saveHistory?: boolean; }) => {
        const hasCriteria = hasAnyQueryCriteria(parsed);
        if (!hasCriteria || !canQueryRemoteApi(parsed, {
            resolvedAuthorIds,
            resolvedChannelIds,
            resolvedMentionIds,
        })) {
            setRemoteResults([]);
            setRemoteState(INITIAL_REMOTE_STATE);
            return;
        }

        if (opts?.saveHistory && query.trim()) {
            void saveRecentSearch(query.trim()).then(setRecentSearches);
        }

        remoteAbortRef.current?.abort();
        const controller = new AbortController();
        remoteAbortRef.current = controller;
        const reqId = ++requestSeqRef.current;

        const isAppend = (opts?.appendOffset ?? 0) > 0 || Boolean(opts?.appendCursor);
        if (!isAppend) {
            setRemoteResults([]);
            searchedGuildIdsRef.current = [];
        }

        setRemoteState(prev => ({
            ...prev,
            loading: true,
            indexing: false,
            error: null,
        }));

        try {
            const accumulatedBatch: MessageResult[] = [];
            const res = await searchRemoteApi({
                parsed,
                scope,
                guildId,
                channelId,
                sort,
                offset: opts?.appendOffset ?? 0,
                cursor: opts?.appendCursor ?? null,
                resolvedAuthorIds,
                resolvedChannelIds,
                resolvedMentionIds,
                signal: controller.signal,
                onIndexing: (indexing, detail) => {
                    if (requestSeqRef.current !== reqId) return;
                    setRemoteState(prev => ({
                        ...prev,
                        indexing,
                        indexingMessage: detail,
                    }));
                },
                onBatch: batch => {
                    if (requestSeqRef.current !== reqId) return;
                    accumulatedBatch.push(...batch);
                    setRemoteResults(prev => {
                        const base = isAppend ? prev : [];
                        const map = new Map<string, MessageResult>();
                        for (const item of base) map.set(item.id, item);
                        for (const item of accumulatedBatch) map.set(item.id, item);
                        return Array.from(map.values());
                    });
                },
            });

            if (requestSeqRef.current !== reqId) return;
            searchedGuildIdsRef.current = res.searchedGuildIds;

            setRemoteResults(prev => {
                if (!isAppend) return res.results;
                const map = new Map<string, MessageResult>();
                for (const item of prev) map.set(item.id, item);
                for (const item of res.results) map.set(item.id, item);
                return Array.from(map.values());
            });

            setRemoteState({
                loading: false,
                indexing: false,
                indexingMessage: undefined,
                error: null,
                totalResults: res.totalResults,
                hasMore: res.hasMore,
                nextOffset: res.nextOffset,
                nextCursor: res.nextCursor,
                searchedGuildsCount: res.searchedGuildIds.length,
                totalGuildsAvailable: res.availableGuildIds.length,
                latencyMs: res.latencyMs,
            });
        } catch (err: any) {
            if (err?.name === "AbortError" || controller.signal.aborted) return;
            if (requestSeqRef.current !== reqId) return;
            const errMsg = err?.body?.message || err?.message || "Discord search request failed";
            setRemoteState(prev => ({
                ...prev,
                loading: false,
                indexing: false,
                error: String(errMsg),
            }));
        }
    }, [
        parsed,
        query,
        scope,
        sort,
        guildId,
        channelId,
        resolvedAuthorIds,
        resolvedChannelIds,
        resolvedMentionIds,
    ]);

    // Debounced Remote API Search
    useEffect(() => {
        if (!isOpen) {
            remoteAbortRef.current?.abort();
            return;
        }
        if (!settings.store.autoSearchApi || !hasAnyQueryCriteria(parsed)) {
            remoteAbortRef.current?.abort();
            requestSeqRef.current++;
            searchedGuildIdsRef.current = [];
            setRemoteResults([]);
            setRemoteState(INITIAL_REMOTE_STATE);
            return;
        }

        const key = JSON.stringify([scope, guildId, channelId, sort, parsed.raw.trim()]);
        const delay = sentRemoteQueries.has(key)
            ? 0
            : Math.max(50, Math.min(1000, Number(settings.store.debounceMs) || 150));
        const timer = setTimeout(() => {
            if (sentRemoteQueries.size >= 100) sentRemoteQueries.clear();
            sentRemoteQueries.add(key);
            void runRemoteSearch();
        }, delay);

        return () => clearTimeout(timer);
    }, [isOpen, parsed, scope, sort, guildId, channelId, runRemoteSearch]);

    const loadMoreRemote = useCallback(() => {
        if (remoteState.loading || !remoteState.hasMore) return;
        void runRemoteSearch({
            appendOffset: remoteState.nextOffset,
            appendCursor: remoteState.nextCursor,
        });
    }, [remoteState, runRemoteSearch]);

    const searchMoreServers = useCallback(async (batchLimit: number | "all" = 4) => {
        if (remoteState.loading || scope !== "everything") return;

        remoteAbortRef.current?.abort();
        const controller = new AbortController();
        remoteAbortRef.current = controller;
        const reqId = ++requestSeqRef.current;

        setRemoteState(prev => ({ ...prev, loading: true, error: null }));

        try {
            const res = await searchAdditionalGuilds(
                {
                    parsed,
                    scope,
                    guildId,
                    channelId,
                    sort,
                    resolvedAuthorIds,
                    resolvedChannelIds,
                    resolvedMentionIds,
                    signal: controller.signal,
                    onBatch: batch => {
                        if (requestSeqRef.current !== reqId) return;
                        setRemoteResults(prev => {
                            const map = new Map<string, MessageResult>();
                            for (const item of prev) map.set(item.id, item);
                            for (const item of batch) map.set(item.id, item);
                            return Array.from(map.values());
                        });
                    },
                },
                searchedGuildIdsRef.current,
                batchLimit,
                gid => {
                    if (requestSeqRef.current !== reqId) return;
                    if (!searchedGuildIdsRef.current.includes(gid)) {
                        searchedGuildIdsRef.current = [...searchedGuildIdsRef.current, gid];
                        setRemoteState(prev => ({
                            ...prev,
                            searchedGuildsCount: searchedGuildIdsRef.current.length,
                        }));
                    }
                },
            );

            if (requestSeqRef.current !== reqId) return;
            const mergedIds = new Set([...searchedGuildIdsRef.current, ...res.newlySearchedIds]);
            searchedGuildIdsRef.current = Array.from(mergedIds);

            setRemoteResults(prev => {
                const map = new Map<string, MessageResult>();
                for (const item of prev) map.set(item.id, item);
                for (const item of res.results) map.set(item.id, item);
                return Array.from(map.values());
            });

            setRemoteState(prev => ({
                ...prev,
                loading: false,
                searchedGuildsCount: searchedGuildIdsRef.current.length,
            }));
        } catch (err: any) {
            if (err?.name === "AbortError" || controller.signal.aborted) return;
            if (requestSeqRef.current !== reqId) return;
            setRemoteState(prev => ({
                ...prev,
                loading: false,
                error: err?.message || "Failed searching additional servers",
            }));
        }
    }, [
        remoteState.loading,
        scope,
        parsed,
        guildId,
        channelId,
        sort,
        resolvedAuthorIds,
        resolvedChannelIds,
        resolvedMentionIds,
    ]);

    const searchAllRemainingServers = useCallback(() => {
        return searchMoreServers("all");
    }, [searchMoreServers]);

    const cancelRemoteSearch = useCallback(() => {
        remoteAbortRef.current?.abort();
        setRemoteState(prev => ({
            ...prev,
            loading: false,
            indexing: false,
        }));
    }, []);

    const mergedMessages = useMemo(
        () => mergeMessageResults(localResults, remoteResults, sort),
        [localResults, remoteResults, sort],
    );

    const visibleEntities = useMemo(() => {
        if (category === "messages") return [];
        if (category === "channels") return entityResults.channels;
        if (category === "people") return entityResults.people;
        if (category === "servers") return entityResults.servers;
        return [
            ...entityResults.channels.slice(0, 4),
            ...entityResults.people.slice(0, 3),
            ...entityResults.servers.slice(0, 3),
        ];
    }, [category, entityResults]);

    const visibleMessages = useMemo(() => {
        if (category === "channels" || category === "people" || category === "servers") return [];
        return mergedMessages;
    }, [category, mergedMessages]);

    const flattenedItems: FlattenedResultItem[] = useMemo(() => {
        const items: FlattenedResultItem[] = [];
        for (const entity of visibleEntities) items.push({ kind: "entity", entity });
        for (const message of visibleMessages) items.push({ kind: "message", message });
        return items;
    }, [visibleEntities, visibleMessages]);

    useEffect(() => {
        if (selectedIndex >= flattenedItems.length) {
            setSelectedIndex(Math.max(0, flattenedItems.length - 1));
        }
    }, [flattenedItems.length, selectedIndex]);

    const cycleScope = useCallback((reverse = false) => {
        const available = getAvailableScopes(guildId, channelId);
        const curIdx = available.indexOf(scope);
        const delta = reverse ? -1 : 1;
        const nextIdx = (curIdx + delta + available.length) % available.length;
        setScope(available[nextIdx]);
    }, [guildId, channelId, scope]);

    const activateItem = useCallback((item: FlattenedResultItem) => {
        if (query.trim()) {
            void saveRecentSearch(query.trim()).then(setRecentSearches);
        }

        if (item.kind === "message") {
            jumpToMessage(item.message.channelId, item.message.id, item.message.guildId);
            onClose?.();
            return;
        }

        const { entity } = item;
        if (entity.kind === "guild" && entity.guildId) {
            jumpToGuild(entity.guildId);
            onClose?.();
        } else if (entity.kind === "user" && entity.userId) {
            void openDmWithUser(entity.userId);
            onClose?.();
        } else if (entity.channelId) {
            jumpToChannel(entity.channelId, entity.guildId);
            onClose?.();
        }
    }, [query, onClose]);

    const activateSelected = useCallback(() => {
        const item = flattenedItems[selectedIndex];
        if (item) {
            activateItem(item);
        } else if (query.trim()) {
            void runRemoteSearch({ saveHistory: true });
        }
    }, [flattenedItems, selectedIndex, activateItem, query, runRemoteSearch]);

    const moveSelection = useCallback((delta: number) => {
        if (flattenedItems.length === 0) return;
        setSelectedIndex(prev => (prev + delta + flattenedItems.length) % flattenedItems.length);
    }, [flattenedItems.length]);

    const applyAutocomplete = useCallback((suggestion: AutocompleteSuggestion): string => {
        if (!activeToken) return query;
        const before = query.slice(0, activeToken.start);
        const after = query.slice(activeToken.end).replace(/^\s*/, "");
        const nextQuery = `${before}${suggestion.insertText}${after}`;
        setQuery(nextQuery);
        setCursorPos(before.length + suggestion.insertText.length);
        return nextQuery;
    }, [activeToken, query]);

    const toggleTokenInQuery = useCallback((token: string) => {
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "i");
        if (re.test(query)) {
            const cleaned = query.replace(re, "").replace(/\s{2,}/g, " ").trim();
            setQuery(cleaned);
            setCursorPos(cleaned.length);
        } else {
            const next = query.trim() ? `${query.trim()} ${token}` : token;
            setQuery(next);
            setCursorPos(next.length);
        }
    }, [query]);

    const startIndexCurrentChannel = useCallback(async () => {
        if (!channelId || isIndexingChannel) return;
        channelIndexerAbortRef.current?.abort();
        const controller = new AbortController();
        channelIndexerAbortRef.current = controller;
        setIsIndexingChannel(true);
        setChannelIndexProgress(0);

        try {
            await indexChannelHistory(channelId, 10, controller.signal, count => {
                setChannelIndexProgress(count);
            });
        } catch {
            // Cancelled or finished
        } finally {
            setIsIndexingChannel(false);
        }
    }, [channelId, isIndexingChannel]);

    const cancelIndexCurrentChannel = useCallback(() => {
        channelIndexerAbortRef.current?.abort();
        setIsIndexingChannel(false);
    }, []);

    const deleteRecentItem = useCallback((item: string) => {
        void removeRecentSearch(item).then(setRecentSearches);
    }, []);

    useEffect(() => {
        return () => {
            remoteAbortRef.current?.abort();
            channelIndexerAbortRef.current?.abort();
        };
    }, []);

    return {
        effectiveGuildId: guildId,
        effectiveChannelId: channelId,
        availableScopes,
        query,
        setQuery,
        cursorPos,
        setCursorPos,
        scope,
        setScope,
        cycleScope,
        sort,
        setSort,
        category,
        setCategory,
        parsed,
        hasCriteria: hasAnyQueryCriteria(parsed),
        localResults,
        localElapsedMs,
        remoteResults,
        remoteState,
        entityResults,
        mergedMessages,
        visibleEntities,
        visibleMessages,
        flattenedItems,
        selectedIndex,
        setSelectedIndex,
        moveSelection,
        activateItem,
        activateSelected,
        autocompleteSuggestions,
        autocompleteIndex,
        setAutocompleteIndex,
        applyAutocomplete,
        toggleTokenInQuery,
        recentSearches,
        deleteRecentItem,
        runRemoteSearch,
        loadMoreRemote,
        searchMoreServers,
        searchAllRemainingServers,
        cancelRemoteSearch,
        isIndexingChannel,
        channelIndexProgress,
        startIndexCurrentChannel,
        cancelIndexCurrentChannel,
    };
}
