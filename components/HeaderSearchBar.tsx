/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    React,
    ReactDOM,
    SelectedChannelStore,
    SelectedGuildStore,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useStateFromStores,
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

function getScopeToken(scope: SearchScope, channelLabel: ReturnType<typeof getChannelLabel> | null): {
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
        return {
            key: "in:",
            value: "chat",
            title: "Searching only this chat. Click or press Tab to change scope.",
        };
    }
    if (scope === "current_guild") {
        const name = channelLabel?.guildName || "server";
        return {
            key: "in:",
            value: name,
            title: `Searching ${name}. Click or press Tab to change scope.`,
        };
    }
    if (scope === "all_dms") {
        return {
            key: "in:",
            value: "DMs",
            title: "Searching all direct messages. Click or press Tab to change scope.",
        };
    }
    return {
        key: "",
        value: "All",
        title: "Searching all chats and servers. Click or press Tab to change scope.",
    };
}

export function HeaderSearchBarComponent({
    guildId,
    channelId,
    className,
    NativeSearch,
}: HeaderSearchBarProps) {
    const { replaceHeaderSearchBar } = settings.use(["replaceHeaderSearchBar", "defaultScope"]);
    // Subscribe so scope/placeholder update immediately if Discord swaps channels without changing props
    useStateFromStores(
        [SelectedChannelStore, SelectedGuildStore],
        () => `${SelectedChannelStore?.getChannelId?.() ?? ""}:${SelectedGuildStore?.getGuildId?.() ?? ""}`,
    );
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
        allowSelectedFallback: true,
        initialScope,
        isOpen,
        onClose: () => {
            setIsOpen(false);
            inputRef.current?.blur();
        },
    });
    const effectiveGuildId = controller.effectiveGuildId;
    const effectiveChannelId = controller.effectiveChannelId;

    const updateDropdownRect = useCallback(() => {
        const el = barRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const width = Math.min(480, Math.max(320, window.innerWidth - 24));
        const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
        const top = Math.min(rect.bottom + 8, window.innerHeight - 200);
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

    const channelLabel = effectiveChannelId ? getChannelLabel(effectiveChannelId) : null;
    const scopeToken = getScopeToken(controller.scope, channelLabel);
    const placeholder = controller.scope === "everything" ? "Search all chats" : "Search";

    const handleExpandToSpotlight = () => {
        const currentQuery = controller.query;
        const currentScope = controller.scope;
        setIsOpen(false);
        openSpotlight({
            scope: currentScope,
            initialQuery: currentQuery,
            guildId: effectiveGuildId,
            channelId: effectiveChannelId,
        });
    };

    return (
        <div
            ref={barRef}
            className={`vc-fs-header-wrap ${isOpen ? "is-open" : ""} ${controller.query ? "has-query" : ""} ${className ?? ""}`}
        >
            <div
                className="vc-fs-input-box"
                onClick={() => {
                    setIsOpen(true);
                    inputRef.current?.focus();
                }}
            >
                <button
                    type="button"
                    className={`vc-fs-scope-token ${controller.scope === "current_channel" ? "is-scoped" : ""}`}
                    title={scopeToken.title}
                    aria-label={scopeToken.title}
                    onClick={ev => {
                        ev.stopPropagation();
                        controller.cycleScope(false);
                        setIsOpen(true);
                        inputRef.current?.focus();
                    }}
                >
                    {scopeToken.key && <span className="vc-fs-token-key">{scopeToken.key}</span>}
                    <span className="vc-fs-token-val">{scopeToken.value}</span>
                </button>

                <input
                    ref={inputRef}
                    type="text"
                    className="vc-fs-input"
                    dir="auto"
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

                <div className="vc-fs-input-actions">
                    <button
                        type="button"
                        className="vc-fs-expand-btn"
                        title="Open FastSearch overlay (Ctrl+Shift+F)"
                        aria-label="Open FastSearch overlay"
                        onClick={ev => {
                            ev.stopPropagation();
                            handleExpandToSpotlight();
                        }}
                    >
                        <ExpandIcon size={12} />
                    </button>

                    {controller.remoteState.loading ? (
                        <span className="vc-fs-input-icon" aria-label="Searching">
                            <span className="vc-fs-spinner vc-fs-spinner-sm" />
                        </span>
                    ) : controller.query ? (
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
                            <CloseIcon size={14} />
                        </button>
                    ) : (
                        <span className="vc-fs-input-icon" aria-hidden="true">
                            <SearchIcon size={15} />
                        </span>
                    )}
                </div>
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
                        guildId={effectiveGuildId}
                        channelId={effectiveChannelId}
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
