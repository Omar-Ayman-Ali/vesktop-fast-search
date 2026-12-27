/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import type { SearchScope } from "./types";

export const settings = definePluginSettings({
    replaceHeaderSearchBar: {
        type: OptionType.BOOLEAN,
        description: "Replace the channel/server/DM top-right search bar with FastSearch",
        default: true,
    },
    replaceDmSidebarSearch: {
        type: OptionType.BOOLEAN,
        description: "Upgrade the DM sidebar 'Find or start a conversation' bar to open FastSearch Spotlight",
        default: true,
    },
    interceptCtrlF: {
        type: OptionType.BOOLEAN,
        description: "Focus FastSearch on Ctrl+F (current chat) and open Spotlight on Ctrl+Shift+F (everything)",
        default: true,
    },
    interceptCtrlK: {
        type: OptionType.BOOLEAN,
        description: "Also open FastSearch Spotlight on Ctrl+K (overrides Discord Quick Switcher)",
        default: false,
    },
    defaultScope: {
        type: OptionType.SELECT,
        description: "Default search scope when opening FastSearch from a channel",
        options: [
            { label: "This Chat", value: "current_channel", default: true },
            { label: "Current Server", value: "current_guild" },
            { label: "All DMs", value: "all_dms" },
            { label: "Everything", value: "everything" },
        ],
    },
    enableLocalIndex: {
        type: OptionType.BOOLEAN,
        description: "Maintain a persistent local IndexedDB + in-memory inverted index for 0ms keyword search",
        default: true,
    },
    maxIndexedMessages: {
        type: OptionType.NUMBER,
        description: "Maximum number of messages cached in the local FastSearch index",
        default: 50000,
        min: 5000,
        max: 250000,
    },
    autoSearchApi: {
        type: OptionType.BOOLEAN,
        description: "Automatically query Discord's server/DM search APIs after typing stops",
        default: true,
    },
    debounceMs: {
        type: OptionType.NUMBER,
        description: "Debounce delay before querying Discord's remote search API (ms)",
        default: 150,
        min: 50,
        max: 1000,
    },
    includeNsfw: {
        type: OptionType.BOOLEAN,
        description: "Include age-restricted (NSFW) channels in search queries",
        default: true,
    },
    showKeyboardHints: {
        type: OptionType.BOOLEAN,
        description: "Show keyboard navigation hints in the FastSearch footer",
        default: true,
    },
});

export function getDefaultScopeSetting(): SearchScope {
    const val = settings.store.defaultScope;
    if (val === "current_channel" || val === "current_guild" || val === "all_dms" || val === "everything") {
        return val;
    }
    return "current_channel";
}
