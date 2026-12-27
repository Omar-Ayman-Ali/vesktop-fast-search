/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { copyWithToast } from "@utils/discord";
import { React, useEffect, useRef } from "@webpack/common";

import { getLocalIndexStats } from "../engine/localIndex";
import { extractHighlightSegments } from "../engine/queryParser";
import { useFastSearch } from "../engine/searchController";
import { settings } from "../settings";
import type {
    AutocompleteSuggestion,
    EntityResult,
    MessageResult,
    ResultCategory,
    SearchScope,
    SortMode,
} from "../types";
import { getChannelLabel, getMessageLink } from "../utils/navigation";
import { formatExactTime, formatRelativeTime } from "../utils/snowflake";
import {
    AtIcon,
    BoltIcon,
    ClockIcon,
    CloseIcon,
    CloudIcon,
    CopyIcon,
    DatabaseIcon,
    HashIcon,
    PaperclipIcon,
    PinIcon,
    ServerIcon,
    ThreadIcon,
    UsersIcon,
} from "./Icons";

export type FastSearchControllerState = ReturnType<typeof useFastSearch>;

export function handleSearchKeyDown(
    ev: React.KeyboardEvent<HTMLInputElement>,
    controller: FastSearchControllerState,
    onEscape: () => void,
    inputEl?: HTMLInputElement | null,
): void {
    const acLen = controller.autocompleteSuggestions.length;

    if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onEscape();
        return;
    }

    if (ev.key === "ArrowDown") {
        ev.preventDefault();
        ev.stopPropagation();
        if (acLen > 0) {
            controller.setAutocompleteIndex(prev => (prev + 1) % acLen);
        } else {
            controller.moveSelection(1);
        }
        return;
    }

    if (ev.key === "ArrowUp") {
        ev.preventDefault();
        ev.stopPropagation();
        if (acLen > 0) {
            controller.setAutocompleteIndex(prev => (prev - 1 + acLen) % acLen);
        } else {
            controller.moveSelection(-1);
        }
        return;
    }

    if (ev.key === "Tab") {
        ev.preventDefault();
        ev.stopPropagation();
        if (acLen > 0) {
            const sug = controller.autocompleteSuggestions[controller.autocompleteIndex];
            if (sug) {
                const next = controller.applyAutocomplete(sug);
                requestAnimationFrame(() => {
                    if (inputEl) {
                        inputEl.focus();
                        const caret = next.length;
                        inputEl.setSelectionRange(caret, caret);
                    }
                });
            }
        } else {
            controller.cycleScope(ev.shiftKey);
        }
        return;
    }

    if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        if (acLen > 0) {
            const sug = controller.autocompleteSuggestions[controller.autocompleteIndex];
            if (sug) {
                controller.applyAutocomplete(sug);
                return;
            }
        }
        controller.activateSelected();
    }
}

const SCOPE_LABELS: Record<SearchScope, string> = {
    current_channel: "This Chat",
    current_guild: "Server",
    all_dms: "All DMs",
    everything: "All Chats",
};

const SORT_TABS: Array<{ id: SortMode; label: string; }> = [
    { id: "newest", label: "New" },
    { id: "oldest", label: "Old" },
    { id: "relevant", label: "Relevant" },
];

const QUICK_CHIPS: Array<{ prefix: string; value: string; token: string; }> = [
    { prefix: "from:", value: "me", token: "from:me" },
    { prefix: "has:", value: "image", token: "has:image" },
    { prefix: "has:", value: "file", token: "has:file" },
    { prefix: "has:", value: "link", token: "has:link" },
    { prefix: "pinned:", value: "true", token: "pinned:true" },
    { prefix: "after:", value: "7d", token: "after:7d" },
];

const SYNTAX_EXAMPLES: Array<{ label: string; query: string; desc: string; }> = [
    { label: "from:user", query: "from:me", desc: "messages from a specific user" },
    { label: "has:file", query: "has:file", desc: "link, embed, image, or file" },
    { label: "\"exact phrase\"", query: "\"exact phrase\"", desc: "match an exact phrase" },
    { label: "after:7d", query: "after:7d", desc: "messages from the last 7 days" },
    { label: "-exclude", query: "hello -spam", desc: "exclude a keyword" },
    { label: "/regex/i", query: "/err(or)?\\s+\\d+/i", desc: "regular expression match" },
];

interface SearchResultsPanelProps {
    controller: FastSearchControllerState;
    guildId?: string;
    channelId?: string;
    mode: "dropdown" | "spotlight";
    onRefocusInput: () => void;
    onUseNativeSearch?: () => void;
    onSwitchToSpotlight?: () => void;
}

function renderEntityIcon(entity: EntityResult) {
    if (entity.avatarUrl) {
        return <img className="vc-fs-avatar-sm" src={entity.avatarUrl} alt="" />;
    }
    if (entity.iconUrl) {
        return <img className="vc-fs-avatar-sm vc-fs-avatar-guild" src={entity.iconUrl} alt="" />;
    }
    if (entity.kind === "guild") {
        return (
            <span className="vc-fs-entity-icon">
                <ServerIcon size={16} />
            </span>
        );
    }
    if (entity.kind === "thread") {
        return (
            <span className="vc-fs-entity-icon">
                <ThreadIcon size={16} />
            </span>
        );
    }
    if (entity.kind === "group_dm") {
        return (
            <span className="vc-fs-entity-icon">
                <UsersIcon size={16} />
            </span>
        );
    }
    if (entity.kind === "user" || entity.kind === "dm") {
        return (
            <span className="vc-fs-entity-icon">
                <AtIcon size={16} />
            </span>
        );
    }
    return (
        <span className="vc-fs-entity-icon">
            <HashIcon size={16} />
        </span>
    );
}

function SourceBadge({ source }: { source: MessageResult["source"]; }) {
    if (source === "local") {
        return (
            <span className="vc-fs-src vc-fs-src-local" title="Instant local index hit">
                <BoltIcon size={10} />
            </span>
        );
    }
    if (source === "api") {
        return (
            <span className="vc-fs-src vc-fs-src-api" title="Discord search API hit">
                <CloudIcon size={11} />
            </span>
        );
    }
    return (
        <span className="vc-fs-src vc-fs-src-both" title="Matched locally and via Discord API">
            <BoltIcon size={10} />
        </span>
    );
}

interface MessageGroup {
    key: string;
    channelId: string;
    channelName: string;
    guildName?: string;
    isDm: boolean;
    messages: MessageResult[];
}

function groupConsecutiveMessages(messages: MessageResult[]): MessageGroup[] {
    const groups: MessageGroup[] = [];
    for (const msg of messages) {
        const last = groups[groups.length - 1];
        if (last && last.channelId === msg.channelId) {
            last.messages.push(msg);
        } else {
            groups.push({
                key: `${msg.channelId}-${msg.id}`,
                channelId: msg.channelId,
                channelName: msg.channelName,
                guildName: msg.guildName,
                isDm: msg.isDm,
                messages: [msg],
            });
        }
    }
    return groups;
}

export function SearchResultsPanel({
    controller,
    guildId,
    channelId,
    mode,
    onRefocusInput,
    onUseNativeSearch,
    onSwitchToSpotlight,
}: SearchResultsPanelProps) {
    const { showKeyboardHints } = settings.use(["showKeyboardHints"]);
    const activeRowRef = useRef<HTMLDivElement | null>(null);

    const {
        query,
        setQuery,
        setCursorPos,
        scope,
        setScope,
        sort,
        setSort,
        category,
        setCategory,
        parsed,
        hasCriteria,
        localElapsedMs,
        remoteState,
        entityResults,
        mergedMessages,
        visibleEntities,
        visibleMessages,
        flattenedItems,
        selectedIndex,
        setSelectedIndex,
        activateItem,
        autocompleteSuggestions,
        autocompleteIndex,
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
        availableScopes,
        effectiveChannelId,
    } = controller;

    useEffect(() => {
        activeRowRef.current?.scrollIntoView({ block: "nearest" });
    }, [selectedIndex]);

    const remainingServers = Math.max(0, remoteState.totalGuildsAvailable - remoteState.searchedGuildsCount);
    const totalEntitiesCount =
        entityResults.channels.length +
        entityResults.people.length +
        entityResults.servers.length;

    const indexStats = getLocalIndexStats();
    const resolvedChannelId = effectiveChannelId ?? channelId;
    const channelLabel = resolvedChannelId ? getChannelLabel(resolvedChannelId) : null;

    const handleSelectSuggestion = (suggestion: AutocompleteSuggestion) => {
        applyAutocomplete(suggestion);
        onRefocusInput();
    };

    const insertQueryExample = (text: string) => {
        setQuery(text);
        setCursorPos(text.length);
        onRefocusInput();
    };

    const applyFilterFromEntity = (entity: EntityResult) => {
        if (entity.kind === "user") {
            const clean = entity.subtitle.startsWith("@")
                ? entity.subtitle.slice(1)
                : entity.title;
            const token = /\s/.test(clean) ? `from:"${clean}"` : `from:${clean}`;
            const next = `${token} `;
            setQuery(next);
            setCursorPos(next.length);
            onRefocusInput();
            return;
        }
        if (entity.channelId) {
            const rawName = entity.title.replace(/^#/, "");
            const token = /\s/.test(rawName) ? `in:"${rawName}"` : `in:${rawName}`;
            const next = `${token} `;
            setQuery(next);
            setCursorPos(next.length);
            onRefocusInput();
        }
    };

    const categories: Array<{ id: ResultCategory; label: string; count: number; }> = [
        { id: "all", label: "All", count: totalEntitiesCount + mergedMessages.length },
        { id: "messages", label: "Messages", count: mergedMessages.length },
        { id: "channels", label: "Chats", count: entityResults.channels.length },
        { id: "people", label: "People", count: entityResults.people.length },
        { id: "servers", label: "Servers", count: entityResults.servers.length },
    ];

    const messageGroups = groupConsecutiveMessages(visibleMessages);
    const displayHitCount =
        remoteState.totalResults !== null && scope !== "everything" && remoteState.totalResults > mergedMessages.length
            ? remoteState.totalResults
            : mergedMessages.length;

    let flatIdxCounter = 0;

    return (
        <div className={`vc-fs-panel ${mode === "spotlight" ? "vc-fs-panel-spotlight" : "vc-fs-panel-dropdown"}`}>
            {/* Top Scope Bar */}
            <div className="vc-fs-scope-bar">
                <div className="vc-fs-scopes" role="tablist" aria-label="Search scope">
                    {availableScopes.map(s => (
                        <button
                            key={s}
                            type="button"
                            role="tab"
                            aria-selected={scope === s}
                            className={`vc-fs-scope-btn ${scope === s ? "is-active" : ""}`}
                            onClick={() => {
                                setScope(s);
                                onRefocusInput();
                            }}
                        >
                            {s === "current_channel" && channelLabel
                                ? (channelLabel.isDm ? `@${channelLabel.name}` : `#${channelLabel.name}`)
                                : SCOPE_LABELS[s]}
                        </button>
                    ))}
                </div>

                {scope === "current_channel" && channelLabel && (
                    <span
                        className="vc-fs-scope-hint"
                        title={
                            parsed.channelQueries.length > 0
                                ? "Using explicit in: channel filter"
                                : "Results are strictly limited to this chat"
                        }
                    >
                        {parsed.channelQueries.length > 0 ? "Filtered by in:" : "This chat only"}
                    </span>
                )}
            </div>

            {/* Filter Options Strip (Discord search token style) */}
            <div className="vc-fs-chips-row">
                {QUICK_CHIPS.map(chip => {
                    const active = new RegExp(`(?:^|\\s)${chip.token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "i").test(query);
                    return (
                        <button
                            key={chip.token}
                            type="button"
                            className={`vc-fs-chip ${active ? "is-active" : ""}`}
                            onClick={() => {
                                toggleTokenInQuery(chip.token);
                                onRefocusInput();
                            }}
                        >
                            <span className="vc-fs-chip-key">{chip.prefix}</span>
                            <span className="vc-fs-chip-val">{chip.value}</span>
                        </button>
                    );
                })}
                <button
                    type="button"
                    className={`vc-fs-chip ${parsed.regex ? "is-active" : ""}`}
                    onClick={() => {
                        if (!parsed.regex) {
                            const next = query.trim() ? `${query.trim()} //i` : "//i";
                            setQuery(next);
                            setCursorPos(next.length - 2);
                            onRefocusInput();
                        }
                    }}
                    title="Insert /regex/i pattern"
                >
                    <span className="vc-fs-chip-val">/regex/</span>
                </button>
            </div>

            {/* Inline Autocomplete Popover Section */}
            {autocompleteSuggestions.length > 0 && (
                <div className="vc-fs-autocomplete" role="listbox" aria-label="Search suggestions">
                    <div className="vc-fs-ac-header">Search Options</div>
                    {autocompleteSuggestions.map((sug, idx) => (
                        <button
                            key={`${sug.label}-${idx}`}
                            type="button"
                            role="option"
                            aria-selected={idx === autocompleteIndex}
                            className={`vc-fs-ac-item ${idx === autocompleteIndex ? "is-active" : ""}`}
                            onClick={() => handleSelectSuggestion(sug)}
                        >
                            {sug.avatarUrl && <img className="vc-fs-ac-avatar" src={sug.avatarUrl} alt="" />}
                            <span className="vc-fs-ac-label">{sug.label}</span>
                            {sug.description && <span className="vc-fs-ac-desc">{sug.description}</span>}
                        </button>
                    ))}
                </div>
            )}

            {/* Discord-style Results Header (Count + Sort Tabs) */}
            {hasCriteria && (totalEntitiesCount > 0 || mergedMessages.length > 0) && (
                <div className="vc-fs-results-header">
                    <div className="vc-fs-cats" role="tablist" aria-label="Result categories">
                        {categories.map(cat => (
                            <button
                                key={cat.id}
                                type="button"
                                role="tab"
                                aria-selected={category === cat.id}
                                className={`vc-fs-cat-btn ${category === cat.id ? "is-active" : ""}`}
                                onClick={() => {
                                    setCategory(cat.id);
                                    onRefocusInput();
                                }}
                            >
                                <span>{cat.label}</span>
                                <span className="vc-fs-cat-count">{cat.count}</span>
                            </button>
                        ))}
                    </div>

                    <div className="vc-fs-sort-tabs" role="tablist" aria-label="Sort results">
                        {SORT_TABS.map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={sort === tab.id}
                                className={`vc-fs-sort-tab ${sort === tab.id ? "is-active" : ""}`}
                                onClick={() => {
                                    setSort(tab.id);
                                    onRefocusInput();
                                }}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Inline Status Notices (Discord inline notice style) */}
            {parsed.regexError && (
                <div className="vc-fs-banner vc-fs-banner-warn">
                    Invalid regex: {parsed.regexError}
                </div>
            )}

            {remoteState.indexing && (
                <div className="vc-fs-banner vc-fs-banner-info">
                    <span className="vc-fs-spinner vc-fs-spinner-sm" />
                    <span>{remoteState.indexingMessage || "Discord is indexing older messages — retrying automatically..."}</span>
                </div>
            )}

            {remoteState.error && (
                <div className="vc-fs-banner vc-fs-banner-error">
                    <span>{remoteState.error}</span>
                    <button
                        type="button"
                        className="vc-fs-mini-btn"
                        onClick={() => void runRemoteSearch()}
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Scrollable Results Body */}
            <div className="vc-fs-body">
                {!hasCriteria ? (
                    <div className="vc-fs-empty-state">
                        {recentSearches.length > 0 && (
                            <div className="vc-fs-section">
                                <div className="vc-fs-section-title">History</div>
                                <div className="vc-fs-recent-list">
                                    {recentSearches.map(item => (
                                        <div key={item} className="vc-fs-recent-row">
                                            <button
                                                type="button"
                                                className="vc-fs-recent-btn"
                                                onClick={() => insertQueryExample(item)}
                                            >
                                                <ClockIcon size={14} className="vc-fs-recent-icon" />
                                                <span>{item}</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="vc-fs-recent-del"
                                                title="Remove from history"
                                                aria-label="Remove from history"
                                                onClick={() => deleteRecentItem(item)}
                                            >
                                                <CloseIcon size={14} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="vc-fs-section">
                            <div className="vc-fs-section-title">Search Options</div>
                            <div className="vc-fs-examples-list">
                                {SYNTAX_EXAMPLES.map(ex => (
                                    <button
                                        key={ex.label}
                                        type="button"
                                        className="vc-fs-example-row"
                                        onClick={() => insertQueryExample(ex.query)}
                                    >
                                        <code className="vc-fs-example-code">{ex.label}</code>
                                        <span className="vc-fs-example-desc">{ex.desc}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="vc-fs-index-bar">
                            <div className="vc-fs-index-info">
                                <DatabaseIcon size={13} />
                                <span>
                                    Local cache: <strong>{indexStats.count.toLocaleString()}</strong> msgs ·{" "}
                                    <strong>{indexStats.channelCount}</strong> chats
                                </span>
                            </div>
                            {resolvedChannelId && (
                                isIndexingChannel ? (
                                    <div className="vc-fs-row-gap">
                                        <span className="vc-fs-muted">+{channelIndexProgress} indexed</span>
                                        <button
                                            type="button"
                                            className="vc-fs-mini-btn"
                                            onClick={cancelIndexCurrentChannel}
                                        >
                                            Stop
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        className="vc-fs-mini-btn"
                                        onClick={() => void startIndexCurrentChannel()}
                                        title="Pre-index recent 1,000 messages from this chat for instant search"
                                    >
                                        Index Chat
                                    </button>
                                )
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        {/* Entity Matches (Quick Switcher rows) */}
                        {visibleEntities.length > 0 && (
                            <div className="vc-fs-section">
                                <div className="vc-fs-section-title">Chats, People &amp; Servers</div>
                                {visibleEntities.map(entity => {
                                    const currentIdx = flatIdxCounter++;
                                    const isSelected = currentIdx === selectedIndex;
                                    return (
                                        <div
                                            key={`${entity.kind}-${entity.id}`}
                                            ref={isSelected ? activeRowRef : undefined}
                                            className={`vc-fs-entity-row ${isSelected ? "is-selected" : ""}`}
                                            onMouseEnter={() => setSelectedIndex(currentIdx)}
                                            onClick={() => activateItem({ kind: "entity", entity })}
                                        >
                                            {renderEntityIcon(entity)}
                                            <div className="vc-fs-entity-main">
                                                <span className="vc-fs-entity-title">{entity.title}</span>
                                                <span className="vc-fs-entity-sub">{entity.subtitle}</span>
                                            </div>
                                            {entity.unread && <span className="vc-fs-unread-dot" title="Unread" />}
                                            {(entity.kind === "channel" || entity.kind === "dm" || entity.kind === "group_dm" || entity.kind === "user") && (
                                                <button
                                                    type="button"
                                                    className="vc-fs-row-action"
                                                    title={entity.kind === "user" ? "Filter messages from user" : "Search inside this chat"}
                                                    onClick={ev => {
                                                        ev.stopPropagation();
                                                        applyFilterFromEntity(entity);
                                                    }}
                                                >
                                                    {entity.kind === "user" ? "from:" : "in:"}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Message Matches grouped by channel (Discord Search Results sidebar layout) */}
                        {visibleMessages.length > 0 && (
                            <div className="vc-fs-section vc-fs-msg-section">
                                <div className="vc-fs-results-count-bar">
                                    <span className="vc-fs-results-count">
                                        {displayHitCount.toLocaleString()} {displayHitCount === 1 ? "Result" : "Results"}
                                    </span>
                                    {remoteState.totalResults !== null && scope !== "everything" && (
                                        <span className="vc-fs-muted">
                                            {parsed.channelQueries.length > 0
                                                ? "matching filter"
                                                : scope === "current_channel"
                                                    ? "in this chat"
                                                    : scope === "all_dms"
                                                        ? "in DMs"
                                                        : "in server"}
                                        </span>
                                    )}
                                </div>

                                {messageGroups.map(group => (
                                    <div key={group.key} className="vc-fs-channel-group">
                                        {scope !== "current_channel" && (
                                            <div className="vc-fs-channel-header">
                                                <span className="vc-fs-channel-header-icon">
                                                    {group.isDm ? <AtIcon size={14} /> : <HashIcon size={14} />}
                                                </span>
                                                <span className="vc-fs-channel-header-name">{group.channelName}</span>
                                                {group.guildName && (
                                                    <span className="vc-fs-channel-header-guild">{group.guildName}</span>
                                                )}
                                                <span className="vc-fs-channel-divider" />
                                            </div>
                                        )}

                                        <div className="vc-fs-channel-cards">
                                            {group.messages.map(msg => {
                                                const currentIdx = flatIdxCounter++;
                                                const isSelected = currentIdx === selectedIndex;
                                                const hasContent = Boolean(msg.content);
                                                const displayBody = msg.content || msg.embedSummary || (
                                                    msg.attachments.length > 0
                                                        ? ""
                                                        : "[Embed / Attachment]"
                                                );
                                                const segments = displayBody ? extractHighlightSegments(displayBody, parsed, 240) : [];

                                                return (
                                                    <div
                                                        key={msg.id}
                                                        ref={isSelected ? activeRowRef : undefined}
                                                        className={`vc-fs-msg-card ${isSelected ? "is-selected" : ""}`}
                                                        onMouseEnter={() => setSelectedIndex(currentIdx)}
                                                        onClick={() => activateItem({ kind: "message", message: msg })}
                                                    >
                                                        <img
                                                            className="vc-fs-msg-avatar"
                                                            src={msg.authorAvatarUrl}
                                                            alt=""
                                                        />
                                                        <div className="vc-fs-msg-content">
                                                            <div className="vc-fs-msg-header">
                                                                <span className="vc-fs-msg-author">{msg.authorDisplay}</span>
                                                                <span
                                                                    className="vc-fs-msg-time"
                                                                    title={formatExactTime(msg.timestampMs)}
                                                                >
                                                                    {formatRelativeTime(msg.timestampMs)}
                                                                </span>
                                                                {msg.pinned && (
                                                                    <span className="vc-fs-pinned-tag" title="Pinned message">
                                                                        <PinIcon size={10} />
                                                                        <span>Pinned</span>
                                                                    </span>
                                                                )}
                                                                <SourceBadge source={msg.source} />
                                                            </div>

                                                            {segments.length > 0 && (
                                                                <div className="vc-fs-msg-snippet">
                                                                    {segments.map((seg, sIdx) =>
                                                                        seg.hit
                                                                            ? <mark key={sIdx} className="vc-fs-hl">{seg.text}</mark>
                                                                            : <span key={sIdx}>{seg.text}</span>
                                                                    )}
                                                                </div>
                                                            )}

                                                            {hasContent && msg.embedSummary && (
                                                                <div className="vc-fs-embed-preview">
                                                                    {msg.embedSummary}
                                                                </div>
                                                            )}

                                                            {msg.attachments.length > 0 && (
                                                                <div className="vc-fs-msg-attachments">
                                                                    {msg.attachments.slice(0, 2).map((att, aIdx) => (
                                                                        <span key={aIdx} className="vc-fs-attachment-card">
                                                                            <PaperclipIcon size={12} />
                                                                            <span className="vc-fs-attachment-name">{att.filename}</span>
                                                                        </span>
                                                                    ))}
                                                                    {msg.attachments.length > 2 && (
                                                                        <span className="vc-fs-attachment-more">
                                                                            +{msg.attachments.length - 2} more
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </div>

                                                        <div className="vc-fs-msg-actions" onClick={ev => ev.stopPropagation()}>
                                                            <button
                                                                type="button"
                                                                className="vc-fs-icon-btn"
                                                                title="Copy message link"
                                                                aria-label="Copy message link"
                                                                onClick={() => {
                                                                    void copyWithToast(
                                                                        getMessageLink(msg.channelId, msg.id, msg.guildId),
                                                                        "Copied message link!",
                                                                    );
                                                                }}
                                                            >
                                                                <CopyIcon size={13} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="vc-fs-jump-btn"
                                                                title="Jump to message"
                                                                onClick={() => activateItem({ kind: "message", message: msg })}
                                                            >
                                                                Jump
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Loading / Empty / Pagination States */}
                        {remoteState.loading && visibleMessages.length === 0 && (
                            <div className="vc-fs-loading-row">
                                <span className="vc-fs-spinner" />
                                <span>
                                    {scope === "everything" && remoteState.totalGuildsAvailable > 0 && remoteState.searchedGuildsCount > 0
                                        ? `Searching servers (${remoteState.searchedGuildsCount}/${remoteState.totalGuildsAvailable})...`
                                        : "Searching..."}
                                </span>
                                {scope === "everything" && remoteState.totalGuildsAvailable > 0 && (
                                    <button
                                        type="button"
                                        className="vc-fs-mini-btn"
                                        onClick={cancelRemoteSearch}
                                    >
                                        Stop
                                    </button>
                                )}
                            </div>
                        )}

                        {!remoteState.loading && flattenedItems.length === 0 && (
                            <div className="vc-fs-no-results">
                                <div className="vc-fs-no-results-title">No results found</div>
                                <div className="vc-fs-no-results-sub">
                                    We searched far and wide. Try different keywords, switch scope with <kbd>Tab</kbd>, or press <kbd>Enter</kbd>.
                                </div>
                            </div>
                        )}

                        {remoteState.hasMore && !remoteState.loading && (
                            <div className="vc-fs-loadmore-wrap">
                                <button
                                    type="button"
                                    className="vc-fs-loadmore-btn"
                                    onClick={loadMoreRemote}
                                >
                                    Load More Results
                                </button>
                            </div>
                        )}

                        {scope === "everything" &&
                            remoteState.loading &&
                            visibleMessages.length > 0 &&
                            remoteState.totalGuildsAvailable > 0 && (
                                <div className="vc-fs-loadmore-wrap">
                                    <span className="vc-fs-spinner vc-fs-spinner-sm" />
                                    <span className="vc-fs-muted">
                                        Searching servers ({remoteState.searchedGuildsCount}/{remoteState.totalGuildsAvailable})...
                                    </span>
                                    <button
                                        type="button"
                                        className="vc-fs-mini-btn"
                                        onClick={cancelRemoteSearch}
                                    >
                                        Stop
                                    </button>
                                </div>
                            )}

                        {scope === "everything" &&
                            remainingServers > 0 &&
                            !remoteState.loading && (
                                <div className="vc-fs-loadmore-wrap">
                                    <button
                                        type="button"
                                        className="vc-fs-loadmore-btn vc-fs-loadmore-btn-primary"
                                        onClick={() => void searchAllRemainingServers()}
                                    >
                                        Search All Remaining ({remainingServers} {remainingServers === 1 ? "server" : "servers"})
                                    </button>
                                    {remainingServers > 4 && (
                                        <button
                                            type="button"
                                            className="vc-fs-loadmore-btn"
                                            onClick={() => void searchMoreServers()}
                                        >
                                            Next 4
                                        </button>
                                    )}
                                </div>
                            )}
                    </>
                )}
            </div>

            {/* Footer */}
            <div className="vc-fs-footer">
                <div className="vc-fs-telemetry">
                    {hasCriteria ? (
                        <>
                            <span>{localElapsedMs.toFixed(1)}ms</span>
                            {remoteState.latencyMs !== null && (
                                <span>· {Math.round(remoteState.latencyMs)}ms API</span>
                            )}
                            {remoteState.loading && <span>· Syncing</span>}
                        </>
                    ) : (
                        <span>FastSearch</span>
                    )}
                </div>

                <div className="vc-fs-footer-right">
                    {showKeyboardHints && (
                        <span className="vc-fs-kbd-hints">
                            <kbd>↑</kbd><kbd>↓</kbd> Move
                            <kbd>Enter</kbd> Jump
                            <kbd>Tab</kbd> Scope
                            <kbd>Esc</kbd> Close
                        </span>
                    )}
                    {onSwitchToSpotlight && (
                        <button
                            type="button"
                            className="vc-fs-link-btn"
                            onClick={onSwitchToSpotlight}
                        >
                            Expand
                        </button>
                    )}
                    {onUseNativeSearch && (
                        <button
                            type="button"
                            className="vc-fs-link-btn"
                            onClick={onUseNativeSearch}
                        >
                            Native
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
