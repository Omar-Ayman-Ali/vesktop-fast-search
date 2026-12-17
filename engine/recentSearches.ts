/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

const RECENT_QUERIES_KEY = "FastSearch_recentQueries";
const MAX_RECENT_QUERIES = 15;

let cachedRecent: string[] | null = null;

export async function loadRecentSearches(): Promise<string[]> {
    if (cachedRecent !== null) return cachedRecent;
    try {
        const stored = await DataStore.get<string[]>(RECENT_QUERIES_KEY);
        cachedRecent = Array.isArray(stored)
            ? stored.filter(item => typeof item === "string" && item.trim().length > 0).slice(0, MAX_RECENT_QUERIES)
            : [];
    } catch {
        cachedRecent = [];
    }
    return cachedRecent;
}

export async function saveRecentSearch(query: string): Promise<string[]> {
    const trimmed = query.trim();
    if (!trimmed) return loadRecentSearches();
    const existing = await loadRecentSearches();
    const next = [trimmed, ...existing.filter(q => q !== trimmed)].slice(0, MAX_RECENT_QUERIES);
    cachedRecent = next;
    try {
        await DataStore.set(RECENT_QUERIES_KEY, next);
    } catch {
        // Ignore persistence errors
    }
    return next;
}

export async function removeRecentSearch(query: string): Promise<string[]> {
    const existing = await loadRecentSearches();
    const next = existing.filter(q => q !== query);
    cachedRecent = next;
    try {
        await DataStore.set(RECENT_QUERIES_KEY, next);
    } catch {
        // Ignore persistence errors
    }
    return next;
}

export async function clearRecentSearches(): Promise<string[]> {
    cachedRecent = [];
    try {
        await DataStore.set(RECENT_QUERIES_KEY, []);
    } catch {
        // Ignore persistence errors
    }
    return [];
}
