/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const DISCORD_EPOCH = 1420070400000n;

export function dateToSnowflake(dateMs: number): string {
    if (!Number.isFinite(dateMs)) return "0";
    const diff = BigInt(Math.floor(dateMs)) - DISCORD_EPOCH;
    if (diff <= 0n) return "0";
    return (diff << 22n).toString();
}

export function snowflakeToTimestamp(id: string): number {
    if (!/^\d+$/.test(id)) return 0;
    try {
        return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
    } catch {
        return 0;
    }
}

export interface DateBoundResult {
    minId?: string;
    maxId?: string;
    minTs?: number;
    maxTs?: number;
}

function parseStartAndEndOfDay(year: number, month: number, day: number): [number, number] | null {
    const start = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
    const end = new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    return [start, end];
}

function parseDateSpan(raw: string, nowMs = Date.now()): [number, number] | null {
    const text = raw.trim().toLowerCase();
    if (!text) return null;

    if (text === "today") {
        const d = new Date(nowMs);
        return parseStartAndEndOfDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }

    if (text === "yesterday") {
        const d = new Date(nowMs - 86_400_000);
        return parseStartAndEndOfDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }

    const relMatch = text.match(/^(\d+)(h|hr|hrs|d|w|m|mo|y)$/);
    if (relMatch) {
        const amount = Number(relMatch[1]);
        const unit = relMatch[2];
        if (!Number.isFinite(amount) || amount <= 0) return null;
        let offsetMs = 0;
        if (unit === "h" || unit === "hr" || unit === "hrs") offsetMs = amount * 3_600_000;
        else if (unit === "d") offsetMs = amount * 86_400_000;
        else if (unit === "w") offsetMs = amount * 7 * 86_400_000;
        else if (unit === "m" || unit === "mo") offsetMs = amount * 30 * 86_400_000;
        else if (unit === "y") offsetMs = amount * 365 * 86_400_000;

        const targetMs = nowMs - offsetMs;
        return [targetMs, nowMs];
    }

    const ymdMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (ymdMatch) {
        const year = Number(ymdMatch[1]);
        const month = Number(ymdMatch[2]);
        const day = Number(ymdMatch[3]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        return parseStartAndEndOfDay(year, month, day);
    }

    const ymMatch = text.match(/^(\d{4})-(\d{1,2})$/);
    if (ymMatch) {
        const year = Number(ymMatch[1]);
        const month = Number(ymMatch[2]);
        if (month < 1 || month > 12) return null;
        const start = new Date(year, month - 1, 1, 0, 0, 0, 0).getTime();
        const end = new Date(year, month, 0, 23, 59, 59, 999).getTime();
        return [start, end];
    }

    const yMatch = text.match(/^(\d{4})$/);
    if (yMatch) {
        const year = Number(yMatch[1]);
        const start = new Date(year, 0, 1, 0, 0, 0, 0).getTime();
        const end = new Date(year, 11, 31, 23, 59, 59, 999).getTime();
        return [start, end];
    }

    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) {
        const d = new Date(parsed);
        return parseStartAndEndOfDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }

    return null;
}

export function parseSmartDateInput(
    raw: string,
    bound: "before" | "after" | "during",
    nowMs = Date.now(),
): DateBoundResult | null {
    const span = parseDateSpan(raw, nowMs);
    if (!span) return null;
    const [startMs, endMs] = span;

    if (bound === "after") {
        return {
            minId: dateToSnowflake(startMs),
            minTs: startMs,
        };
    }

    if (bound === "before") {
        const cutoffMs = /^(?:\d+)(?:h|hr|hrs|d|w|m|mo|y)$/.test(raw.trim().toLowerCase()) ? startMs : endMs;
        return {
            maxId: dateToSnowflake(cutoffMs),
            maxTs: cutoffMs,
        };
    }

    return {
        minId: dateToSnowflake(startMs),
        maxId: dateToSnowflake(endMs),
        minTs: startMs,
        maxTs: endMs,
    };
}

export function formatRelativeTime(tsMs: number, nowMs = Date.now()): string {
    if (!tsMs || !Number.isFinite(tsMs)) return "";
    const diffSec = Math.floor((nowMs - tsMs) / 1000);
    if (diffSec < 45) return "just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;

    const d = new Date(tsMs);
    const now = new Date(nowMs);
    if (d.getFullYear() === now.getFullYear()) {
        return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function formatExactTime(tsMs: number): string {
    if (!tsMs || !Number.isFinite(tsMs)) return "";
    try {
        return new Date(tsMs).toLocaleString();
    } catch {
        return "";
    }
}
