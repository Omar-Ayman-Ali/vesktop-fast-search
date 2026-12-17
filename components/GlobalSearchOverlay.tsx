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
        initialScope: spotlight.scope,
        isOpen: spotlight.open,
        onClose: closeSpotlight,
    });

    useEffect(() => {
        if (!spotlight.open) return;
        controller.setScope(spotlight.scope);
        if (spotlight.initialQuery) {
            controller.setQuery(spotlight.initialQuery);
            controller.setCursorPos(spotlight.initialQuery.length);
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
    }, [spotlight.open, spotlight.scope, spotlight.initialQuery]);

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

    return (
        <div
            className="vc-fs-spotlight-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="FastSearch Spotlight"
            onMouseDown={ev => {
                if (ev.target === ev.currentTarget) closeSpotlight();
            }}
        >
            <div className="vc-fs-spotlight-modal">
                <div className="vc-fs-spotlight-inputbar">
                    <span className="vc-fs-spotlight-icon">
                        {controller.remoteState.loading
                            ? <span className="vc-fs-spinner" />
                            : <SearchIcon size={18} />}
                    </span>

                    <input
                        ref={inputRef}
                        type="text"
                        className="vc-fs-spotlight-input"
                        value={controller.query}
                        placeholder="Search messages, chats, people, servers — supports &quot;exact&quot;, -exclude, /regex/, from:, in:, has:, after:7d"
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
                            <CloseIcon size={15} />
                        </button>
                    )}

                    <button
                        type="button"
                        className="vc-fs-esc-btn"
                        onClick={closeSpotlight}
                        title="Close (Esc)"
                    >
                        Esc
                    </button>
                </div>

                <SearchResultsPanel
                    controller={controller}
                    guildId={spotlight.guildId}
                    channelId={spotlight.channelId}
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
