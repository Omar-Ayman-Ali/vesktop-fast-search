# FastSearch

**Discord search that answers as you type, across your chats, DMs and servers.**

A [Vencord](https://github.com/Vendicated/Vencord) / [Vesktop](https://github.com/Vencord/Vesktop) userplugin that replaces the channel search bar and the *Find or start a conversation* button.

```text
from:alice has:image after:7d
"release notes" -draft in:#general
deploy OR release ext:pdf
```

> [!NOTE]
> FastSearch saves message text on your device to make search fast. See [Your data](#your-data) to limit it, turn it off or clear it. It also sends search requests from your account as you type. Client mods are against Discord's Terms of Service, so use it at your own risk.

[Install](#install) · [Features](#features) · [Search syntax](#search-syntax) · [Settings](#settings)

## Features

- **Instant local results:** messages you've already seen show up first, while Discord's own search fills in the rest.
- **One box for everything:** find messages, channels, DMs, people and servers together.
- **Search wider:** switch between this chat, the server, all DMs or everything.
- **Precise filters:** combine phrases, exclusions, dates, file types and regex, with autocomplete.
- **Index a chat:** click **Index Chat** to make its latest 1,000 messages searchable locally.
- **Easy way back:** click **Native** in the header search panel to use Discord's own search.

## Install

Userplugins need a Vencord build from source. You need Git, Node.js 22 or newer, and [pnpm](https://pnpm.io/installation).

1. Get Vencord and this plugin:

   ```bash
   git clone https://github.com/Vendicated/Vencord.git
   cd Vencord
   git clone https://github.com/Omar-Ayman-Ali/vesktop-fast-search.git src/userplugins/fastSearch
   ```

2. Build Vencord:

   ```bash
   pnpm install
   pnpm build
   ```

3. Load your build:
   - **Vesktop:** go to **Settings → Vesktop Settings → Developer Options → Vencord Location** and select the `Vencord/dist` folder.
   - **Discord desktop:** run `pnpm inject` and pick your Discord installation.

4. Restart the app and enable **FastSearch** in **Settings → Vencord → Plugins**.

To update, run `git pull` in `src/userplugins/fastSearch` and rebuild.

## Keyboard shortcuts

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

## Search syntax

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

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `replaceHeaderSearchBar` | On | Replaces the channel search bar |
| `replaceDmSidebarSearch` | On | Opens FastSearch from the DM sidebar button |
| `interceptCtrlF` | On | Uses `Ctrl+F` and `Ctrl+Shift+F` |
| `interceptCtrlK` | Off | Replaces Discord's `Ctrl+K` Quick Switcher |
| `defaultScope` | This Chat | Where a search starts from a channel |
| `enableLocalIndex` | On | Saves messages locally for instant results |
| `maxIndexedMessages` | 50000 | How many messages to keep (5,000 to 250,000) |
| `autoSearchApi` | On | Also searches through Discord when you stop typing |
| `debounceMs` | 150 | Wait before searching through Discord, in milliseconds |
| `includeNsfw` | On | Includes age-restricted channels |
| `showKeyboardHints` | On | Shows shortcut hints in the footer |

## Your data

- FastSearch stores the text of messages your client receives, loads or finds in a local database, up to 50,000 by default. The database is not encrypted by the plugin.
- When your client sees a message get deleted, FastSearch removes it from the database too.
- To stop saving messages, turn off `enableLocalIndex`. This doesn't erase what's already saved.
- To erase it, open the plugin's settings and click **Clear Local Index**. **Clear Recent Searches** is next to it.

## Related plugins

- [DMArchive](https://github.com/Omar-Ayman-Ali/vesktop-dm-archive): find and browse closed DMs
- [MessageManager](https://github.com/Omar-Ayman-Ali/vencord-message-manager): bulk-delete, edit and export messages

## Feedback

Found a bug or missing something? [Open an issue](https://github.com/Omar-Ayman-Ali/vesktop-fast-search/issues).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE). Not affiliated with Discord or Vencord.
