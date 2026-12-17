/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { copyWithToast } from "@utils/discord";
import { React, useEffect, useRef } from "@webpack/common";

import { getLocalIndexStats } from "../engine/localIndex";
import { extractHighlightSegments } from "../engine/queryParser";
import { getAvailableScopes, useFastSearch } from "../engine/searchController";
import { settings } from "../settings";
import type {
    AutocompleteSuggestion,
    EntityResult,
    MessageResult,
    ResultCategory,
    SearchScope,
    SortMode,
} from "../types";
import { getMessageLink } from "../utils/navigation";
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
    JumpIcon,
    PaperclipIcon,
    PinIcon,
    ServerIcon,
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
    everything: "Everything",
};

const QUICK_CHIPS: Array<{ label: string; token: string; }> = [
    { label: "From me", token: "from:me" },
    { label: "Images", token: "has:image" },
    { label: "Files", token: "has:file" },
    { label: "Links", token: "has:link" },
    { label: "Pinned", token: "pinned:true" },
    { label: "Last 7d", token: "after:7d" },
];

const SYNTAX_EXAMPLES: Array<{ label: string; query: string; desc: string; }> = [
    { label: "\"exact phrase\"", query: "\"exact phrase\"", desc: "Match exact phrase" },
    { label: "-exclude", query: "hello -spam", desc: "Exclude keyword" },
    { label: "/regex/i", query: "/err(or)?\\s+\\d+/i", desc: "Regular expression" },
    { label: "foo OR bar", query: "deploy OR release", desc: "Either keyword" },
    { label: "from:me has:file", query: "from:me has:file", desc: "Your uploaded files" },
    { label: "after:7d", query: "after:7d", desc: "Messages from last 7 days" },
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
        return <img className="vc-fs-avatar-sm" src={entity.iconUrl} alt="" />;
    }
    if (entity.kind === "guild") {
        return (
            <span className="vc-fs-entity-icon">
                <ServerIcon size={14} />
            </span>
        );
    }
    if (entity.kind === "user" || entity.kind === "dm") {
        return (
            <span className="vc-fs-entity-icon">
                <AtIcon size={14} />
            </span>
        );
    }
    return (
        <span className="vc-fs-entity-icon">
            <HashIcon size={14} />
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
    } = controller;

    useEffect(() => {
        activeRowRef.current?.scrollIntoView({ block: "nearest" });
    }, [selectedIndex]);

    const remainingServers = Math.max(0, remoteState.totalGuildsAvailable - remoteState.searchedGuildsCount);
    const availableScopes = getAvailableScopes(guildId, channelId);
    const totalEntitiesCount =
        entityResults.channels.length +
        entityResults.people.length +
        entityResults.servers.length;

    const indexStats = getLocalIndexStats();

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
            const next = query.trim() ? `${token} ` : `${token} `;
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

    let flatIdxCounter = 0;

    return (
        <div className={`vc-fs-panel ${mode === "spotlight" ? "vc-fs-panel-spotlight" : "vc-fs-panel-dropdown"}`}>
            {/* Scope & Sort Row */}
            <div className="vc-fs-controls">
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
                            {SCOPE_LABELS[s]}
                        </button>
                    ))}
                </div>

                <div className="vc-fs-right-controls">
                    <select
                        className="vc-fs-sort-select"
                        aria-label="Sort results"
                        value={sort}
                        onChange={ev => {
                            setSort(ev.target.value as SortMode);
                            onRefocusInput();
                        }}
                    >
                        <option value="newest">Newest</option>
                        <option value="relevant">Relevant</option>
                        <option value="oldest">Oldest</option>
                    </select>
                </div>
            </div>

            {/* Quick filter chips */}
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
                            {chip.label}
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
                    /regex/
                </button>
            </div>

            {/* Inline Autocomplete Bar */}
            {autocompleteSuggestions.length > 0 && (
                <div className="vc-fs-autocomplete" role="listbox" aria-label="Search suggestions">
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

            {/* Category Tabs when search has entities or messages */}
            {hasCriteria && (totalEntitiesCount > 0 || mergedMessages.length > 0) && (
                <div className="vc-fs-cats">
                    {categories.map(cat => (
                        <button
                            key={cat.id}
                            type="button"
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
            )}

            {/* Regex Warning */}
            {parsed.regexError && (
                <div className="vc-fs-banner vc-fs-banner-warn">
                    Invalid regex: {parsed.regexError}
                </div>
            )}

            {/* Indexing / API Status Banners */}
            {remoteState.indexing && (
                <div className="vc-fs-banner vc-fs-banner-info">
                    {remoteState.indexingMessage || "Discord is indexing older messages — retrying automatically..."}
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

            {/* Scrollable Body */}
            <div className="vc-fs-body">
                {!hasCriteria ? (
                    <div className="vc-fs-empty-state">
                        {recentSearches.length > 0 && (
                            <div className="vc-fs-section">
                                <div className="vc-fs-section-title">Recent Searches</div>
                                <div className="vc-fs-recent-list">
                                    {recentSearches.map(item => (
                                        <div key={item} className="vc-fs-recent-row">
                                            <button
                                                type="button"
                                                className="vc-fs-recent-btn"
                                                onClick={() => insertQueryExample(item)}
                                            >
                                                <ClockIcon size={13} />
                                                <span>{item}</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="vc-fs-recent-del"
                                                title="Remove recent search"
                                                aria-label="Remove recent search"
                                                onClick={() => deleteRecentItem(item)}
                                            >
                                                <CloseIcon size={12} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="vc-fs-section">
                            <div className="vc-fs-section-title">Power Search Syntax</div>
                            <div className="vc-fs-examples-grid">
                                {SYNTAX_EXAMPLES.map(ex => (
                                    <button
                                        key={ex.label}
                                        type="button"
                                        className="vc-fs-example-card"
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
                                    Local index: <strong>{indexStats.count.toLocaleString()}</strong> msgs across{" "}
                                    <strong>{indexStats.channelCount}</strong> chats
                                </span>
                            </div>
                            {channelId && (
                                isIndexingChannel ? (
                                    <div className="vc-fs-row-gap">
                                        <span className="vc-fs-muted">+{channelIndexProgress} indexed...</span>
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
                                        title="Pre-index recent 1,000 messages from this chat for instant offline search"
                                    >
                                        Index This Chat
                                    </button>
                                )
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        {/* Entity Matches */}
                        {visibleEntities.length > 0 && (
                            <div className="vc-fs-section">
                                <div className="vc-fs-section-title">Chats, People & Servers</div>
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
                                                    {entity.kind === "user" ? "From" : "In"}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Message Matches */}
                        {visibleMessages.length > 0 && (
                            <div className="vc-fs-section">
                                <div className="vc-fs-section-title">
                                    Messages
                                    {remoteState.totalResults !== null && scope !== "everything" && (
                                        <span className="vc-fs-muted"> · {remoteState.totalResults.toLocaleString()} server total</span>
                                    )}
                                </div>

                                {visibleMessages.map(msg => {
                                    const currentIdx = flatIdxCounter++;
                                    const isSelected = currentIdx === selectedIndex;
                                    const displayBody = msg.content || msg.embedSummary || (
                                        msg.attachments.length > 0
                                            ? msg.attachments.map(a => a.filename).join(", ")
                                            : "[Embed / Attachment]"
                                    );
                                    const segments = extractHighlightSegments(displayBody, parsed, 220);

                                    return (
                                        <div
                                            key={msg.id}
                                            ref={isSelected ? activeRowRef : undefined}
                                            className={`vc-fs-msg-row ${isSelected ? "is-selected" : ""}`}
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
                                                    <span className="vc-fs-msg-ctx">
                                                        {msg.isDm ? `@${msg.channelName}` : `#${msg.channelName}`}
                                                        {msg.guildName ? ` · ${msg.guildName}` : ""}
                                                    </span>
                                                    <span
                                                        className="vc-fs-msg-time"
                                                        title={formatExactTime(msg.timestampMs)}
                                                    >
                                                        {formatRelativeTime(msg.timestampMs)}
                                                    </span>
                                                    <SourceBadge source={msg.source} />
                                                </div>

                                                <div className="vc-fs-msg-snippet">
                                                    {segments.map((seg, sIdx) =>
                                                        seg.hit
                                                            ? <mark key={sIdx} className="vc-fs-hl">{seg.text}</mark>
                                                            : <span key={sIdx}>{seg.text}</span>
                                                    )}
                                                </div>

                                                {(msg.attachments.length > 0 || msg.pinned) && (
                                                    <div className="vc-fs-msg-meta">
                                                        {msg.pinned && (
                                                            <span className="vc-fs-meta-pill">
                                                                <PinIcon size={10} />
                                                                <span>Pinned</span>
                                                            </span>
                                                        )}
                                                        {msg.attachments.slice(0, 2).map((att, aIdx) => (
                                                            <span key={aIdx} className="vc-fs-meta-pill">
                                                                <PaperclipIcon size={10} />
                                                                <span>{att.filename}</span>
                                                            </span>
                                                        ))}
                                                        {msg.attachments.length > 2 && (
                                                            <span className="vc-fs-meta-pill">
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
                                                    title="Jump to message"
                                                    aria-label="Jump to message"
                                                    onClick={() => activateItem({ kind: "message", message: msg })}
                                                >
                                                    <JumpIcon size={13} />
                                                </button>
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
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Loading / Empty / Pagination Footer inside body */}
                        {remoteState.loading && visibleMessages.length === 0 && (
                            <div className="vc-fs-loading-row">
                                <span className="vc-fs-spinner" />
                                <span>
                                    {scope === "everything" && remoteState.totalGuildsAvailable > 0 && remoteState.searchedGuildsCount > 0
                                        ? `Searching servers (${remoteState.searchedGuildsCount}/${remoteState.totalGuildsAvailable})...`
                                        : "Searching Discord history..."}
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
                                <div className="vc-fs-no-results-title">No matches found</div>
                                <div className="vc-fs-no-results-sub">
                                    Try broader keywords, switch scope with <kbd>Tab</kbd>, or search with <kbd>Enter</kbd>.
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
                                    Load more results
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
                                        Search Everything ({remainingServers} more {remainingServers === 1 ? "server" : "servers"})
                                    </button>
                                    {remainingServers > 4 && (
                                        <button
                                            type="button"
                                            className="vc-fs-loadmore-btn"
                                            onClick={() => void searchMoreServers()}
                                        >
                                            Next 4 servers
                                        </button>
                                    )}
                                </div>
                            )}
                    </>
                )}
            </div>

            {/* Footer Telemetry & Shortcuts */}
            <div className="vc-fs-footer">
                <div className="vc-fs-telemetry">
                    {hasCriteria ? (
                        <>
                            <span>Local {localElapsedMs.toFixed(1)}ms</span>
                            {remoteState.latencyMs !== null && (
                                <span>· API {Math.round(remoteState.latencyMs)}ms</span>
                            )}
                            {remoteState.loading && <span>· Syncing...</span>}
                        </>
                    ) : (
                        <span>FastSearch ready</span>
                    )}
                </div>

                <div className="vc-fs-footer-right">
                    {showKeyboardHints && (
                        <span className="vc-fs-kbd-hints">
                            <kbd>↑↓</kbd> Navigate · <kbd>Enter</kbd> Open · <kbd>Tab</kbd> Scope · <kbd>Esc</kbd> Close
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
                            Native Search
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
