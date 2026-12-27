/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption } from "@api/Commands";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Span } from "@components/Span";
import definePlugin from "@utils/types";
import { ChannelStore, ComponentDispatch, React, showToast, useState } from "@webpack/common";

import { mountGlobalSearchOverlay, unmountGlobalSearchOverlay } from "./components/GlobalSearchOverlay";
import { HeaderSearchBarComponent } from "./components/HeaderSearchBar";
import {
    clearLocalIndex,
    disposeLocalIndex,
    getLocalIndexStats,
    indexRawMessages,
    initLocalIndex,
    removeIndexedMessages,
} from "./engine/localIndex";
import { normalizeGuildId } from "./engine/queryParser";
import { clearRecentSearches } from "./engine/recentSearches";
import { invalidateSearchCache } from "./engine/remoteSearch";
import { handleFocusSearchEvent, openSpotlight } from "./engine/searchController";
import { settings } from "./settings";
import type { SearchScope } from "./types";

let focusSearchHandler: ((payload?: { prefillCurrentChannel?: boolean; }) => void) | null = null;
let keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

function FastSearchAbout() {
    const [stats, setStats] = useState(() => getLocalIndexStats());

    return (
        <div className="vc-fs-about-card">
            <Span size="sm">
                <strong>FastSearch</strong> replaces Vesktop&apos;s header and DM search bars with a multi-tier engine:
                an instant 0ms local inverted index ({stats.count.toLocaleString()} messages across {stats.channelCount} chats),
                fuzzy navigation for channels/DMs/people/servers, and concurrent Discord API search with boolean operators,
                quotes, negations, <code>/regex/</code>, and smart date filters.
            </Span>
            <div className="vc-fs-about-actions">
                <Button
                    variant="primary"
                    size="small"
                    onClick={() => openSpotlight({ scope: "everything" })}
                >
                    Open FastSearch
                </Button>
                <Button
                    variant="secondary"
                    size="small"
                    onClick={() => {
                        void clearLocalIndex().then(() => {
                            setStats(getLocalIndexStats());
                            showToast({ text: "Cleared FastSearch local index", variant: "success" });
                        });
                    }}
                >
                    Clear Local Index
                </Button>
                <Button
                    variant="secondary"
                    size="small"
                    onClick={() => {
                        void clearRecentSearches().then(() => {
                            showToast({ text: "Cleared recent searches", variant: "success" });
                        });
                    }}
                >
                    Clear Recent Searches
                </Button>
            </div>
        </div>
    );
}

export default definePlugin({
    name: "FastSearch",
    description: "Fast, keyword-optimized search bar replacing Vesktop's header & DM search with instant local indexing, fuzzy chat/user lookup, and cross-DM/server API search.",
    tags: ["Chat", "Utility", "Shortcuts"],
    authors: [{ name: "Omar Ayman Ali", id: 0n }],
    settings,
    settingsAboutComponent: FastSearchAbout,

    patches: [
        {
            // Replace the channel/server/DM header toolbar Search component while preserving hideSearch
            find: 'name:"Search",renderLoader:',
            replacement: {
                match: /\(0,(\i)\.jsx\)\((\i),\{guildId:(\i),channelId:(\i),className:(\i\.\i)\},(\i\?\?\i)\)/,
                replace: "(0,$1.jsx)($self.HeaderSearchBar,{guildId:$3,channelId:$4,className:$5,NativeSearch:$2},$6)",
            },
        },
        {
            // Upgrade the DM sidebar 'Find or start a conversation' bar to open FastSearch Spotlight
            find: 'tutorialId:"direct-messages"',
            replacement: {
                match: /return\(0,(\i\.\i)\)\("DM_SEARCH"\)/,
                replace: 'return $self.handleDmSearchClick(()=>(0,$1)("DM_SEARCH"))',
            },
        },
    ],

    HeaderSearchBar: ErrorBoundary.wrap(HeaderSearchBarComponent, { noop: false }),

    handleDmSearchClick(openNative: () => unknown) {
        try {
            if (settings.store.replaceDmSidebarSearch) {
                openSpotlight({ scope: "everything" });
                return;
            }
        } catch {
            // Fall back to Discord's native quick switcher on error
        }
        return openNative();
    },

    flux: {
        MESSAGE_CREATE(ev: any) {
            try {
                const msg = ev?.message;
                if (msg?.id) {
                    const chId = msg.channel_id ?? ev?.channelId;
                    const guildId = normalizeGuildId(
                        msg.guild_id ?? ev?.guild_id ?? ev?.guildId ?? (chId ? ChannelStore?.getChannel?.(chId)?.guild_id : undefined),
                    );
                    indexRawMessages([msg], guildId);
                    invalidateSearchCache(chId, guildId);
                }
            } catch {
                // Ignore flux indexing error
            }
        },
        MESSAGE_UPDATE(ev: any) {
            try {
                const msg = ev?.message;
                if (msg?.id) {
                    const chId = msg.channel_id ?? ev?.channelId;
                    const guildId = normalizeGuildId(
                        msg.guild_id ?? ev?.guild_id ?? ev?.guildId ?? (chId ? ChannelStore?.getChannel?.(chId)?.guild_id : undefined),
                    );
                    indexRawMessages([msg], guildId);
                    invalidateSearchCache(chId, guildId);
                }
            } catch {
                // Ignore flux indexing error
            }
        },
        MESSAGE_DELETE(ev: any) {
            try {
                if (ev?.id) {
                    removeIndexedMessages([String(ev.id)]);
                    invalidateSearchCache(ev?.channelId, normalizeGuildId(ev?.guildId ?? ev?.guild_id));
                }
            } catch {
                // Ignore flux delete error
            }
        },
        MESSAGE_DELETE_BULK(ev: any) {
            try {
                if (Array.isArray(ev?.ids) && ev.ids.length > 0) {
                    removeIndexedMessages(ev.ids.map(String));
                    invalidateSearchCache(ev?.channelId, normalizeGuildId(ev?.guildId ?? ev?.guild_id));
                }
            } catch {
                // Ignore flux bulk delete error
            }
        },
        LOAD_MESSAGES_SUCCESS(ev: any) {
            try {
                if (Array.isArray(ev?.messages) && ev.messages.length > 0) {
                    const chId = ev?.channelId ?? ev.messages[0]?.channel_id;
                    const guildId = normalizeGuildId(
                        ev?.guildId ?? ev?.guild_id ?? (chId ? ChannelStore?.getChannel?.(chId)?.guild_id : undefined),
                    );
                    indexRawMessages(ev.messages, guildId);
                }
            } catch {
                // Ignore batch load indexing error
            }
        },
        SEARCH_MESSAGES_SUCCESS(ev: any) {
            try {
                const guildId = normalizeGuildId(ev?.guildId ?? ev?.guild_id);
                if (Array.isArray(ev?.data)) {
                    for (const tab of ev.data) {
                        if (Array.isArray(tab?.messages)) {
                            const flat = tab.messages.flat().filter(Boolean);
                            if (flat.length > 0) indexRawMessages(flat, guildId);
                        }
                    }
                } else if (Array.isArray(ev?.messages)) {
                    const flat = ev.messages.flat().filter(Boolean);
                    if (flat.length > 0) indexRawMessages(flat, guildId);
                }
            } catch {
                // Ignore search response indexing error
            }
        },
    },

    start() {
        // 220 was the old default and is persisted in existing installs
        if (settings.store.debounceMs === 220) settings.store.debounceMs = 150;
        void initLocalIndex();
        mountGlobalSearchOverlay();

        focusSearchHandler = payload => {
            try {
                if (!settings.store.interceptCtrlF) return;
                handleFocusSearchEvent(payload?.prefillCurrentChannel !== false);
            } catch {
                // Ignore focus error
            }
        };
        ComponentDispatch?.subscribe?.("FOCUS_SEARCH", focusSearchHandler);

        keydownHandler = (ev: KeyboardEvent) => {
            try {
                if (!settings.store.interceptCtrlK) return;
                if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "k") {
                    ev.preventDefault();
                    ev.stopPropagation();
                    openSpotlight({ scope: "everything" });
                }
            } catch {
                // Ignore keydown error
            }
        };
        window.addEventListener("keydown", keydownHandler, true);
    },

    stop() {
        if (focusSearchHandler) {
            ComponentDispatch?.unsubscribe?.("FOCUS_SEARCH", focusSearchHandler);
            focusSearchHandler = null;
        }
        if (keydownHandler) {
            window.removeEventListener("keydown", keydownHandler, true);
            keydownHandler = null;
        }
        unmountGlobalSearchOverlay();
        disposeLocalIndex();
    },

    commands: [
        {
            name: "fastsearch",
            description: "Open FastSearch Spotlight across chats, DMs, and servers",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                {
                    name: "query",
                    description: "Keywords or filters (e.g. from:me has:file after:7d)",
                    type: ApplicationCommandOptionType.STRING,
                    required: false,
                },
                {
                    name: "scope",
                    description: "Search scope (current_channel, current_guild, all_dms, everything)",
                    type: ApplicationCommandOptionType.STRING,
                    required: false,
                    choices: [
                        { name: "This Chat", label: "This Chat", value: "current_channel" },
                        { name: "Current Server", label: "Current Server", value: "current_guild" },
                        { name: "All DMs", label: "All DMs", value: "all_dms" },
                        { name: "Everything", label: "Everything", value: "everything" },
                    ],
                },
            ],
            execute(args, ctx) {
                const query = findOption<string>(args, "query") ?? "";
                const rawScope = findOption<string>(args, "scope");
                const scope: SearchScope = (
                    rawScope === "current_channel" ||
                    rawScope === "current_guild" ||
                    rawScope === "all_dms" ||
                    rawScope === "everything"
                )
                    ? rawScope
                    : "everything";

                openSpotlight({
                    scope,
                    initialQuery: query,
                    guildId: normalizeGuildId(ctx.guild?.id),
                    channelId: ctx.channel?.id,
                });
            },
        },
    ],
});
