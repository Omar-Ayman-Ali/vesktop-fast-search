/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    React,
    ReactDOM,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "@webpack/common";
import type { ComponentType } from "react";

import {
    openSpotlight,
    registerHeaderBar,
    unregisterHeaderBar,
    useFastSearch,
} from "../engine/searchController";
import { getDefaultScopeSetting, settings } from "../settings";
import type { SearchScope } from "../types";
import { getChannelLabel } from "../utils/navigation";
import { CloseIcon, ExpandIcon, SearchIcon } from "./Icons";
import { handleSearchKeyDown, SearchResultsPanel } from "./SearchResultsPanel";

export interface HeaderSearchBarProps {
    guildId?: string;
    channelId?: string;
    className?: string;
    NativeSearch?: ComponentType<{ guildId?: string; channelId?: string; className?: string; }>;
}

interface DropdownRect {
    top: number;
    left: number;
    width: number;
    maxHeight: number;
}

const SCOPE_SHORT: Record<SearchScope, string> = {
    current_channel: "Chat",
    current_guild: "Server",
    all_dms: "DMs",
    everything: "All",
};

export function HeaderSearchBarComponent({
    guildId,
    channelId,
    className,
    NativeSearch,
}: HeaderSearchBarProps) {
    const { replaceHeaderSearchBar } = settings.use(["replaceHeaderSearchBar"]);
    const [useNativeFallback, setUseNativeFallback] = useState(false);
    const [isOpen, setIsOpen] = useState(false);
    const [dropdownRect, setDropdownRect] = useState<DropdownRect | null>(null);

    const barRef = useRef<HTMLDivElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const initialScope = getDefaultScopeSetting();
    const controller = useFastSearch({
        guildId,
        channelId,
        initialScope,
        isOpen,
        onClose: () => {
            setIsOpen(false);
            inputRef.current?.blur();
        },
    });

    const updateDropdownRect = useCallback(() => {
        const el = barRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const width = Math.min(640, Math.max(320, window.innerWidth - 24));
        const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
        const top = Math.min(rect.bottom + 6, window.innerHeight - 200);
        const maxHeight = Math.max(240, window.innerHeight - top - 16);
        setDropdownRect({ top, left, width, maxHeight });
    }, []);

    useLayoutEffect(() => {
        if (!isOpen) return;
        updateDropdownRect();
    }, [isOpen, updateDropdownRect]);

    useEffect(() => {
        if (!isOpen) return;
        const onResize = () => updateDropdownRect();
        window.addEventListener("resize", onResize);
        const observer = typeof ResizeObserver !== "undefined" && barRef.current
            ? new ResizeObserver(() => updateDropdownRect())
            : null;
        if (observer && barRef.current) {
            observer.observe(barRef.current);
        }
        return () => {
            window.removeEventListener("resize", onResize);
            observer?.disconnect();
        };
    }, [isOpen, updateDropdownRect]);

    // Close on outside click without stealing focus from clicks inside the portal
    useEffect(() => {
        if (!isOpen) return;
        const onMouseDown = (ev: MouseEvent) => {
            const target = ev.target as Node | null;
            if (!target) return;
            if (barRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            setIsOpen(false);
        };
        document.addEventListener("mousedown", onMouseDown, true);
        return () => document.removeEventListener("mousedown", onMouseDown, true);
    }, [isOpen]);

    // Register handle so Ctrl+F focuses this search bar cleanly
    useEffect(() => {
        if (!replaceHeaderSearchBar || useNativeFallback) return;
        const handle = {
            focus: (targetScope?: SearchScope) => {
                if (targetScope) controller.setScope(targetScope);
                setIsOpen(true);
                requestAnimationFrame(() => {
                    inputRef.current?.focus();
                    inputRef.current?.select();
                });
            },
            close: () => {
                setIsOpen(false);
            },
        };
        registerHeaderBar(handle);
        return () => unregisterHeaderBar(handle);
    }, [replaceHeaderSearchBar, useNativeFallback, controller.setScope]);

    if (!replaceHeaderSearchBar || useNativeFallback) {
        if (NativeSearch) {
            return (
                <>
                    <NativeSearch guildId={guildId} channelId={channelId} className={className} />
                    {useNativeFallback && (
                        <button
                            type="button"
                            className="vc-fs-mini-btn"
                            title="Switch back to FastSearch"
                            onClick={() => setUseNativeFallback(false)}
                        >
                            FastSearch
                        </button>
                    )}
                </>
            );
        }
        return null;
    }

    const channelLabel = channelId ? getChannelLabel(channelId) : null;
    let placeholder = "Search messages & chats...";
    if (controller.scope === "current_channel" && channelLabel) {
        placeholder = channelLabel.isDm ? `Search ${channelLabel.name}` : `Search #${channelLabel.name}`;
    } else if (controller.scope === "current_guild" && channelLabel?.guildName) {
        placeholder = `Search ${channelLabel.guildName}`;
    } else if (controller.scope === "all_dms") {
        placeholder = "Search all DMs";
    } else if (controller.scope === "everything") {
        placeholder = "Search everything...";
    }

    const handleExpandToSpotlight = () => {
        const currentQuery = controller.query;
        const currentScope = controller.scope;
        setIsOpen(false);
        openSpotlight({
            scope: currentScope,
            initialQuery: currentQuery,
            guildId,
            channelId,
        });
    };

    return (
        <div
            ref={barRef}
            className={`vc-fs-header-wrap ${isOpen ? "is-open" : ""} ${className ?? ""}`}
        >
            <div className="vc-fs-input-box" onClick={() => {
                setIsOpen(true);
                inputRef.current?.focus();
            }}>
                <span className="vc-fs-input-icon">
                    {controller.remoteState.loading ? <span className="vc-fs-spinner vc-fs-spinner-sm" /> : <SearchIcon size={14} />}
                </span>

                <button
                    type="button"
                    className="vc-fs-scope-pill"
                    title="Click or press Tab to switch search scope"
                    onClick={ev => {
                        ev.stopPropagation();
                        controller.cycleScope(false);
                        setIsOpen(true);
                        inputRef.current?.focus();
                    }}
                >
                    {SCOPE_SHORT[controller.scope]}
                </button>

                <input
                    ref={inputRef}
                    type="text"
                    className="vc-fs-input"
                    value={controller.query}
                    placeholder={placeholder}
                    aria-label="FastSearch"
                    spellCheck={false}
                    autoComplete="off"
                    onFocus={() => setIsOpen(true)}
                    onChange={ev => {
                        controller.setQuery(ev.target.value);
                        controller.setCursorPos(ev.target.selectionStart ?? ev.target.value.length);
                        if (!isOpen) setIsOpen(true);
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
                            () => {
                                setIsOpen(false);
                                inputRef.current?.blur();
                            },
                            inputRef.current,
                        );
                    }}
                />

                {controller.query && (
                    <button
                        type="button"
                        className="vc-fs-clear-btn"
                        title="Clear search"
                        aria-label="Clear search"
                        onClick={ev => {
                            ev.stopPropagation();
                            controller.setQuery("");
                            controller.setCursorPos(0);
                            inputRef.current?.focus();
                        }}
                    >
                        <CloseIcon size={12} />
                    </button>
                )}

                <button
                    type="button"
                    className="vc-fs-expand-btn"
                    title="Open FastSearch Spotlight (Ctrl+Shift+F)"
                    aria-label="Open FastSearch Spotlight"
                    onClick={ev => {
                        ev.stopPropagation();
                        handleExpandToSpotlight();
                    }}
                >
                    <ExpandIcon size={12} />
                </button>
            </div>

            {isOpen && dropdownRect && typeof document !== "undefined" && ReactDOM?.createPortal?.(
                <div
                    ref={panelRef}
                    className="vc-fs-portal-dropdown"
                    style={{
                        top: `${dropdownRect.top}px`,
                        left: `${dropdownRect.left}px`,
                        width: `${dropdownRect.width}px`,
                        maxHeight: `${dropdownRect.maxHeight}px`,
                    }}
                >
                    <SearchResultsPanel
                        controller={controller}
                        guildId={guildId}
                        channelId={channelId}
                        mode="dropdown"
                        onRefocusInput={() => inputRef.current?.focus()}
                        onSwitchToSpotlight={handleExpandToSpotlight}
                        onUseNativeSearch={NativeSearch ? () => {
                            setIsOpen(false);
                            setUseNativeFallback(true);
                        } : undefined}
                    />
                </div>,
                document.body,
            )}
        </div>
    );
}
