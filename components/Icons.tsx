/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React } from "@webpack/common";

interface IconProps {
    size?: number;
    className?: string;
}

/**
 * Crisp filled/solid SVG icons aligned with Discord's native 24x24 iconography.
 */

export function SearchIcon({ size = 16, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M15.62 17.03a9 9 0 1 1 1.41-1.41l4.68 4.67a1 1 0 0 1-1.42 1.42l-4.67-4.68ZM17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z"
            />
        </svg>
    );
}

export function CloseIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M17.3 18.7a1 1 0 0 0 1.4-1.4L13.42 12l5.3-5.3a1 1 0 0 0-1.42-1.4L12 10.58l-5.3-5.3a1 1 0 0 0-1.4 1.42L10.58 12l-5.3 5.3a1 1 0 1 0 1.42 1.4L12 13.42l5.3 5.3Z" />
        </svg>
    );
}

export function ExpandIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M15 2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0V4.41l-4.3 4.3a1 1 0 1 1-1.4-1.42L19.58 3H16a1 1 0 0 1-1-1Z" />
            <path d="M9 22a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-6a1 1 0 1 1 2 0v3.59l4.3-4.3a1 1 0 0 1 1.4 1.42L4.42 21H8a1 1 0 0 1 1 1Z" />
        </svg>
    );
}

export function BoltIcon({ size = 12, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M13.3 2.13a1 1 0 0 0-1.73-.4L4.23 11.4A1 1 0 0 0 5 13h5.4l-.7 8.43a1 1 0 0 0 1.74.74l7.33-9.66A1 1 0 0 0 18 11h-5.4l.7-8.87Z" />
        </svg>
    );
}

export function CloudIcon({ size = 12, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M6.5 20a5.5 5.5 0 0 1-.82-10.94A7 7 0 0 1 19.3 10.1 4.5 4.5 0 0 1 18.5 19H6.5v1Z" />
        </svg>
    );
}

export function HashIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M10.99 3.16A1 1 0 1 0 9 2.84L8.15 8H4a1 1 0 0 0 0 2h3.82l-.67 4H3a1 1 0 1 0 0 2h3.82l-.8 4.84a1 1 0 0 0 1.97.32L8.85 16h4.97l-.8 4.84a1 1 0 0 0 1.97.32l.86-5.16H20a1 1 0 1 0 0-2h-3.82l.67-4H21a1 1 0 1 0 0-2h-3.82l.8-4.84a1 1 0 1 0-1.97-.32L15.15 8h-4.97l.8-4.84ZM14.15 14l.67-4H9.85l-.67 4h4.97Z"
            />
        </svg>
    );
}

export function ThreadIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M5.43 21a.99.99 0 0 1-.91-.61 1 1 0 0 1 .21-1.09l1.89-1.9A1 1 0 0 1 7.33 17H15a3 3 0 0 0 3-3V6a1 1 0 0 1 2 0v8a5 5 0 0 1-5 5H7.74l-1.6 1.6a1 1 0 0 1-.71.3Z" />
            <path d="M5 15a1 1 0 0 1-1-1V5a3 3 0 0 1 3-3h8a1 1 0 1 1 0 2H7a1 1 0 0 0-1 1v9a1 1 0 0 1-1 1Z" />
            <path d="M8.5 8h6a1 1 0 1 1 0 2h-6a1 1 0 0 1 0-2ZM8.5 11.5h4a1 1 0 1 1 0 2h-4a1 1 0 1 1 0-2Z" />
        </svg>
    );
}

export function AtIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2a10 10 0 1 0 5.5 18.35 1 1 0 0 0-1.1-1.67A8 8 0 1 1 20 12v1.5a1.5 1.5 0 0 1-3 0V8a1 1 0 0 0-1.92-.39A5 5 0 1 0 15.27 16a3.5 3.5 0 0 0 6.73-1V12A10 10 0 0 0 12 2Zm3 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
            />
        </svg>
    );
}

export function UsersIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M14.5 8a3 3 0 1 0-2.7-4.3c-.2.4.06.86.44 1.12a5 5 0 0 1 2.14 3.08c.01.06.06.1.12.1ZM16.62 13.17c-.22.29-.65.37-.92.14-.34-.3-.7-.57-1.09-.82-.52-.33-.7-1.05-.47-1.63.11-.27.2-.57.26-.87.11-.54.55-1 1.1-.92 1.6.2 3.04.92 4.15 1.98.3.27-.25.95-.65.95a3 3 0 0 0-2.38 1.17ZM15.19 15.61c.13.16.02.39-.19.39a3 3 0 0 0-1.52 5.59c.2.12.26.41.02.41h-8a.5.5 0 0 1-.5-.5v-2.17c0-.42-.08-.83-.22-1.22-.34-.96.05-2.06.92-2.58A8.95 8.95 0 0 1 10.5 14c1.82 0 3.5.54 4.69 1.61Z" />
            <path d="M10.5 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 14a1 1 0 0 1 1 1v2h2a1 1 0 1 1 0 2h-2v2a1 1 0 1 1-2 0v-2h-2a1 1 0 1 1 0-2h2v-2a1 1 0 0 1 1-1Z" />
        </svg>
    );
}

export function ServerIcon({ size = 14, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm3.54 6.46a1 1 0 0 1 1.07 1.38l-2.1 5.24a1 1 0 0 1-.56.56l-5.24 2.1a1 1 0 0 1-1.3-1.3l2.1-5.24a1 1 0 0 1 .56-.56l5.24-2.1a1 1 0 0 1 .23-.08ZM12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"
            />
        </svg>
    );
}

export function PinIcon({ size = 12, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M19.38 11.38a3 3 0 0 0 4.24 0l.03-.03a.5.5 0 0 0 0-.7L13.35.35a.5.5 0 0 0-.7 0l-.03.03a3 3 0 0 0 0 4.24L13 5l-2.92 2.92-3.65-.34a2 2 0 0 0-1.6.58l-.62.63a1 1 0 0 0 0 1.42l9.58 9.58a1 1 0 0 0 1.42 0l.63-.63a2 2 0 0 0 .58-1.6l-.34-3.64L19 11l.38.38ZM9.07 17.07a.5.5 0 0 1-.35.15H7v-1.72a.5.5 0 0 1 .15-.35l.35-.35-1.42-1.42L2 17.46a1 1 0 0 0 0 1.42l.12.12-.83.83a1 1 0 1 0 1.42 1.42l.83-.83.12.12a1 1 0 0 0 1.42 0l4.08-4.08-1.42-1.42-.35.35-.32 1.68Z" />
        </svg>
    );
}

export function PaperclipIcon({ size = 12, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M10.8 17.2a1 1 0 0 0 1.41 0l6.6-6.6a4 4 0 0 0-5.65-5.66l-7.8 7.8a6 6 0 1 0 8.48 8.48l5.9-5.9a1 1 0 0 0-1.41-1.41l-5.9 5.9a4 4 0 1 1-5.66-5.66l7.8-7.8a2 2 0 1 1 2.83 2.83l-6.6 6.6a1 1 0 0 0 0 1.42Z" />
        </svg>
    );
}

export function ClockIcon({ size = 13, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 5a1 1 0 1 0-2 0v5c0 .27.1.52.3.7l3 3a1 1 0 0 0 1.4-1.4L13 11.58V7Z"
            />
        </svg>
    );
}

export function CopyIcon({ size = 13, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M10.59 13.41c.41.39.41 1.03 0 1.42-.39.39-1.03.39-1.42 0a5 5 0 0 1 0-7.07l3.54-3.54a5 5 0 0 1 7.07 7.07l-1.49 1.49c.01-.82-.12-1.64-.4-2.42l.47-.48a3 3 0 0 0-4.24-4.24l-3.53 3.53a3 3 0 0 0 0 4.24Zm2.82-4.24c.39-.39 1.03-.39 1.42 0a5 5 0 0 1 0 7.07l-3.54 3.54a5 5 0 0 1-7.07-7.07l1.49-1.49c-.01.82.12 1.64.4 2.43l-.47.47a3 3 0 0 0 4.24 4.24l3.53-3.53a3 3 0 0 0 0-4.24.97.97 0 0 1 0-1.42Z" />
        </svg>
    );
}

export function JumpIcon({ size = 13, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M15 2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0V4.41l-4.3 4.3a1 1 0 1 1-1.4-1.42L19.58 3H16a1 1 0 0 1-1-1Z" />
            <path d="M5 2a3 3 0 0 0-3 3v14a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-6a1 1 0 1 0-2 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h6a1 1 0 1 0 0-2H5Z" />
        </svg>
    );
}

export function DatabaseIcon({ size = 13, className }: IconProps) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M12 2C7.03 2 3 3.79 3 6s4.03 4 9 4 9-1.79 9-4-4.03-4-9-4Z" />
            <path d="M3 8.8V12c0 2.21 4.03 4 9 4s9-1.79 9-4V8.8c-1.82 1.4-5.17 2.2-9 2.2s-7.18-.8-9-2.2Z" />
            <path d="M3 14.8V18c0 2.21 4.03 4 9 4s9-1.79 9-4v-3.2c-1.82 1.4-5.17 2.2-9 2.2s-7.18-.8-9-2.2Z" />
        </svg>
    );
}
