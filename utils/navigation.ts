/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    ChannelActionCreators,
    ChannelRouter,
    ChannelStore,
    GuildStore,
    IconUtils,
    MessageActions,
    NavigationRouter,
    SelectedChannelStore,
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

export function getMessageLink(channelId: string, messageId: string, guildId?: string): string {
    const resolvedGuildId = guildId || ChannelStore?.getChannel?.(channelId)?.guild_id;
    const prefix = resolvedGuildId || "@me";
    return `https://discord.com/channels/${prefix}/${channelId}/${messageId}`;
}

export function jumpToMessage(channelId: string, messageId: string, guildId?: string): void {
    try {
        const currentChannelId = SelectedChannelStore?.getChannelId?.();
        if (currentChannelId === channelId && MessageActions?.jumpToMessage) {
            MessageActions.jumpToMessage({
                channelId,
                messageId,
                flash: true,
                jumpType: "INSTANT",
            });
            return;
        }

        const resolvedGuildId = guildId || ChannelStore?.getChannel?.(channelId)?.guild_id;
        const path = resolvedGuildId
            ? `/channels/${resolvedGuildId}/${channelId}/${messageId}`
            : `/channels/@me/${channelId}/${messageId}`;
        NavigationRouter?.transitionTo?.(path);
    } catch {
        // Ignore navigation errors on deleted/inaccessible targets
    }
}

export function jumpToChannel(channelId: string, guildId?: string): void {
    try {
        if (ChannelRouter?.transitionToChannel) {
            ChannelRouter.transitionToChannel(channelId);
            return;
        }
        const resolvedGuildId = guildId || ChannelStore?.getChannel?.(channelId)?.guild_id;
        const path = resolvedGuildId
            ? `/channels/${resolvedGuildId}/${channelId}`
            : `/channels/@me/${channelId}`;
        NavigationRouter?.transitionTo?.(path);
    } catch {
        // Ignore navigation failure
    }
}

export function jumpToGuild(guildId: string): void {
    try {
        NavigationRouter?.transitionToGuild?.(guildId);
    } catch {
        // Ignore navigation failure
    }
}

export async function openDmWithUser(userId: string): Promise<void> {
    try {
        const existingDmId = ChannelStore?.getDMFromUserId?.(userId);
        if (existingDmId) {
            jumpToChannel(existingDmId);
            return;
        }
        if (ChannelActionCreators?.openPrivateChannel) {
            await ChannelActionCreators.openPrivateChannel(userId);
        }
    } catch {
        // Ignore failure when opening DM
    }
}

export function getChannelLabel(channelId: string): ChannelLabelInfo {
    try {
        const ch = ChannelStore?.getChannel?.(channelId);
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
        const isThread = Boolean(ch.isThread?.());
        const guildId = ch.guild_id || undefined;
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
        const index = Number((BigInt(userId || "0") >> 22n) % 6n);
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
        const ch = ChannelStore?.getChannel?.(channelId);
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
