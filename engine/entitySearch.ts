/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    ChannelStore,
    GuildChannelStore,
    GuildMemberStore,
    GuildStore,
    PermissionsBits,
    PermissionStore,
    PrivateChannelSortStore,
    ReadStateStore,
    RelationshipStore,
    SortedGuildStore,
    UserStore,
} from "@webpack/common";

import type { ActiveTokenInfo, AutocompleteSuggestion, EntityResult, SearchScope } from "../types";
import { getChannelIcon, getChannelLabel, getGuildIcon, getUserAvatar } from "../utils/navigation";
import { normalizeGuildId, normalizeText } from "./queryParser";

const FILTER_COMPLETIONS: Array<{ key: string; description: string; insert: string; }> = [
    { key: "from:", description: "Messages by a user (e.g. from:me)", insert: "from:" },
    { key: "in:", description: "Messages in a channel or DM (e.g. in:#general)", insert: "in:" },
    { key: "mentions:", description: "Messages mentioning a user", insert: "mentions:" },
    { key: "has:", description: "Has image, file, link, video, embed, poll...", insert: "has:" },
    { key: "after:", description: "After date or relative offset (e.g. after:7d)", insert: "after:" },
    { key: "before:", description: "Before date or relative offset (e.g. before:2025-12-01)", insert: "before:" },
    { key: "during:", description: "During a day, month, or year (e.g. during:2026-01)", insert: "during:" },
    { key: "pinned:", description: "Filter pinned messages (true/false)", insert: "pinned:" },
    { key: "filename:", description: "Attachment filename match", insert: "filename:" },
    { key: "ext:", description: "Attachment file extension (e.g. ext:pdf)", insert: "ext:" },
    { key: "type:", description: "Focus results (messages, channels, people, servers)", insert: "type:" },
];

const HAS_SUGGESTIONS = [
    { value: "image", desc: "Messages with images" },
    { value: "file", desc: "Messages with file attachments" },
    { value: "link", desc: "Messages containing URLs" },
    { value: "video", desc: "Messages with videos" },
    { value: "embed", desc: "Messages with embeds" },
    { value: "sound", desc: "Messages with audio/voice clips" },
    { value: "sticker", desc: "Messages with stickers" },
    { value: "poll", desc: "Messages with polls" },
    { value: "forward", desc: "Forwarded messages" },
];

const DATE_SUGGESTIONS = [
    { value: "today", desc: "Today" },
    { value: "yesterday", desc: "Yesterday" },
    { value: "24h", desc: "Last 24 hours" },
    { value: "7d", desc: "Last 7 days" },
    { value: "30d", desc: "Last 30 days" },
    { value: "90d", desc: "Last 90 days" },
    { value: "1y", desc: "Last 1 year" },
];

export function fuzzyScore(queryNorm: string, targetNorm: string): number {
    if (!queryNorm || !targetNorm) return 0;
    if (targetNorm === queryNorm) return 120;
    if (targetNorm.startsWith(queryNorm)) return 95 - Math.min(20, targetNorm.length - queryNorm.length);

    // Word-boundary prefix match
    const words = targetNorm.split(/[\s\-_./]+/);
    for (let i = 0; i < words.length; i++) {
        if (words[i].startsWith(queryNorm)) {
            return 80 - i * 4;
        }
    }

    const subIdx = targetNorm.indexOf(queryNorm);
    if (subIdx !== -1) {
        return Math.max(40, 68 - Math.min(25, subIdx));
    }

    // Subsequence match (only for short compact queries >= 3 chars)
    if (queryNorm.length >= 3) {
        let qi = 0;
        let gapPenalty = 0;
        let lastMatch = -1;
        for (let ti = 0; ti < targetNorm.length && qi < queryNorm.length; ti++) {
            if (targetNorm[ti] === queryNorm[qi]) {
                if (lastMatch !== -1) gapPenalty += ti - lastMatch - 1;
                lastMatch = ti;
                qi++;
            }
        }
        if (qi === queryNorm.length) {
            return Math.max(12, 34 - Math.min(22, gapPenalty));
        }
    }

    return 0;
}

function getKnownUserPool(
    guildId?: string,
    channelId?: string,
    options?: { guildMembersOnly?: boolean; dmUsersOnly?: boolean; },
): Array<{
    id: string;
    username: string;
    display: string;
    nick?: string;
    friendNick?: string;
    isFriend: boolean;
    avatarUrl?: string;
}> {
    const normalizedGuildId = normalizeGuildId(guildId);
    const map = new Map<string, {
        id: string;
        username: string;
        display: string;
        nick?: string;
        friendNick?: string;
        isFriend: boolean;
        avatarUrl?: string;
    }>();

    const addUser = (id: string, guildNick?: string) => {
        if (!id) return;
        const u = UserStore?.getUser?.(id);
        if (!u) return;
        const existing = map.get(id);
        const friendNick = RelationshipStore?.getNickname?.(id);
        const isFriend = Boolean(RelationshipStore?.isFriend?.(id));
        const display = guildNick || friendNick || u.globalName || u.username;
        if (!existing) {
            map.set(id, {
                id,
                username: u.username || id,
                display,
                nick: guildNick || undefined,
                friendNick: friendNick || undefined,
                isFriend,
                avatarUrl: getUserAvatar(id, u.avatar),
            });
        } else if (guildNick && !existing.nick) {
            existing.nick = guildNick;
            existing.display = guildNick;
        }
    };

    try {
        const self = UserStore?.getCurrentUser?.();
        if (self?.id) addUser(self.id);

        if (options?.guildMembersOnly) {
            if (normalizedGuildId) {
                const memberIds = GuildMemberStore?.getMemberIds?.(normalizedGuildId) ?? [];
                for (const uid of memberIds) {
                    addUser(uid, GuildMemberStore?.getNick?.(normalizedGuildId, uid) ?? undefined);
                }
            }
            return Array.from(map.values());
        }

        if (options?.dmUsersOnly) {
            const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
            for (const fid of friendIds) addUser(fid);
            for (const ch of ChannelStore?.getSortedPrivateChannels?.() ?? []) {
                const recId = ch?.getRecipientId?.();
                if (recId) addUser(recId);
                for (const r of ch?.rawRecipients ?? []) {
                    if (r?.id) addUser(r.id);
                }
            }
            return Array.from(map.values());
        }

        if (normalizedGuildId) {
            const memberIds = GuildMemberStore?.getMemberIds?.(normalizedGuildId) ?? [];
            for (const uid of memberIds) {
                addUser(uid, GuildMemberStore?.getNick?.(normalizedGuildId, uid) ?? undefined);
            }
        }

        const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
        for (const fid of friendIds) addUser(fid);

        if (channelId) {
            const ch = ChannelStore?.getChannel?.(channelId);
            const recId = ch?.getRecipientId?.();
            if (recId) addUser(recId);
            for (const r of ch?.rawRecipients ?? []) {
                if (r?.id) addUser(r.id);
            }
        }

        const allUsers = UserStore?.getUsers?.() ?? {};
        let count = 0;
        for (const uid of Object.keys(allUsers)) {
            addUser(uid);
            if (++count >= 2500) break;
        }
    } catch {
        // Ignore store access errors
    }

    return Array.from(map.values());
}

export function resolveAuthorQueryToIds(query: string, guildId?: string, channelId?: string): string[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    if (trimmed.toLowerCase() === "me" || trimmed.toLowerCase() === "@me") {
        const me = UserStore?.getCurrentUser?.();
        return me?.id ? [me.id] : [];
    }

    const mentionMatch = trimmed.match(/^<@!?(\d{17,20})>$/);
    if (mentionMatch) return [mentionMatch[1]];
    if (/^\d{17,20}$/.test(trimmed)) return [trimmed];

    const norm = normalizeText(trimmed.replace(/^@/, ""));
    const pool = getKnownUserPool(guildId, channelId);
    const scored: Array<{ id: string; score: number; }> = [];

    for (const u of pool) {
        const best = Math.max(
            fuzzyScore(norm, normalizeText(u.username)),
            fuzzyScore(norm, normalizeText(u.display)),
            u.nick ? fuzzyScore(norm, normalizeText(u.nick)) : 0,
            u.friendNick ? fuzzyScore(norm, normalizeText(u.friendNick)) : 0,
        );
        if (best >= 45) {
            scored.push({ id: u.id, score: best + (u.isFriend ? 8 : 0) });
        }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 12).map(s => s.id);
}

export function resolveChannelQueryToIds(
    query: string,
    guildId?: string,
    options?: {
        restrictToGuild?: boolean;
        preferGuild?: boolean;
        onlyDms?: boolean;
    },
): string[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const normalizedGuildId = normalizeGuildId(guildId);
    const restrictToGuild = Boolean(options?.restrictToGuild);
    const preferGuild = Boolean(options?.preferGuild);
    const onlyDms = Boolean(options?.onlyDms);

    const validateDirectId = (id: string): string[] => {
        try {
            const ch = ChannelStore?.getChannel?.(id);
            if (ch) {
                const chGuildId = normalizeGuildId(ch.guild_id);
                if (onlyDms && chGuildId) return [];
                if (restrictToGuild && normalizedGuildId && chGuildId !== normalizedGuildId) return [];
            }
        } catch {
            // Keep direct snowflake when store is unavailable
        }
        return [id];
    };

    const chanMention = trimmed.match(/^<#(\d{17,20})>$/);
    if (chanMention) return validateDirectId(chanMention[1]);
    if (/^\d{17,20}$/.test(trimmed)) return validateDirectId(trimmed);

    const norm = normalizeText(trimmed.replace(/^#/, ""));
    const currentGuildScored: Array<{ id: string; score: number; }> = [];
    const otherScored: Array<{ id: string; score: number; }> = [];

    try {
        const pushScored = (id: string, name: string, bonus: number, isCurrentGuild: boolean) => {
            const s = fuzzyScore(norm, normalizeText(name));
            if (s < 45) return;
            if (isCurrentGuild) currentGuildScored.push({ id, score: s + bonus });
            else otherScored.push({ id, score: s + bonus });
        };

        // Private DMs (skip when strictly restricted to current guild)
        if (!restrictToGuild) {
            for (const dm of ChannelStore?.getSortedPrivateChannels?.() ?? []) {
                if (!dm?.id) continue;
                const info = getChannelLabel(dm.id);
                pushScored(dm.id, info.name, 8, false);
            }
        }

        if (!onlyDms) {
            const guildIds = restrictToGuild
                ? (normalizedGuildId ? [normalizedGuildId] : [])
                : (preferGuild && normalizedGuildId)
                    ? [normalizedGuildId, ...(SortedGuildStore?.getFlattenedGuildIds?.() ?? []).filter(g => g !== normalizedGuildId)]
                    : (SortedGuildStore?.getFlattenedGuildIds?.() ?? []);

            for (const gid of guildIds) {
                const isCurrentGuild = Boolean(normalizedGuildId && gid === normalizedGuildId);
                const bonus = isCurrentGuild ? 15 : 0;
                const gChannels = GuildChannelStore?.getChannels?.(gid);
                const entries = [...(gChannels?.SELECTABLE ?? []), ...(gChannels?.VOCAL ?? [])];
                for (const entry of entries) {
                    const ch = (entry as any)?.channel ?? entry;
                    if (!ch?.id) continue;
                    try {
                        if (!PermissionStore?.can?.(PermissionsBits.VIEW_CHANNEL, ch)) continue;
                    } catch {
                        continue;
                    }
                    pushScored(ch.id, ch.name || ch.id, bonus, isCurrentGuild);
                }
                for (const th of ChannelStore?.getAllThreadsForGuild?.(gid) ?? []) {
                    if (!th?.id) continue;
                    try {
                        if (!PermissionStore?.can?.(PermissionsBits.VIEW_CHANNEL, th)) continue;
                    } catch {
                        continue;
                    }
                    pushScored(th.id, th.name || th.id, bonus - 3, isCurrentGuild);
                }
            }
        }
    } catch {
        // Ignore store access errors
    }

    const picked = (preferGuild && currentGuildScored.length > 0)
        ? currentGuildScored
        : [...currentGuildScored, ...otherScored];

    picked.sort((a, b) => b.score - a.score);
    return Array.from(new Set(picked.map(s => s.id))).slice(0, 16);
}

export function searchEntities(
    query: string,
    context: {
        guildId?: string;
        channelId?: string;
        scope: SearchScope;
        limitPerKind?: number;
    },
): {
    channels: EntityResult[];
    people: EntityResult[];
    servers: EntityResult[];
    elapsedMs: number;
} {
    const startMs = performance.now();

    // Never mix other chats, rooms, users, or servers when scoped to the current channel
    if (context.scope === "current_channel") {
        return { channels: [], people: [], servers: [], elapsedMs: 0 };
    }

    const limit = context.limitPerKind ?? 8;
    const rawClean = query.trim().replace(/^[#@]/, "");
    const queryNorm = normalizeText(rawClean);
    const normalizedGuildId = normalizeGuildId(context.guildId);

    if (!queryNorm) {
        return { channels: [], people: [], servers: [], elapsedMs: 0 };
    }

    const channels: EntityResult[] = [];
    const seenChannelIds = new Set<string>();

    // Private DM & Group DM channels (only in all_dms or everything)
    if (context.scope === "all_dms" || context.scope === "everything") {
        try {
            const sortedDmIds = PrivateChannelSortStore?.getPrivateChannelIds?.() ?? [];
            const dmRank = new Map<string, number>();
            sortedDmIds.forEach((id, idx) => dmRank.set(id, Math.max(0, 20 - idx)));

            for (const ch of ChannelStore?.getSortedPrivateChannels?.() ?? []) {
                if (!ch?.id || seenChannelIds.has(ch.id)) continue;
                const label = getChannelLabel(ch.id);
                const s = fuzzyScore(queryNorm, normalizeText(label.name));
                if (s <= 0) continue;

                seenChannelIds.add(ch.id);
                const unread = Boolean(ReadStateStore?.hasUnread?.(ch.id));
                const boost = (dmRank.get(ch.id) ?? 0) + (unread ? 10 : 0) + (ch.id === context.channelId ? 6 : 0);

                channels.push({
                    kind: label.isGroupDm ? "group_dm" : "dm",
                    id: ch.id,
                    channelId: ch.id,
                    title: label.name,
                    subtitle: label.isGroupDm ? "Group DM" : "Direct Message",
                    avatarUrl: getChannelIcon(ch.id),
                    score: s + boost,
                    unread,
                });
            }
        } catch {
            // Ignore DM scan error
        }
    }

    // Guild channels & threads (strictly current guild for current_guild; all guilds for everything)
    if (context.scope === "current_guild" || context.scope === "everything") {
        try {
            const guildIds = context.scope === "current_guild"
                ? (normalizedGuildId ? [normalizedGuildId] : [])
                : (SortedGuildStore?.getFlattenedGuildIds?.() ?? GuildStore?.getGuildsArray?.()?.map(g => g.id) ?? []);

            for (const gid of guildIds) {
                const guildName = GuildStore?.getGuild?.(gid)?.name ?? "Server";
                const gChannels = GuildChannelStore?.getChannels?.(gid);
                const isCurrentGuild = Boolean(normalizedGuildId && gid === normalizedGuildId);
                const guildBoost = isCurrentGuild ? 25 : 0;

                const entries = [...(gChannels?.SELECTABLE ?? []), ...(gChannels?.VOCAL ?? [])];
                for (const entry of entries) {
                    const ch = (entry as any)?.channel ?? entry;
                    if (!ch?.id || seenChannelIds.has(ch.id)) continue;
                    try {
                        if (!PermissionStore?.can?.(PermissionsBits.VIEW_CHANNEL, ch)) continue;
                    } catch {
                        continue;
                    }
                    const chName = ch.name || "";
                    const s = Math.max(
                        fuzzyScore(queryNorm, normalizeText(chName)),
                        isCurrentGuild ? 0 : Math.floor(fuzzyScore(queryNorm, normalizeText(`${guildName} ${chName}`)) * 0.7),
                    );
                    if (s <= 0) continue;

                    seenChannelIds.add(ch.id);
                    const unread = Boolean(ReadStateStore?.hasUnread?.(ch.id));
                    channels.push({
                        kind: "channel",
                        id: ch.id,
                        channelId: ch.id,
                        guildId: gid,
                        title: `#${chName}`,
                        subtitle: guildName,
                        score: s + guildBoost + (unread ? 8 : 0),
                        unread,
                    });
                }

                for (const th of ChannelStore?.getAllThreadsForGuild?.(gid) ?? []) {
                    if (!th?.id || seenChannelIds.has(th.id)) continue;
                    try {
                        if (!PermissionStore?.can?.(PermissionsBits.VIEW_CHANNEL, th)) continue;
                    } catch {
                        continue;
                    }
                    const s = fuzzyScore(queryNorm, normalizeText(th.name || ""));
                    if (s <= 0) continue;

                    seenChannelIds.add(th.id);
                    channels.push({
                        kind: "thread",
                        id: th.id,
                        channelId: th.id,
                        guildId: gid,
                        title: th.name || th.id,
                        subtitle: `${guildName} • Thread`,
                        score: s + guildBoost - 5,
                        unread: Boolean(ReadStateStore?.hasUnread?.(th.id)),
                    });
                }
            }
        } catch {
            // Ignore guild channel scan error
        }
    }

    channels.sort((a, b) => b.score - a.score);

    // People (scoped to guild members, DM/friend contacts, or everyone)
    const people: EntityResult[] = [];
    const userPool = context.scope === "current_guild"
        ? getKnownUserPool(normalizedGuildId, context.channelId, { guildMembersOnly: true })
        : context.scope === "all_dms"
            ? getKnownUserPool(undefined, context.channelId, { dmUsersOnly: true })
            : getKnownUserPool(normalizedGuildId, context.channelId);

    for (const u of userPool) {
        const s = Math.max(
            fuzzyScore(queryNorm, normalizeText(u.display)),
            fuzzyScore(queryNorm, normalizeText(u.username)),
            u.nick ? fuzzyScore(queryNorm, normalizeText(u.nick)) : 0,
            u.friendNick ? fuzzyScore(queryNorm, normalizeText(u.friendNick)) : 0,
        );
        if (s <= 0) continue;

        const boost = (u.isFriend ? 18 : 0) + (u.nick ? 10 : 0);
        people.push({
            kind: "user",
            id: u.id,
            userId: u.id,
            title: u.display,
            subtitle: u.display !== u.username ? `@${u.username}` : (u.isFriend ? "Friend" : "User"),
            avatarUrl: u.avatarUrl,
            score: s + boost,
        });
    }
    people.sort((a, b) => b.score - a.score);

    // Servers (only when searching everything)
    const servers: EntityResult[] = [];
    if (context.scope === "everything") {
        try {
            const guilds = GuildStore?.getGuildsArray?.() ?? [];
            for (const g of guilds) {
                if (!g?.id) continue;
                const s = fuzzyScore(queryNorm, normalizeText(g.name || ""));
                if (s <= 0) continue;
                servers.push({
                    kind: "guild",
                    id: g.id,
                    guildId: g.id,
                    title: g.name,
                    subtitle: "Server",
                    iconUrl: getGuildIcon(g.id, g.icon ?? undefined),
                    score: s + (g.id === normalizedGuildId ? 15 : 0),
                });
            }
        } catch {
            // Ignore guild scan error
        }
        servers.sort((a, b) => b.score - a.score);
    }

    return {
        channels: channels.slice(0, limit),
        people: people.slice(0, limit),
        servers: servers.slice(0, limit),
        elapsedMs: performance.now() - startMs,
    };
}

export function getAutocompleteSuggestions(
    tokenInfo: ActiveTokenInfo | null,
    context: { guildId?: string; channelId?: string; scope?: SearchScope; },
): AutocompleteSuggestion[] {
    if (!tokenInfo) return [];

    if (tokenInfo.kind === "prefix") {
        const pref = tokenInfo.prefixText;
        return FILTER_COMPLETIONS
            .filter(item => item.key.startsWith(pref))
            .slice(0, 7)
            .map(item => ({
                label: item.key,
                description: item.description,
                insertText: item.insert,
                kind: "filter",
            }));
    }

    const key = tokenInfo.filterKey;
    const prefixNorm = normalizeText(tokenInfo.prefixText);

    if (key === "from" || key === "mentions" || key === "mention") {
        const pool = context.scope === "current_guild"
            ? getKnownUserPool(context.guildId, context.channelId, { guildMembersOnly: true })
            : context.scope === "all_dms"
                ? getKnownUserPool(undefined, context.channelId, { dmUsersOnly: true })
                : getKnownUserPool(context.guildId, context.channelId);
        const me = UserStore?.getCurrentUser?.();
        const suggestions: AutocompleteSuggestion[] = [];

        if (key === "from" && me && (!prefixNorm || "me".startsWith(prefixNorm))) {
            suggestions.push({
                label: "from:me",
                description: `Your messages (@${me.username})`,
                insertText: `${key}:me `,
                kind: "user",
                avatarUrl: getUserAvatar(me.id, me.avatar),
            });
        }

        const matched = pool
            .map(u => {
                const s = prefixNorm
                    ? Math.max(
                        fuzzyScore(prefixNorm, normalizeText(u.display)),
                        fuzzyScore(prefixNorm, normalizeText(u.username)),
                    )
                    : (u.isFriend ? 60 : 40);
                return { u, s };
            })
            .filter(x => x.s > 0)
            .sort((a, b) => b.s - a.s)
            .slice(0, 7);

        for (const { u } of matched) {
            const safeInsert = /\s/.test(u.username) ? `"${u.username}"` : u.username;
            suggestions.push({
                label: u.display !== u.username ? `${u.display} (@${u.username})` : `@${u.username}`,
                description: u.isFriend ? "Friend" : "Member",
                insertText: `${key}:${safeInsert} `,
                kind: "user",
                avatarUrl: u.avatarUrl,
            });
        }
        return suggestions.slice(0, 7);
    }

    if (key === "in") {
        const items: Array<{ id: string; label: string; sub: string; insert: string; score: number; }> = [];
        const normalizedGuildId = normalizeGuildId(context.guildId);
        const includeGuildChannels = context.scope !== "all_dms" && Boolean(normalizedGuildId);
        const includeDms = context.scope !== "current_guild";
        try {
            if (includeGuildChannels && normalizedGuildId) {
                const gChannels = GuildChannelStore?.getChannels?.(normalizedGuildId);
                for (const entry of gChannels?.SELECTABLE ?? []) {
                    const ch = (entry as any)?.channel ?? entry;
                    if (!ch?.id) continue;
                    try {
                        if (!PermissionStore?.can?.(PermissionsBits.VIEW_CHANNEL, ch)) continue;
                    } catch {
                        continue;
                    }
                    const chName = ch.name || ch.id;
                    const s = prefixNorm ? fuzzyScore(prefixNorm, normalizeText(chName)) : 70;
                    if (s > 0) {
                        const safe = /\s/.test(chName) ? `"${chName}"` : chName;
                        items.push({
                            id: ch.id,
                            label: `#${chName}`,
                            sub: "Server Channel",
                            insert: `in:${safe} `,
                            score: s + 15,
                        });
                    }
                }
            }
            if (includeDms) {
                for (const dm of ChannelStore?.getSortedPrivateChannels?.() ?? []) {
                    if (!dm?.id) continue;
                    const info = getChannelLabel(dm.id);
                    const s = prefixNorm ? fuzzyScore(prefixNorm, normalizeText(info.name)) : 50;
                    if (s > 0) {
                        const safe = /\s/.test(info.name) ? `"${info.name}"` : info.name;
                        items.push({
                            id: dm.id,
                            label: info.name,
                            sub: info.isGroupDm ? "Group DM" : "DM",
                            insert: `in:${safe} `,
                            score: s,
                        });
                    }
                }
            }
        } catch {
            // Ignore store error
        }
        items.sort((a, b) => b.score - a.score);
        return items.slice(0, 7).map(i => ({
            label: i.label,
            description: i.sub,
            insertText: i.insert,
            kind: "channel",
        }));
    }

    if (key === "has") {
        return HAS_SUGGESTIONS
            .filter(item => !prefixNorm || item.value.startsWith(prefixNorm))
            .slice(0, 8)
            .map(item => ({
                label: `has:${item.value}`,
                description: item.desc,
                insertText: `has:${item.value} `,
                kind: "has",
            }));
    }

    if (key === "before" || key === "after" || key === "during" || key === "on") {
        return DATE_SUGGESTIONS
            .filter(item => !prefixNorm || item.value.startsWith(prefixNorm))
            .map(item => ({
                label: `${key}:${item.value}`,
                description: item.desc,
                insertText: `${key}:${item.value} `,
                kind: "date",
            }));
    }

    if (key === "pinned") {
        return [
            { label: "pinned:true", description: "Only pinned messages", insertText: "pinned:true ", kind: "type" },
            { label: "pinned:false", description: "Exclude pinned messages", insertText: "pinned:false ", kind: "type" },
        ];
    }

    if (key === "type") {
        const typeItems: AutocompleteSuggestion[] = [
            { label: "type:messages", description: "Show message results only", insertText: "type:messages ", kind: "type" },
            { label: "type:channels", description: "Show channels & DMs only", insertText: "type:channels ", kind: "type" },
            { label: "type:people", description: "Show users & friends only", insertText: "type:people ", kind: "type" },
            { label: "type:servers", description: "Show servers only", insertText: "type:servers ", kind: "type" },
        ];
        return typeItems.filter(item => !prefixNorm || item.label.includes(prefixNorm));
    }

    return [];
}
