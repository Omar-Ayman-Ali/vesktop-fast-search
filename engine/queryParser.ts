/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type {
    ActiveTokenInfo,
    HasFilterType,
    ParsedQuery,
    ResultCategory,
} from "../types";
import { parseSmartDateInput } from "../utils/snowflake";

export function normalizeGuildId(guildId?: string | null): string | undefined {
    if (!guildId) return undefined;
    const str = String(guildId).trim();
    if (!str || str === "@me" || str === "null" || str === "undefined") return undefined;
    return str;
}

export const HAS_MASK = {
    link: 1 << 0,
    embed: 1 << 1,
    file: 1 << 2,
    video: 1 << 3,
    image: 1 << 4,
    sound: 1 << 5,
    sticker: 1 << 6,
    poll: 1 << 7,
    forward: 1 << 8,
} as const;

const VALID_HAS_TYPES = new Set<string>(Object.keys(HAS_MASK));

const MATH_RANGES: Array<[number, number, number]> = [
    [0x1d400, 0x1d419, 65],
    [0x1d41a, 0x1d433, 97],
    [0x1d7ce, 0x1d7d7, 48],
    [0x1d434, 0x1d44d, 65],
    [0x1d44e, 0x1d467, 97],
    [0x1d468, 0x1d481, 65],
    [0x1d482, 0x1d49b, 97],
    [0x1d49c, 0x1d4b5, 65],
    [0x1d4b6, 0x1d4cf, 97],
    [0x1d4d0, 0x1d4e9, 65],
    [0x1d4ea, 0x1d503, 97],
    [0x1d504, 0x1d51d, 65],
    [0x1d51e, 0x1d537, 97],
    [0x1d538, 0x1d551, 65],
    [0x1d552, 0x1d56b, 97],
    [0x1d7d8, 0x1d7e1, 48],
    [0x1d56c, 0x1d585, 65],
    [0x1d586, 0x1d59f, 97],
    [0x1d5a0, 0x1d5b9, 65],
    [0x1d5ba, 0x1d5d3, 97],
    [0x1d7e2, 0x1d7eb, 48],
    [0x1d5d4, 0x1d5ed, 65],
    [0x1d5ee, 0x1d607, 97],
    [0x1d7ec, 0x1d7f5, 48],
    [0x1d608, 0x1d621, 65],
    [0x1d622, 0x1d63b, 97],
    [0x1d63c, 0x1d655, 65],
    [0x1d656, 0x1d66f, 97],
    [0x1d670, 0x1d689, 65],
    [0x1d68a, 0x1d6a3, 97],
    [0x1d7f6, 0x1d7ff, 48],
];

const SPECIAL_MATH_MAP: Record<number, string> = {
    0x2102: "c", 0x210a: "g", 0x210b: "h", 0x210c: "h", 0x210d: "h", 0x210e: "h",
    0x2110: "i", 0x2111: "i", 0x2112: "l", 0x2115: "n", 0x2119: "p", 0x211a: "q",
    0x211b: "r", 0x211c: "r", 0x211d: "r", 0x2124: "z", 0x2128: "z", 0x212c: "b",
    0x212d: "c", 0x212f: "e", 0x2130: "e", 0x2131: "f", 0x2133: "m", 0x2134: "o",
};

const COMBINING_MARKS_REGEX = /[\u0300-\u036f]/g;
const WORD_SPLIT_REGEX = /[\p{L}\p{N}_]+/gu;
const CJK_CHAR_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g;

export function normalizeText(input: string): string {
    if (!input) return "";

    let hasSpecial = false;
    for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        if (code >= 0x2100) {
            hasSpecial = true;
            break;
        }
    }

    let folded = input;
    if (hasSpecial) {
        let out = "";
        for (const ch of input) {
            const cp = ch.codePointAt(0)!;
            if (SPECIAL_MATH_MAP[cp]) {
                out += SPECIAL_MATH_MAP[cp];
                continue;
            }
            if (cp >= 0xff01 && cp <= 0xff5e) {
                out += String.fromCharCode(cp - 0xfee0);
                continue;
            }
            if (cp >= 0x24b6 && cp <= 0x24cf) {
                out += String.fromCharCode(65 + (cp - 0x24b6));
                continue;
            }
            if (cp >= 0x24d0 && cp <= 0x24e9) {
                out += String.fromCharCode(97 + (cp - 0x24d0));
                continue;
            }
            let mapped = false;
            if (cp >= 0x1d400 && cp <= 0x1d7ff) {
                for (const [start, end, base] of MATH_RANGES) {
                    if (cp >= start && cp <= end) {
                        out += String.fromCharCode(base + (cp - start));
                        mapped = true;
                        break;
                    }
                }
            }
            if (!mapped) out += ch;
        }
        folded = out;
    }

    return folded
        .normalize("NFKD")
        .replace(COMBINING_MARKS_REGEX, "")
        .toLowerCase();
}

export function tokenize(normText: string): string[] {
    if (!normText) return [];
    const tokens: string[] = [];

    const words = normText.match(WORD_SPLIT_REGEX);
    if (words) {
        for (const word of words) {
            if (word.length >= 2) {
                tokens.push(word);
            }
        }
    }

    const cjkChars = normText.match(CJK_CHAR_REGEX);
    if (cjkChars) {
        for (let i = 0; i < cjkChars.length; i++) {
            tokens.push(cjkChars[i]);
            if (i + 1 < cjkChars.length) {
                tokens.push(cjkChars[i] + cjkChars[i + 1]);
            }
        }
    }

    return tokens;
}

interface RawLexToken {
    kind: "word" | "phrase" | "regex" | "or" | "filter";
    negated: boolean;
    value: string;
    filterKey?: string;
    flags?: string;
}

function lexQuery(raw: string): RawLexToken[] {
    const tokens: RawLexToken[] = [];
    const len = raw.length;
    let i = 0;

    while (i < len) {
        while (i < len && /\s/.test(raw[i])) i++;
        if (i >= len) break;

        let negated = false;
        if (raw[i] === "-" && i + 1 < len && !/\s/.test(raw[i + 1])) {
            negated = true;
            i++;
        }

        // Quoted phrase: "..."
        if (raw[i] === "\"") {
            i++;
            let phrase = "";
            while (i < len && raw[i] !== "\"") {
                if (raw[i] === "\\" && i + 1 < len) {
                    phrase += raw[i + 1];
                    i += 2;
                } else {
                    phrase += raw[i];
                    i++;
                }
            }
            if (i < len && raw[i] === "\"") i++;
            if (phrase.trim()) {
                tokens.push({ kind: "phrase", negated, value: phrase.trim() });
            }
            continue;
        }

        // Regex literal: /pattern/flags (when not negated and at token boundary)
        if (!negated && raw[i] === "/") {
            let j = i + 1;
            let pattern = "";
            let closed = false;
            while (j < len) {
                if (raw[j] === "\\" && j + 1 < len) {
                    pattern += raw[j] + raw[j + 1];
                    j += 2;
                } else if (raw[j] === "/") {
                    closed = true;
                    j++;
                    break;
                } else {
                    pattern += raw[j];
                    j++;
                }
            }
            if (closed && pattern.length > 0) {
                let flags = "";
                while (j < len && /[a-z]/i.test(raw[j])) {
                    flags += raw[j];
                    j++;
                }
                i = j;
                tokens.push({ kind: "regex", negated: false, value: pattern, flags });
                continue;
            }
        }

        // Read unquoted word or key:value filter
        let word = "";
        while (i < len && !/\s/.test(raw[i])) {
            if (raw[i] === "\"") {
                i++;
                while (i < len && raw[i] !== "\"") {
                    if (raw[i] === "\\" && i + 1 < len) {
                        word += raw[i + 1];
                        i += 2;
                    } else {
                        word += raw[i];
                        i++;
                    }
                }
                if (i < len && raw[i] === "\"") i++;
                break;
            }
            word += raw[i];
            i++;
        }

        if (!word) continue;

        if (!negated && (word === "OR" || word === "|")) {
            tokens.push({ kind: "or", negated: false, value: "OR" });
            continue;
        }

        const colonIdx = word.indexOf(":");
        if (!negated && colonIdx > 0 && colonIdx < word.length - 1) {
            const key = word.slice(0, colonIdx).toLowerCase();
            const val = word.slice(colonIdx + 1);
            if (KNOWN_FILTER_KEYS.has(key)) {
                tokens.push({ kind: "filter", negated: false, filterKey: key, value: val });
                continue;
            }
        }

        tokens.push({ kind: "word", negated, value: word });
    }

    return tokens;
}

const KNOWN_FILTER_KEYS = new Set([
    "from",
    "in",
    "mentions",
    "mention",
    "has",
    "before",
    "after",
    "during",
    "on",
    "pinned",
    "filename",
    "file",
    "ext",
    "type",
]);

function extractLongestLiteralFromRegex(pattern: string): string {
    if (!pattern || pattern.includes("|")) return "";
    const parts = pattern.match(/[a-zA-Z0-9_-]{3,}/g);
    if (!parts || parts.length === 0) return "";
    parts.sort((a, b) => b.length - a.length);
    return parts[0];
}

function normalizeEntityCategory(val: string): ResultCategory | null {
    const low = val.trim().toLowerCase();
    if (low === "all") return "all";
    if (low === "msg" || low === "msgs" || low === "message" || low === "messages") return "messages";
    if (low === "ch" || low === "chan" || low === "channel" || low === "channels" || low === "chat" || low === "chats" || low === "dm" || low === "dms") return "channels";
    if (low === "user" || low === "users" || low === "person" || low === "people" || low === "friend" || low === "friends") return "people";
    if (low === "server" || low === "servers" || low === "guild" || low === "guilds") return "servers";
    return null;
}

function parseBooleanValue(val: string): boolean | null {
    const low = val.trim().toLowerCase();
    if (low === "true" || low === "yes" || low === "1") return true;
    if (low === "false" || low === "no" || low === "0") return false;
    return null;
}

function quoteIfNeededForApi(phrase: string): string {
    const clean = phrase.replaceAll("\"", "\\\"");
    return `"${clean}"`;
}

export function parseSearchQuery(raw: string): ParsedQuery {
    const lexed = lexQuery(raw);

    const positiveTerms: string[] = [];
    const quotedPhrases: string[] = [];
    const orGroups: string[][] = [];
    const negativeTerms: string[] = [];
    const negativePhrases: string[] = [];
    const authorQueries: string[] = [];
    const channelQueries: string[] = [];
    const mentionQueries: string[] = [];
    const hasTypes: HasFilterType[] = [];
    const attachmentFilenames: string[] = [];
    const attachmentExtensions: string[] = [];

    let pinned: boolean | null = null;
    let minId: string | null = null;
    let maxId: string | null = null;
    let minTs: number | null = null;
    let maxTs: number | null = null;
    let regex: RegExp | null = null;
    let regexError: string | null = null;
    let entityType: ResultCategory | null = null;

    const positiveStream: Array<{ text: string; isPhrase: boolean; joinedWithPrevOr: boolean; }> = [];
    let pendingOr = false;

    for (const tok of lexed) {
        if (tok.kind === "or") {
            if (positiveStream.length > 0) {
                pendingOr = true;
            }
            continue;
        }

        if (tok.kind === "regex") {
            pendingOr = false;
            const rawFlags = (tok.flags ?? "").replace(/[^gimsu]/g, "");
            const flags = rawFlags.includes("i") ? rawFlags.replaceAll("g", "") : `${rawFlags.replaceAll("g", "")}i`;
            try {
                regex = new RegExp(tok.value, flags);
                regexError = null;
            } catch (err: any) {
                regex = null;
                regexError = err?.message || "Invalid regular expression";
            }
            continue;
        }

        if (tok.kind === "filter") {
            pendingOr = false;
            const key = tok.filterKey!;
            const val = tok.value.trim();
            if (!val) continue;

            if (key === "from") {
                authorQueries.push(val);
            } else if (key === "in") {
                channelQueries.push(val.replace(/^#/, ""));
            } else if (key === "mentions" || key === "mention") {
                mentionQueries.push(val);
            } else if (key === "has") {
                const low = val.toLowerCase();
                if (VALID_HAS_TYPES.has(low)) {
                    const hasType = low as HasFilterType;
                    if (!hasTypes.includes(hasType)) hasTypes.push(hasType);
                }
            } else if (key === "pinned") {
                pinned = parseBooleanValue(val);
            } else if (key === "before" || key === "after" || key === "during" || key === "on") {
                const bound = key === "on" ? "during" : key;
                const res = parseSmartDateInput(val, bound);
                if (res) {
                    if (res.minId) minId = res.minId;
                    if (res.maxId) maxId = res.maxId;
                    if (res.minTs != null) minTs = res.minTs;
                    if (res.maxTs != null) maxTs = res.maxTs;
                }
            } else if (key === "filename" || key === "file") {
                attachmentFilenames.push(normalizeText(val));
            } else if (key === "ext") {
                attachmentExtensions.push(val.toLowerCase().replace(/^\./, ""));
            } else if (key === "type") {
                entityType = normalizeEntityCategory(val);
            }
            continue;
        }

        if (tok.negated) {
            pendingOr = false;
            const normVal = normalizeText(tok.value);
            if (!normVal) continue;
            if (tok.kind === "phrase") negativePhrases.push(normVal);
            else negativeTerms.push(normVal);
            continue;
        }

        const normVal = normalizeText(tok.value);
        if (!normVal) {
            pendingOr = false;
            continue;
        }

        positiveStream.push({
            text: normVal,
            isPhrase: tok.kind === "phrase",
            joinedWithPrevOr: pendingOr,
        });
        pendingOr = false;
    }

    // Separate OR groups from mandatory AND terms/phrases
    const apiParts: string[] = [];
    let idx = 0;
    while (idx < positiveStream.length) {
        const cur = positiveStream[idx];
        const next = positiveStream[idx + 1];
        if (next?.joinedWithPrevOr) {
            const group: string[] = [cur.text];
            idx++;
            while (idx < positiveStream.length && positiveStream[idx].joinedWithPrevOr) {
                group.push(positiveStream[idx].text);
                idx++;
            }
            orGroups.push(group);
        } else {
            if (cur.isPhrase) {
                quotedPhrases.push(cur.text);
                apiParts.push(quoteIfNeededForApi(cur.text));
            } else {
                positiveTerms.push(cur.text);
                apiParts.push(cur.text);
            }
            idx++;
        }
    }

    if (apiParts.length === 0 && regex) {
        const hint = extractLongestLiteralFromRegex(regex.source);
        if (hint) apiParts.push(hint);
    }

    return {
        raw,
        apiContent: apiParts.join(" ").trim(),
        positiveTerms,
        quotedPhrases,
        orGroups,
        negativeTerms,
        negativePhrases,
        regex,
        regexError,
        authorQueries,
        channelQueries,
        mentionQueries,
        hasTypes,
        pinned,
        minId,
        maxId,
        minTs,
        maxTs,
        attachmentFilenames,
        attachmentExtensions,
        entityType,
    };
}

export interface MatchMeta {
    authorId: string;
    channelId: string;
    ts: number;
    hasMask: number;
    pinned: boolean;
    attachmentNames: string[];
    mentionIds?: string[];
    rawText?: string;
    resolvedAuthorIds?: Set<string>;
    resolvedChannelIds?: Set<string>;
    resolvedMentionIds?: Set<string>;
}

export function hasAnyQueryCriteria(parsed: ParsedQuery): boolean {
    return (
        parsed.positiveTerms.length > 0 ||
        parsed.quotedPhrases.length > 0 ||
        parsed.orGroups.length > 0 ||
        parsed.negativeTerms.length > 0 ||
        parsed.negativePhrases.length > 0 ||
        parsed.regex !== null ||
        parsed.authorQueries.length > 0 ||
        parsed.channelQueries.length > 0 ||
        parsed.mentionQueries.length > 0 ||
        parsed.hasTypes.length > 0 ||
        parsed.pinned !== null ||
        parsed.minTs !== null ||
        parsed.maxTs !== null ||
        parsed.attachmentFilenames.length > 0 ||
        parsed.attachmentExtensions.length > 0
    );
}

function containsWholeWord(haystack: string, term: string): boolean {
    let idx = haystack.indexOf(term);
    while (idx !== -1) {
        const before = idx === 0 ? " " : haystack[idx - 1];
        const afterIdx = idx + term.length;
        const after = afterIdx >= haystack.length ? " " : haystack[afterIdx];
        if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) {
            return true;
        }
        idx = haystack.indexOf(term, idx + 1);
    }
    return false;
}

export function matchesParsedQuery(
    textNorm: string,
    extraNorm: string,
    parsed: ParsedQuery,
    meta: MatchMeta,
): { matched: boolean; score: number; } {
    if (parsed.authorQueries.length > 0) {
        if (!meta.resolvedAuthorIds || !meta.resolvedAuthorIds.has(meta.authorId)) {
            return { matched: false, score: 0 };
        }
    }

    if (parsed.channelQueries.length > 0) {
        if (!meta.resolvedChannelIds || !meta.resolvedChannelIds.has(meta.channelId)) {
            return { matched: false, score: 0 };
        }
    }

    if (parsed.mentionQueries.length > 0) {
        if (!meta.resolvedMentionIds || meta.resolvedMentionIds.size === 0) {
            return { matched: false, score: 0 };
        }
        const mentions = meta.mentionIds ?? [];
        const hasAnyMention = mentions.some(id => meta.resolvedMentionIds!.has(id));
        if (!hasAnyMention) return { matched: false, score: 0 };
    }

    if (parsed.pinned !== null && meta.pinned !== parsed.pinned) {
        return { matched: false, score: 0 };
    }

    if (parsed.minTs !== null && meta.ts > 0 && meta.ts < parsed.minTs) {
        return { matched: false, score: 0 };
    }

    if (parsed.maxTs !== null && meta.ts > 0 && meta.ts > parsed.maxTs) {
        return { matched: false, score: 0 };
    }

    for (const hasType of parsed.hasTypes) {
        const bit = HAS_MASK[hasType];
        if (bit && (meta.hasMask & bit) === 0) {
            return { matched: false, score: 0 };
        }
    }

    if (parsed.attachmentFilenames.length > 0) {
        const namesNorm = meta.attachmentNames.map(n => normalizeText(n));
        for (const reqName of parsed.attachmentFilenames) {
            if (!namesNorm.some(n => n.includes(reqName))) {
                return { matched: false, score: 0 };
            }
        }
    }

    if (parsed.attachmentExtensions.length > 0) {
        const lowerNames = meta.attachmentNames.map(n => n.toLowerCase());
        for (const ext of parsed.attachmentExtensions) {
            const suffix = `.${ext}`;
            if (!lowerNames.some(n => n.endsWith(suffix))) {
                return { matched: false, score: 0 };
            }
        }
    }

    const combined = extraNorm ? `${textNorm}\n${extraNorm}` : textNorm;

    for (const negPhrase of parsed.negativePhrases) {
        if (combined.includes(negPhrase)) return { matched: false, score: 0 };
    }

    for (const negTerm of parsed.negativeTerms) {
        if (combined.includes(negTerm)) return { matched: false, score: 0 };
    }

    let score = 10;

    for (const phrase of parsed.quotedPhrases) {
        if (!combined.includes(phrase)) return { matched: false, score: 0 };
        score += textNorm.includes(phrase) ? 45 : 22;
    }

    for (const term of parsed.positiveTerms) {
        if (!combined.includes(term)) return { matched: false, score: 0 };
        if (containsWholeWord(textNorm, term)) score += 30;
        else if (textNorm.includes(term)) score += 20;
        else score += 10;
    }

    for (const group of parsed.orGroups) {
        let groupMatched = false;
        for (const candidate of group) {
            if (combined.includes(candidate)) {
                groupMatched = true;
                score += textNorm.includes(candidate) ? 24 : 12;
                break;
            }
        }
        if (!groupMatched) return { matched: false, score: 0 };
    }

    if (parsed.regex) {
        parsed.regex.lastIndex = 0;
        const target = meta.rawText ?? combined;
        if (!parsed.regex.test(target) && (target === combined || !parsed.regex.test(combined))) {
            return { matched: false, score: 0 };
        }
        score += 35;
    }

    return { matched: true, score };
}

export interface HighlightSegment {
    text: string;
    hit: boolean;
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
    if (ranges.length <= 1) return ranges;
    const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
        const [start, end] = sorted[i];
        const last = merged[merged.length - 1];
        if (start <= last[1]) {
            if (end > last[1]) last[1] = end;
        } else {
            merged.push([start, end]);
        }
    }
    return merged;
}

export function extractHighlightSegments(
    text: string,
    parsed: ParsedQuery,
    maxLength = 220,
): HighlightSegment[] {
    if (!text) return [];

    const ranges: Array<[number, number]> = [];
    const terms = [
        ...parsed.quotedPhrases,
        ...parsed.positiveTerms,
        ...parsed.orGroups.flat(),
    ].filter(t => t.length >= 1);

    const lower = text.toLowerCase();
    for (const term of terms) {
        const normTerm = term.toLowerCase();
        // Fast lowercase path when lengths align; fallback to regex on text
        let pos = lower.indexOf(normTerm);
        let hits = 0;
        while (pos !== -1 && hits < 16) {
            ranges.push([pos, pos + normTerm.length]);
            pos = lower.indexOf(normTerm, pos + Math.max(1, normTerm.length));
            hits++;
        }
        if (hits === 0 && normTerm.length >= 2) {
            try {
                const re = new RegExp(escapeRegExp(term), "gi");
                let match: RegExpExecArray | null;
                while ((match = re.exec(text)) !== null && hits < 16) {
                    if (match[0].length === 0) break;
                    ranges.push([match.index, match.index + match[0].length]);
                    hits++;
                }
            } catch {
                // Ignore regex build failure
            }
        }
    }

    if (parsed.regex) {
        try {
            const flags = parsed.regex.flags.includes("g") ? parsed.regex.flags : `${parsed.regex.flags}g`;
            const re = new RegExp(parsed.regex.source, flags);
            let match: RegExpExecArray | null;
            let hits = 0;
            while ((match = re.exec(text)) !== null && hits < 16) {
                if (match[0].length === 0) {
                    re.lastIndex = match.index + 1;
                    continue;
                }
                ranges.push([match.index, match.index + match[0].length]);
                hits++;
            }
        } catch {
            // Ignore regex failure during highlighting
        }
    }

    const merged = mergeRanges(ranges);

    let winStart = 0;
    let winEnd = Math.min(text.length, maxLength);

    if (text.length > maxLength && merged.length > 0) {
        const firstStart = merged[0][0];
        const lead = Math.floor(maxLength * 0.3);
        winStart = Math.max(0, firstStart - lead);
        winEnd = Math.min(text.length, winStart + maxLength);
        if (winEnd === text.length) {
            winStart = Math.max(0, text.length - maxLength);
        }
        if (winStart > 0) {
            const nextSpace = text.indexOf(" ", winStart);
            if (nextSpace !== -1 && nextSpace - winStart < 14 && nextSpace < firstStart) {
                winStart = nextSpace + 1;
            }
        }
        if (winEnd < text.length) {
            const lastSpace = text.lastIndexOf(" ", winEnd);
            if (lastSpace > winStart + Math.floor(maxLength * 0.65)) {
                winEnd = lastSpace;
            }
        }
    }

    const segments: HighlightSegment[] = [];
    if (winStart > 0) {
        segments.push({ text: "…", hit: false });
    }

    let cursor = winStart;
    for (const [rawStart, rawEnd] of merged) {
        if (rawEnd <= winStart) continue;
        if (rawStart >= winEnd) break;

        const s = Math.max(rawStart, winStart);
        const e = Math.min(rawEnd, winEnd);
        if (s > cursor) {
            segments.push({ text: text.slice(cursor, s), hit: false });
        }
        if (e > s) {
            segments.push({ text: text.slice(s, e), hit: true });
        }
        cursor = e;
    }

    if (cursor < winEnd) {
        segments.push({ text: text.slice(cursor, winEnd), hit: false });
    }

    if (winEnd < text.length) {
        segments.push({ text: "…", hit: false });
    }

    return segments;
}

export function getActiveTokenAtCursor(raw: string, cursorPos: number): ActiveTokenInfo | null {
    const clampedPos = Math.max(0, Math.min(cursorPos, raw.length));
    const before = raw.slice(0, clampedPos);

    // Find start of current whitespace-delimited token (respecting unclosed quote)
    let start = before.length;
    let inQuotes = false;
    for (let i = 0; i < before.length; i++) {
        if (before[i] === "\"" && (i === 0 || before[i - 1] !== "\\")) {
            inQuotes = !inQuotes;
        }
    }

    while (start > 0) {
        const ch = before[start - 1];
        if (!inQuotes && /\s/.test(ch)) break;
        if (inQuotes && ch === "\"" && start - 1 > 0 && !/\s/.test(before[start - 2])) {
            start--;
            continue;
        }
        start--;
    }

    let end = clampedPos;
    while (end < raw.length && !/\s/.test(raw[end])) {
        end++;
    }

    const tokenText = raw.slice(start, clampedPos);
    const colonIdx = tokenText.indexOf(":");
    if (colonIdx > 0) {
        const key = tokenText.slice(0, colonIdx).toLowerCase();
        if (KNOWN_FILTER_KEYS.has(key)) {
            const valPart = tokenText.slice(colonIdx + 1).replace(/^"/, "");
            return {
                kind: "filter",
                filterKey: key,
                prefixText: valPart,
                start,
                end,
            };
        }
    }

    if (tokenText.length >= 1 && !tokenText.startsWith("\"") && !tokenText.startsWith("/")) {
        const lowerTok = tokenText.toLowerCase();
        for (const key of KNOWN_FILTER_KEYS) {
            if (`${key}:`.startsWith(lowerTok) && lowerTok !== `${key}:`) {
                return {
                    kind: "prefix",
                    prefixText: lowerTok,
                    start,
                    end,
                };
            }
        }
    }

    return null;
}
