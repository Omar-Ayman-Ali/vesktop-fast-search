/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { LazyComponent } from "@utils/lazyReact";
import {
    createRoot,
    React,
    useEffect,
    useRef,
    useState,
} from "@webpack/common";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";

import {
    closeSpotlight,
    type SpotlightState,
    subscribeSpotlight,
    useFastSearch,
} from "../engine/searchController";
import type { SearchScope } from "../types";
import { getChannelLabel } from "../utils/navigation";
import { CloseIcon, SearchIcon } from "./Icons";
import { handleSearchKeyDown, SearchResultsPanel } from "./SearchResultsPanel";

let overlayRoot: Root | null = null;
let overlayContainer: HTMLDivElement | null = null;

const OverlayErrorBoundary = LazyComponent(() => {
    return class FastSearchOverlayErrorBoundary extends React.PureComponent<
        { children: ReactNode; },
        { hasError: boolean; }
    > {
        state = { hasError: false };

        static getDerivedStateFromError() {
            return { hasError: true };
        }

        componentDidCatch() {
            // Suppress unhandled overlay crashes so Discord UI stays responsive
        }

        render() {
            if (this.state.hasError) return null;
            return this.props.children;
        }
    };
});

function getSpotlightScopeToken(scope: SearchScope, channelLabel: ReturnType<typeof getChannelLabel> | null): {
    key: string;
    value: string;
    title: string;
} {
    if (scope === "current_channel" && channelLabel) {
        const target = channelLabel.isDm ? `@${channelLabel.name}` : `#${channelLabel.name}`;
        return {
            key: "in:",
            value: target,
            title: `Searching only ${target}. Click or press Tab to change scope.`,
        };
    }
    if (scope === "current_channel") {
        return { key: "in:", value: "this chat", title: "Searching only this chat. Click or press Tab to change scope." };
    }
    if (scope === "current_guild") {
        return {
            key: "in:",
            value: channelLabel?.guildName || "server",
            title: `Searching ${channelLabel?.guildName || "this server"}. Click or press Tab to change scope.`,
        };
    }
    if (scope === "all_dms") {
        return { key: "in:", value: "DMs", title: "Searching all DMs. Click or press Tab to change scope." };
    }
    return { key: "", value: "All Chats", title: "Searching all chats and servers. Click or press Tab to change scope." };
}

function GlobalSearchSpotlightContent() {
    const [spotlight, setSpotlight] = useState<SpotlightState>({
        open: false,
        scope: "everything",
        initialQuery: "",
    });
    const inputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        return subscribeSpotlight(next => {
            setSpotlight(next);
        });
    }, []);

    const controller = useFastSearch({
        guildId: spotlight.guildId,
        channelId: spotlight.channelId,
        allowSelectedFallback: false,
        initialScope: spotlight.scope,
        isOpen: spotlight.open,
        onClose: closeSpotlight,
    });
    const effectiveGuildId = controller.effectiveGuildId;
    const effectiveChannelId = controller.effectiveChannelId;
    const prevOpenRef = useRef(false);

    useEffect(() => {
        const justOpened = spotlight.open && !prevOpenRef.current;
        prevOpenRef.current = spotlight.open;
        if (!spotlight.open) return;
        controller.setScope(spotlight.scope);
        if (justOpened || spotlight.initialQuery) {
            const nextQuery = spotlight.initialQuery ?? "";
            controller.setQuery(nextQuery);
            controller.setCursorPos(nextQuery.length);
        }
        requestAnimationFrame(() => {
            inputRef.current?.focus();
            if (spotlight.initialQuery) {
                const len = spotlight.initialQuery.length;
                inputRef.current?.setSelectionRange(len, len);
            } else {
                inputRef.current?.select();
            }
        });
    }, [spotlight.open, spotlight.scope, spotlight.initialQuery, spotlight.guildId, spotlight.channelId]);

    // Global Escape handler while Spotlight is visible
    useEffect(() => {
        if (!spotlight.open) return;
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                closeSpotlight();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [spotlight.open]);

    if (!spotlight.open) return null;

    const channelLabel = effectiveChannelId ? getChannelLabel(effectiveChannelId) : null;
    const scopeToken = getSpotlightScopeToken(controller.scope, channelLabel);

    return (
        <div
            className="vc-fs-spotlight-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="FastSearch"
            onMouseDown={ev => {
                if (ev.target === ev.currentTarget) closeSpotlight();
            }}
        >
            <div className="vc-fs-spotlight-modal">
                <div className="vc-fs-spotlight-header">
                    <div className="vc-fs-spotlight-inputbar">
                        <span className="vc-fs-spotlight-icon" aria-hidden="true">
                            {controller.remoteState.loading
                                ? <span className="vc-fs-spinner" />
                                : <SearchIcon size={18} />}
                        </span>

                        <button
                            type="button"
                            className={`vc-fs-scope-token vc-fs-scope-token-lg ${controller.scope === "current_channel" ? "is-scoped" : ""}`}
                            title={scopeToken.title}
                            aria-label={scopeToken.title}
                            onClick={() => {
                                controller.cycleScope(false);
                                inputRef.current?.focus();
                            }}
                        >
                            {scopeToken.key && <span className="vc-fs-token-key">{scopeToken.key}</span>}
                            <span className="vc-fs-token-val">{scopeToken.value}</span>
                        </button>

                        <input
                            ref={inputRef}
                            type="text"
                            className="vc-fs-spotlight-input"
                            dir="auto"
                            aria-label="Search messages, chats or people"
                            value={controller.query}
                            placeholder={
                                controller.scope === "current_channel" && channelLabel
                                    ? `Search ${channelLabel.isDm ? `@${channelLabel.name}` : `#${channelLabel.name}`}...`
                                    : "Search messages, chats or people..."
                            }
                            spellCheck={false}
                            autoComplete="off"
                            onChange={ev => {
                                controller.setQuery(ev.target.value);
                                controller.setCursorPos(ev.target.selectionStart ?? ev.target.value.length);
                            }}
                            onClick={ev => {
                                controller.setCursorPos(ev.currentTarget.selectionStart ?? controller.query.length);
                            }}
                            onKeyUp={ev => {
                                controller.setCursorPos(ev.currentTarget.selectionStart ?? controller.query.length);
                            }}
                            onKeyDown={ev => {
                                handleSearchKeyDown(
                                    ev,
                                    controller,
                                    closeSpotlight,
                                    inputRef.current,
                                );
                            }}
                        />

                        {controller.query && (
                            <button
                                type="button"
                                className="vc-fs-clear-btn vc-fs-clear-lg"
                                title="Clear search"
                                aria-label="Clear search"
                                onClick={() => {
                                    controller.setQuery("");
                                    controller.setCursorPos(0);
                                    inputRef.current?.focus();
                                }}
                            >
                                <CloseIcon size={16} />
                            </button>
                        )}
                    </div>

                    <button
                        type="button"
                        className="vc-fs-esc-btn"
                        onClick={closeSpotlight}
                        title="Close (Esc)"
                        aria-label="Close FastSearch"
                    >
                        <CloseIcon size={18} />
                        <span className="vc-fs-esc-label">ESC</span>
                    </button>
                </div>

                <SearchResultsPanel
                    controller={controller}
                    guildId={effectiveGuildId}
                    channelId={effectiveChannelId}
                    mode="spotlight"
                    onRefocusInput={() => inputRef.current?.focus()}
                />
            </div>
        </div>
    );
}

export function mountGlobalSearchOverlay(): void {
    if (typeof document === "undefined") return;

    if (!overlayContainer || !overlayContainer.isConnected) {
        const existing = document.getElementById("vc-fast-search-overlay-root");
        if (existing instanceof HTMLDivElement) {
            overlayContainer = existing;
        } else {
            overlayContainer = document.createElement("div");
            overlayContainer.id = "vc-fast-search-overlay-root";
            document.body.appendChild(overlayContainer);
        }
    }

    if (!overlayRoot) {
        overlayRoot = createRoot(overlayContainer);
    }

    overlayRoot.render(
        <OverlayErrorBoundary>
            <GlobalSearchSpotlightContent />
        </OverlayErrorBoundary>,
    );
}

export function unmountGlobalSearchOverlay(): void {
    try {
        overlayRoot?.unmount();
    } catch {
        // Ignore unmount error during teardown
    }
    overlayRoot = null;
    overlayContainer?.remove();
    overlayContainer = null;
}
