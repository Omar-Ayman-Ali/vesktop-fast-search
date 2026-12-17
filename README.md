# FastSearch (Vesktop / Vencord Userplugin)

A fast, keyword-optimized search bar and Spotlight palette for **Vesktop** / **Vencord** that replaces Discord's default channel header search bar and upgrades the DM sidebar *"Find or start a conversation"* button.

## Features

- **3-Tier Hybrid Search Engine**
  1. **0ms Local Persistent Inverted Index (`IndexedDB` + Memory)**: Seeds from `MessageCache`, passively indexes incoming, edited, loaded, and searched messages via Flux, supports prefix token matching (`disc` → `discord`) and Unicode/diacritic folding, and lets you index up to 1,000 recent messages in the active chat with one click.
  2. **Instant Fuzzy Chat, Person & Server Lookup**: Ranks accessible channels, threads, DMs, Group DMs, users/friends, and servers alongside message matches, plus live inline autocomplete for filter operators.
  3. **Cached, Cancellable Discord API Search**: Debounced queries with `AbortController`, 120s `TTLMap` result caching, HTTP `202` indexing backoff, HTTP `429` pacing, single-request cross-DM search (`POST /users/@me/messages/search/tabs` with active-DM fallback), and one-click **Search Everything** streaming across all remaining servers (with a **Stop** button).
- **Rich Results & Controls**: Centered keyword `<mark>` highlights, quick-filter chips, scope tabs (`This Chat`, `Server`, `All DMs`, `Everything`), sort modes (`Newest`, `Relevant`, `Oldest`), recent search history, jump/copy actions, and a **Native Search** fallback toggle in the footer.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+F` | Focus FastSearch header bar in default scope (or Spotlight on Home/Friends) |
| `Ctrl+Shift+F` | Open FastSearch Spotlight across `Everything` |
| `Ctrl+K` | Optional Spotlight shortcut (enable **Intercept Ctrl K** in plugin settings) |
| `Tab` / `Shift+Tab` | Cycle search scope (or accept inline autocomplete when suggestions are visible) |
| `↑` / `↓` | Navigate results or autocomplete suggestions |
| `Enter` | Jump to selected message / open chat or DM |
| `Esc` | Close FastSearch dropdown or Spotlight |

You can also run `/fastsearch [query] [scope]` in any chat.

## Search Query Syntax

| Operator | Example | Description |
| --- | --- | --- |
| `"..."` | `"exact phrase"` | Match exact phrase |
| `-` | `deploy -spam` | Exclude keyword or `-"phrase"` |
| `OR` / `\|` | `deploy OR release` | Match either keyword |
| `/.../` | `/err(or)?\s+\d+/i` | Client-side regex filter |
| `from:` | `from:me`, `from:alice` | Filter by author |
| `in:` | `in:#general`, `in:bob` | Filter by channel or DM |
| `mentions:` | `mentions:bob` | Filter by mentioned user |
| `has:` | `has:image`, `has:file`, `has:link` | Also supports `video`, `embed`, `sound`, `sticker`, `poll`, `forward` |
| `after:` / `before:` / `during:` | `after:7d`, `before:2026-01-01`, `during:2025-06` | Supports `today`, `yesterday`, `24h`, `7d`, `2w`, `3m`, `1y`, `YYYY-MM-DD` |
| `pinned:` | `pinned:true` | Filter pinned messages |
| `filename:` / `ext:` | `ext:png`, `filename:report` | Match attachment names or extensions |
| `type:` | `type:channels`, `type:people` | Focus `messages`, `channels`, `people`, or `servers` |

## Installation

1. Clone this repository into your local Vencord checkout under `src/userplugins/fastSearch`:
   ```bash
   git clone https://github.com/Omar-Ayman-Ali/vesktop-fast-search.git src/userplugins/fastSearch
   ```
2. Build Vencord:
   ```bash
   pnpm build --dev
   ```
3. Point Vesktop to your local build (`~/.config/vesktop/state.json` → `"vencordDir": "/path/to/Vencord/dist"`), enable **FastSearch** in **Settings → Plugins**, and restart Vesktop.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
