/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type SearchScope = "current_channel" | "current_guild" | "all_dms" | "everything";

export type ResultCategory = "all" | "messages" | "channels" | "people" | "servers";

export type SortMode = "newest" | "relevant" | "oldest";

export type HasFilterType =
    | "link"
    | "embed"
    | "file"
    | "video"
    | "image"
    | "sound"
    | "sticker"
    | "poll"
    | "forward";

export interface ParsedQuery {
    raw: string;
    apiContent: string;
    positiveTerms: string[];
    quotedPhrases: string[];
    orGroups: string[][];
    negativeTerms: string[];
    negativePhrases: string[];
    regex: RegExp | null;
    regexError: string | null;
    authorQueries: string[];
    channelQueries: string[];
    mentionQueries: string[];
    hasTypes: HasFilterType[];
    pinned: boolean | null;
    minId: string | null;
    maxId: string | null;
    minTs: number | null;
    maxTs: number | null;
    attachmentFilenames: string[];
    attachmentExtensions: string[];
    entityType: ResultCategory | null;
}

export interface IndexedAttachment {
    filename: string;
    url?: string;
    contentType?: string;
    size?: number;
}

export interface IndexedEmbed {
    title?: string;
    description?: string;
    url?: string;
}

export interface IndexedMessage {
    id: string;
    channelId: string;
    guildId?: string;
    authorId: string;
    authorUsername: string;
    authorDisplay: string;
    authorAvatar?: string | null;
    content: string;
    contentNorm: string;
    extraNorm: string;
    ts: number;
    hasMask: number;
    pinned: boolean;
    attachmentNames: string[];
    attachments: IndexedAttachment[];
    embedSummary: string;
    mentionIds: string[];
}

export interface MessageResult {
    id: string;
    channelId: string;
    guildId?: string;
    channelName: string;
    guildName?: string;
    isDm: boolean;
    authorId: string;
    authorUsername: string;
    authorDisplay: string;
    authorAvatarUrl?: string;
    content: string;
    embedSummary?: string;
    attachments: IndexedAttachment[];
    pinned: boolean;
    timestampMs: number;
    source: "local" | "api" | "both";
    score: number;
    mentionIds?: string[];
}

export type EntityKind = "channel" | "thread" | "dm" | "group_dm" | "user" | "guild";

export interface EntityResult {
    kind: EntityKind;
    id: string;
    title: string;
    subtitle: string;
    guildId?: string;
    channelId?: string;
    userId?: string;
    avatarUrl?: string;
    iconUrl?: string;
    score: number;
    unread?: boolean;
}

export interface RemoteSearchState {
    loading: boolean;
    indexing: boolean;
    indexingMessage?: string;
    error: string | null;
    totalResults: number | null;
    hasMore: boolean;
    nextOffset: number;
    nextCursor: Record<string, unknown> | string | null;
    searchedGuildsCount: number;
    totalGuildsAvailable: number;
    latencyMs: number | null;
}

export interface ActiveTokenInfo {
    kind: "filter" | "prefix";
    filterKey?: string;
    prefixText: string;
    start: number;
    end: number;
}

export interface AutocompleteSuggestion {
    label: string;
    description?: string;
    insertText: string;
    kind: "filter" | "user" | "channel" | "has" | "date" | "type";
    avatarUrl?: string;
}

export interface SearchContextProps {
    guildId?: string;
    channelId?: string;
}
