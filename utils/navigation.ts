/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Channel } from "@vencord/discord-types";
import { findByCodeLazy } from "@webpack";
import {
    ChannelActionCreators,
    ChannelRouter,
    ChannelStore,
    FluxDispatcher,
    GuildStore,
    IconUtils,
    MessageActions,
    MessageStore,
    NavigationRouter,
    RestAPI,
    SelectedChannelStore,
    showToast,
    UserStore,
} from "@webpack/common";

export interface ChannelLabelInfo {
    name: string;
    guildName?: string;
    guildId?: string;
    isDm: boolean;
    isGroupDm: boolean;
    isThread: boolean;
}

const SNOWFLAKE_RE = /^\d+$/;
const JUMP_HYDRATE_TIMEOUT_MS = 5000;
const JUMP_SETTLE_POLL_MS = 50;
const JUMP_SETTLE_TIMEOUT_MS = 1500;
const JUMP_AFTER_SELECT_DELAY_MS = 250;
const JUMP_WATCHDOG_MS = 5000;
const JUMP_RECOVERY_WATCHDOG_MS = 5000;
const DM_OPEN_TIMEOUT_MS = 6000;

const createChannelRecordFromServer = findByCodeLazy(".GUILD_TEXT]", "fromServer)");

let activeJumpSeq = 0;
let activeJumpTimer: ReturnType<typeof setTimeout> | null = null;

function cancelActiveJumpTimer(): void {
    if (activeJumpTimer !== null) {
        clearTimeout(activeJumpTimer);
        activeJumpTimer = null;
    }
}

function normalizeSnowflake(id?: string | null): string | undefined {
    if (typeof id !== "string") return undefined;
    const trimmed = id.trim();
    if (!trimmed || !SNOWFLAKE_RE.test(trimmed)) return undefined;
    return trimmed;
}

function normalizeGuildId(guildId?: string | null): string | undefined {
    if (typeof guildId !== "string") return undefined;
    const trimmed = guildId.trim();
    if (!trimmed || trimmed === "@me" || trimmed === "null" || trimmed === "undefined") {
        return undefined;
    }
    return SNOWFLAKE_RE.test(trimmed) ? trimmed : undefined;
}

function isPrivateChannelRecord(ch: any): boolean {
    return Boolean(
        ch?.isDM?.() ||
        ch?.isGroupDM?.() ||
        ch?.isPrivate?.() ||
        ch?.type === 1 ||
        ch?.type === 3,
    );
}

function isThreadChannelRecord(ch: any): boolean {
    return Boolean(
        ch?.isThread?.() ||
        ch?.type === 10 ||
        ch?.type === 11 ||
        ch?.type === 12,
    );
}

function getCachedChannel(channelId: string): Channel | undefined {
    try {
        return ChannelStore?.getChannel?.(channelId) ?? ChannelStore?.getBasicChannel?.(channelId) ?? undefined;
    } catch {
        return undefined;
    }
}

function hasChannelLoaded(channelId: string): boolean {
    try {
        if (typeof ChannelStore?.hasChannel === "function") {
            return Boolean(ChannelStore.hasChannel(channelId));
        }
        return Boolean(getCachedChannel(channelId));
    } catch {
        return false;
    }
}

function resolveGuildId(channelId: string, guildIdHint?: string | null): string | undefined {
    const ch = getCachedChannel(channelId);
    if (ch) {
        if (isPrivateChannelRecord(ch)) return undefined;
        const fromStore = normalizeGuildId(ch.guild_id);
        if (fromStore) return fromStore;
    }
    return normalizeGuildId(guildIdHint);
}

function extractHttpStatus(err: unknown): number | undefined {
    if (!err || typeof err !== "object") return undefined;
    const record = err as Record<string, any>;
    const raw = record.status ?? record.statusCode ?? record.body?.status;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function safeShowToast(text: string, variant: "default" | "success" | "critical" = "critical"): void {
    try {
        showToast?.({ text, variant });
    } catch {
        // Ignore toast errors outside Discord UI
    }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`Operation timed out after ${ms}ms`));
        }, ms);
        promise.then(
            value => {
                clearTimeout(timer);
                resolve(value);
            },
            err => {
                clearTimeout(timer);
                reject(err);
            },
        );
    });
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getSelectedChannelId(): string | undefined {
    try {
        return SelectedChannelStore?.getChannelId?.() || undefined;
    } catch {
        return undefined;
    }
}

function isMessageLoaded(channelId: string, messageId: string): boolean {
    try {
        if (MessageStore?.getMessage?.(channelId, messageId)) return true;
        const list = MessageStore?.getMessages?.(channelId);
        if (list?.get?.(messageId)) return true;
        return false;
    } catch {
        return false;
    }
}

function isChannelStuckLoading(channelId: string): boolean {
    try {
        if (MessageStore?.isLoadingMessages?.(channelId)) return true;
        const msgs = MessageStore?.getMessages?.(channelId);
        if (!msgs || msgs.error) return false;
        if (msgs.loadingMore) return true;
        if (msgs.ready === false) return true;
        return false;
    } catch {
        return false;
    }
}

function clearStuckLoading(channelId: string): void {
    try {
        FluxDispatcher?.dispatch?.({
            type: "LOAD_MESSAGES_FAILURE",
            channelId,
        });
    } catch {
        // Ignore dispatch failure
    }
}

function invokeAction(fn: (() => unknown) | undefined): { started: boolean; promise: Promise<unknown> | null; } {
    if (typeof fn !== "function") {
        return { started: false, promise: null };
    }
    try {
        const result = fn();
        if (result && typeof (result as PromiseLike<unknown>).then === "function") {
            return { started: true, promise: Promise.resolve(result) };
        }
        return { started: true, promise: null };
    } catch {
        return { started: false, promise: null };
    }
}

function callMessageJump(channelId: string, messageId: string): { started: boolean; promise: Promise<unknown> | null; } {
    return invokeAction(
        typeof MessageActions?.jumpToMessage === "function"
            ? () => MessageActions.jumpToMessage({
                channelId,
                messageId,
                flash: true,
                jumpType: "INSTANT",
            })
            : undefined,
    );
}

function callFetchMessagesAround(channelId: string, messageId: string): { started: boolean; promise: Promise<unknown> | null; } {
    return invokeAction(
        typeof MessageActions?.fetchMessages === "function"
            ? () => MessageActions.fetchMessages({
                channelId,
                limit: 50,
                jump: {
                    messageId,
                    flash: true,
                    jumpType: "INSTANT",
                },
            })
            : undefined,
    );
}

function handleJumpFailure(seq: number, channelId: string, err: unknown): void {
    if (seq !== activeJumpSeq) return;
    cancelActiveJumpTimer();
    if (isChannelStuckLoading(channelId)) {
        clearStuckLoading(channelId);
    }
    const status = extractHttpStatus(err);
    if (status === 403 || status === 404) {
        safeShowToast("That message or chat is no longer accessible.");
    } else {
        safeShowToast("Couldn't jump to that message. Try again or reopen the chat.");
    }
}

function hydrateChannelRecord(rawChannel: Record<string, any>, channelId: string): boolean {
    if (Array.isArray(rawChannel.recipients)) {
        for (const recipient of rawChannel.recipients) {
            if (!recipient || typeof recipient !== "object" || !recipient.id) continue;
            try {
                FluxDispatcher?.dispatch?.({ type: "USER_UPDATE", user: recipient });
            } catch {
                // Ignore recipient hydration error
            }
        }
    }

    const isThread = isThreadChannelRecord(rawChannel);
    const dispatchRecord = (payload: any) => {
        try {
            if (isThread) {
                FluxDispatcher?.dispatch?.({
                    type: "THREAD_CREATE",
                    channel: payload,
                    isNewlyCreated: false,
                });
            } else {
                FluxDispatcher?.dispatch?.({
                    type: "CHANNEL_CREATE",
                    channel: payload,
                });
            }
        } catch {
            // Try fallback below
        }
    };

    dispatchRecord(rawChannel);
    if (hasChannelLoaded(channelId)) return true;

    try {
        const record = createChannelRecordFromServer(rawChannel);
        if (record) {
            dispatchRecord(record);
        }
    } catch {
        // Fallback helper unavailable or failed
    }

    if (hasChannelLoaded(channelId)) return true;

    if (isThread) {
        try {
            FluxDispatcher?.dispatch?.({ type: "CHANNEL_CREATE", channel: rawChannel });
        } catch {
            // Ignore fallback error
        }
    }

    return hasChannelLoaded(channelId);
}

type HydrateResult =
    | { ok: true; channel?: Channel; guildId?: string; }
    | { ok: false; inaccessible: boolean; restUnavailable: boolean; };

async function hydrateChannel(channelId: string): Promise<HydrateResult> {
    const cached = getCachedChannel(channelId);
    if (cached && hasChannelLoaded(channelId)) {
        return {
            ok: true,
            channel: cached,
            guildId: isPrivateChannelRecord(cached) ? undefined : normalizeGuildId(cached.guild_id),
        };
    }

    if (typeof RestAPI?.get !== "function") {
        return { ok: false, inaccessible: false, restUnavailable: true };
    }

    try {
        const res = await withTimeout(
            RestAPI.get({ url: `/channels/${channelId}` }),
            JUMP_HYDRATE_TIMEOUT_MS,
        );
        const rawChannel = res?.body ?? res;
        if (!rawChannel || typeof rawChannel !== "object" || !rawChannel.id) {
            return { ok: false, inaccessible: false, restUnavailable: false };
        }

        hydrateChannelRecord(rawChannel, channelId);
        const hydratedChannel = getCachedChannel(channelId);
        const guildId = isPrivateChannelRecord(rawChannel)
            ? undefined
            : normalizeGuildId(hydratedChannel?.guild_id ?? rawChannel.guild_id);

        return { ok: true, channel: hydratedChannel, guildId };
    } catch (err) {
        const status = extractHttpStatus(err);
        if (status === 403 || status === 404) {
            return { ok: false, inaccessible: true, restUnavailable: false };
        }
        return { ok: false, inaccessible: false, restUnavailable: false };
    }
}

async function waitForChannelSelected(channelId: string, seq: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (seq === activeJumpSeq) {
        if (getSelectedChannelId() === channelId) return true;
        if (Date.now() >= deadline) return false;
        await sleep(JUMP_SETTLE_POLL_MS);
    }
    return false;
}

function transitionViaRouter(channelId: string, guildId: string | undefined, messageId?: string): boolean {
    const targetGuild = guildId ?? "@me";
    const path = messageId
        ? `/channels/${targetGuild}/${channelId}/${messageId}`
        : `/channels/${targetGuild}/${channelId}`;

    if (typeof NavigationRouter?.transitionTo === "function") {
        try {
            NavigationRouter.transitionTo(path);
            return true;
        } catch {
            // Fall through to transitionToGuild
        }
    }

    if (typeof NavigationRouter?.transitionToGuild === "function") {
        try {
            if (messageId) {
                NavigationRouter.transitionToGuild(targetGuild, channelId, messageId);
            } else {
                NavigationRouter.transitionToGuild(targetGuild, channelId);
            }
            return true;
        } catch {
            // Fall through to ChannelRouter
        }
    }

    if (hasChannelLoaded(channelId) && typeof ChannelRouter?.transitionToChannel === "function") {
        try {
            ChannelRouter.transitionToChannel(channelId);
            return true;
        } catch {
            return false;
        }
    }

    return false;
}

function scheduleJumpWatchdog(seq: number, channelId: string, messageId: string, allowRetry: boolean): void {
    cancelActiveJumpTimer();
    const delay = allowRetry ? JUMP_WATCHDOG_MS : JUMP_RECOVERY_WATCHDOG_MS;

    activeJumpTimer = setTimeout(() => {
        activeJumpTimer = null;
        if (seq !== activeJumpSeq) return;
        if (getSelectedChannelId() !== channelId) return;
        if (isMessageLoaded(channelId, messageId)) return;
        if (!isChannelStuckLoading(channelId)) return;

        clearStuckLoading(channelId);

        if (!allowRetry) {
            safeShowToast("Chat took too long to load that message. Try reopening the chat.");
            return;
        }

        const retry = callFetchMessagesAround(channelId, messageId);
        const started = retry.started ? retry : callMessageJump(channelId, messageId);

        if (!started.started) {
            safeShowToast("Couldn't load that message. Try reopening the chat.");
            return;
        }

        if (started.promise) {
            started.promise.catch(err => handleJumpFailure(seq, channelId, err));
        }

        scheduleJumpWatchdog(seq, channelId, messageId, false);
    }, delay);
}

function triggerJumpInSelectedChannel(seq: number, channelId: string, messageId: string): void {
    if (seq !== activeJumpSeq) return;

    const primary = callMessageJump(channelId, messageId);
    const active = primary.started ? primary : callFetchMessagesAround(channelId, messageId);

    if (!active.started) {
        if (isChannelStuckLoading(channelId)) {
            clearStuckLoading(channelId);
        }
        safeShowToast("Couldn't jump to that message in this chat.");
        return;
    }

    if (active.promise) {
        active.promise.catch(err => handleJumpFailure(seq, channelId, err));
    }

    if (!isMessageLoaded(channelId, messageId)) {
        scheduleJumpWatchdog(seq, channelId, messageId, true);
    }
}

async function performJumpToMessage(
    seq: number,
    channelId: string,
    messageId: string,
    guildIdHint?: string,
): Promise<void> {
    if (getSelectedChannelId() === channelId) {
        triggerJumpInSelectedChannel(seq, channelId, messageId);
        return;
    }

    let ch = getCachedChannel(channelId);
    let resolvedGuildId = resolveGuildId(channelId, guildIdHint);

    if (!ch || !hasChannelLoaded(channelId)) {
        const hydrated = await hydrateChannel(channelId);
        if (seq !== activeJumpSeq) return;

        if (!hydrated.ok) {
            if (hydrated.inaccessible) {
                safeShowToast("That chat or message is no longer accessible.");
                return;
            }
            if (!hydrated.restUnavailable && !resolvedGuildId) {
                safeShowToast("Couldn't load that chat. Check your connection and try again.");
                return;
            }
        } else {
            ch = hydrated.channel ?? getCachedChannel(channelId);
            resolvedGuildId = isPrivateChannelRecord(ch)
                ? undefined
                : (hydrated.guildId ?? resolveGuildId(channelId, guildIdHint));
        }
    }

    if (seq !== activeJumpSeq) return;

    if (getSelectedChannelId() === channelId) {
        triggerJumpInSelectedChannel(seq, channelId, messageId);
        return;
    }

    // Threads and forum posts (including archived threads) open most reliably via ChannelRouter.transitionToThread
    const canUseThreadRouter = Boolean(
        ch &&
        hasChannelLoaded(channelId) &&
        typeof ch.isThread === "function" &&
        ch.isThread() &&
        ch.parent_id &&
        typeof ChannelRouter?.transitionToThread === "function",
    );

    if (canUseThreadRouter && ch) {
        let threadTransitioned = false;
        try {
            ChannelRouter.transitionToThread(ch);
            threadTransitioned = true;
        } catch {
            threadTransitioned = false;
        }

        if (threadTransitioned) {
            const selected = await waitForChannelSelected(channelId, seq, JUMP_SETTLE_TIMEOUT_MS);
            if (seq !== activeJumpSeq) return;
            if (selected) {
                await sleep(JUMP_AFTER_SELECT_DELAY_MS);
                if (seq !== activeJumpSeq || getSelectedChannelId() !== channelId) return;
                triggerJumpInSelectedChannel(seq, channelId, messageId);
                return;
            }
        }
    }

    // Guild voice/stage text chats open reliably via ChannelRouter.transitionToChannel
    if (
        ch &&
        hasChannelLoaded(channelId) &&
        typeof ch.isGuildVocal === "function" &&
        ch.isGuildVocal() &&
        typeof ChannelRouter?.transitionToChannel === "function"
    ) {
        let vocalTransitioned = false;
        try {
            ChannelRouter.transitionToChannel(channelId);
            vocalTransitioned = true;
        } catch {
            vocalTransitioned = false;
        }

        if (vocalTransitioned) {
            const selected = await waitForChannelSelected(channelId, seq, JUMP_SETTLE_TIMEOUT_MS);
            if (seq !== activeJumpSeq) return;
            if (selected) {
                await sleep(JUMP_AFTER_SELECT_DELAY_MS);
                if (seq !== activeJumpSeq || getSelectedChannelId() !== channelId) return;
                triggerJumpInSelectedChannel(seq, channelId, messageId);
                return;
            }
        }
    }

    const transitioned = transitionViaRouter(channelId, resolvedGuildId, messageId);
    if (!transitioned) {
        safeShowToast("Navigation unavailable — could not open that message.");
        return;
    }

    let selected = await waitForChannelSelected(channelId, seq, JUMP_SETTLE_TIMEOUT_MS);
    if (seq !== activeJumpSeq) return;

    if (!selected && hasChannelLoaded(channelId) && typeof ChannelRouter?.transitionToChannel === "function") {
        try {
            ChannelRouter.transitionToChannel(channelId);
            selected = await waitForChannelSelected(channelId, seq, JUMP_SETTLE_TIMEOUT_MS);
        } catch {
            selected = false;
        }
        if (seq !== activeJumpSeq) return;
    }

    if (!selected) {
        safeShowToast("Could not open that chat. Try opening it directly.");
        return;
    }

    await sleep(JUMP_AFTER_SELECT_DELAY_MS);
    if (seq !== activeJumpSeq || getSelectedChannelId() !== channelId) return;

    let msgs: any;
    try {
        msgs = MessageStore?.getMessages?.(channelId);
    } catch {
        msgs = undefined;
    }

    const loaded = isMessageLoaded(channelId, messageId);
    const alreadyTargeting = msgs?.jumpTargetId === messageId;
    const loading = isChannelStuckLoading(channelId);

    if (loaded) {
        if (!alreadyTargeting) {
            const instant = callMessageJump(channelId, messageId);
            if (instant.promise) {
                instant.promise.catch(err => handleJumpFailure(seq, channelId, err));
            }
        }
        return;
    }

    if (!loading && !alreadyTargeting) {
        triggerJumpInSelectedChannel(seq, channelId, messageId);
        return;
    }

    scheduleJumpWatchdog(seq, channelId, messageId, true);
}

async function performJumpToChannel(seq: number, channelId: string, guildIdHint?: string): Promise<void> {
    if (getSelectedChannelId() === channelId) return;

    let ch = getCachedChannel(channelId);
    let resolvedGuildId = resolveGuildId(channelId, guildIdHint);

    if (!ch || !hasChannelLoaded(channelId)) {
        const hydrated = await hydrateChannel(channelId);
        if (seq !== activeJumpSeq) return;

        if (!hydrated.ok) {
            if (hydrated.inaccessible) {
                safeShowToast("That chat is no longer accessible.");
                return;
            }
            if (!hydrated.restUnavailable && !resolvedGuildId) {
                safeShowToast("Couldn't load that chat. Check your connection and try again.");
                return;
            }
        } else {
            ch = hydrated.channel ?? getCachedChannel(channelId);
            resolvedGuildId = isPrivateChannelRecord(ch)
                ? undefined
                : (hydrated.guildId ?? resolveGuildId(channelId, guildIdHint));
        }
    }

    if (seq !== activeJumpSeq) return;

    if (
        ch &&
        hasChannelLoaded(channelId) &&
        typeof ch.isThread === "function" &&
        ch.isThread() &&
        ch.parent_id &&
        typeof ChannelRouter?.transitionToThread === "function"
    ) {
        try {
            ChannelRouter.transitionToThread(ch);
            return;
        } catch {
            // Fall through
        }
    }

    if (hasChannelLoaded(channelId) && typeof ChannelRouter?.transitionToChannel === "function") {
        try {
            ChannelRouter.transitionToChannel(channelId);
            return;
        } catch {
            // Fall through
        }
    }

    if (!transitionViaRouter(channelId, resolvedGuildId)) {
        safeShowToast("Could not open that chat.");
    }
}

export function getMessageLink(channelId: string, messageId: string, guildId?: string): string {
    const cleanChannelId = channelId.trim();
    const cleanMessageId = messageId.trim();
    const resolvedGuildId = resolveGuildId(cleanChannelId, guildId);
    const prefix = resolvedGuildId ?? "@me";
    return `https://discord.com/channels/${prefix}/${cleanChannelId}/${cleanMessageId}`;
}

export function jumpToMessage(channelId: string, messageId: string, guildId?: string): void {
    const normalizedChannelId = normalizeSnowflake(channelId);
    const normalizedMessageId = normalizeSnowflake(messageId);
    if (!normalizedChannelId || !normalizedMessageId) {
        safeShowToast("Cannot jump: invalid message or channel ID.");
        return;
    }

    const seq = ++activeJumpSeq;
    cancelActiveJumpTimer();

    void performJumpToMessage(seq, normalizedChannelId, normalizedMessageId, guildId).catch(err => {
        handleJumpFailure(seq, normalizedChannelId, err);
    });
}

export function jumpToChannel(channelId: string, guildId?: string): void {
    const normalizedChannelId = normalizeSnowflake(channelId);
    if (!normalizedChannelId) {
        safeShowToast("Cannot open: invalid channel ID.");
        return;
    }

    const seq = ++activeJumpSeq;
    cancelActiveJumpTimer();

    void performJumpToChannel(seq, normalizedChannelId, guildId).catch(() => {
        if (seq === activeJumpSeq) {
            safeShowToast("Could not open that chat.");
        }
    });
}

export function jumpToGuild(guildId: string): void {
    const trimmed = typeof guildId === "string" ? guildId.trim() : "";
    if (!trimmed || trimmed === "null" || trimmed === "undefined") return;
    if (trimmed !== "@me" && trimmed !== "@favorites" && !SNOWFLAKE_RE.test(trimmed)) return;

    try {
        if (typeof NavigationRouter?.transitionToGuild === "function") {
            NavigationRouter.transitionToGuild(trimmed);
            return;
        }
        NavigationRouter?.transitionTo?.(`/channels/${trimmed}`);
    } catch {
        safeShowToast("Could not open that server.");
    }
}

export async function openDmWithUser(userId: string): Promise<void> {
    const normalizedUserId = normalizeSnowflake(userId);
    if (!normalizedUserId) return;

    try {
        const existingDmId = ChannelStore?.getDMFromUserId?.(normalizedUserId);
        if (existingDmId) {
            jumpToChannel(existingDmId);
            return;
        }
        if (typeof ChannelActionCreators?.openPrivateChannel === "function") {
            const opened = await withTimeout(
                ChannelActionCreators.openPrivateChannel(normalizedUserId),
                DM_OPEN_TIMEOUT_MS,
            );
            if (typeof opened === "string" && normalizeSnowflake(opened) && getSelectedChannelId() !== opened) {
                jumpToChannel(opened);
            }
        }
    } catch {
        safeShowToast("Could not open direct message with that user.");
    }
}

export function getChannelLabel(channelId: string): ChannelLabelInfo {
    try {
        const ch = getCachedChannel(channelId);
        if (!ch) {
            return {
                name: channelId,
                isDm: false,
                isGroupDm: false,
                isThread: false,
            };
        }

        const isDm = Boolean(ch.isDM?.() || ch.type === 1);
        const isGroupDm = Boolean(ch.isGroupDM?.() || ch.type === 3);
        const isThread = isThreadChannelRecord(ch);
        const guildId = isPrivateChannelRecord(ch) ? undefined : normalizeGuildId(ch.guild_id);
        const guildName = guildId ? GuildStore?.getGuild?.(guildId)?.name : undefined;

        if (isDm) {
            const recipientId = ch.getRecipientId?.();
            const user = recipientId ? UserStore?.getUser?.(recipientId) : undefined;
            if (user) {
                return {
                    name: user.globalName || user.username,
                    isDm: true,
                    isGroupDm: false,
                    isThread: false,
                };
            }
            const raw = ch.rawRecipients?.[0];
            if (raw) {
                return {
                    name: raw.global_name || raw.username,
                    isDm: true,
                    isGroupDm: false,
                    isThread: false,
                };
            }
            return {
                name: ch.name || `DM (${channelId})`,
                isDm: true,
                isGroupDm: false,
                isThread: false,
            };
        }

        if (isGroupDm) {
            let groupName = ch.name;
            if (!groupName) {
                const names = (ch.rawRecipients ?? [])
                    .map(r => r.global_name || r.username)
                    .filter(Boolean)
                    .slice(0, 3);
                groupName = names.length > 0 ? names.join(", ") : `Group (${channelId})`;
            }
            return {
                name: groupName,
                isDm: true,
                isGroupDm: true,
                isThread: false,
            };
        }

        return {
            name: ch.name || channelId,
            guildName,
            guildId,
            isDm: false,
            isGroupDm: false,
            isThread,
        };
    } catch {
        return {
            name: channelId,
            isDm: false,
            isGroupDm: false,
            isThread: false,
        };
    }
}

export function getUserAvatar(userId: string, avatarHash?: string | null): string | undefined {
    try {
        const user = UserStore?.getUser?.(userId);
        if (user && IconUtils?.getUserAvatarURL) {
            return IconUtils.getUserAvatarURL(user, false, 64);
        }
        if (avatarHash) {
            const ext = avatarHash.startsWith("a_") ? "gif" : "png";
            return `https://cdn.discordapp.com/avatars/${userId}/${avatarHash}.${ext}?size=64`;
        }
        const safeId = SNOWFLAKE_RE.test(userId) ? userId : "0";
        const index = Number((BigInt(safeId) >> 22n) % 6n);
        return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
    } catch {
        return undefined;
    }
}

export function getGuildIcon(guildId: string, iconHash?: string): string | undefined {
    try {
        const guild = GuildStore?.getGuild?.(guildId);
        if (guild && IconUtils?.getGuildIconURL) {
            return IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon ?? undefined, size: 64, canAnimate: false });
        }
        if (iconHash) {
            return `https://cdn.discordapp.com/icons/${guildId}/${iconHash}.png?size=64`;
        }
        return undefined;
    } catch {
        return undefined;
    }
}

export function getChannelIcon(channelId: string): string | undefined {
    try {
        const ch = getCachedChannel(channelId);
        if (!ch) return undefined;
        if (ch.isDM?.() || ch.type === 1) {
            const recipientId = ch.getRecipientId?.();
            if (recipientId) return getUserAvatar(recipientId);
        }
        if (ch.icon && IconUtils?.getChannelIconURL) {
            return IconUtils.getChannelIconURL({ id: ch.id, icon: ch.icon, size: 64 });
        }
        return undefined;
    } catch {
        return undefined;
    }
}
