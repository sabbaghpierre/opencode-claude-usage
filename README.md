# opencode-claude-usage — Claude subscription usage in the OpenCode sidebar

An OpenCode v2 plugin that shows how much of your Claude Pro / Max subscription you have used. It covers the 5-hour session limit and the weekly limit, each with a live reset countdown, right in the TUI sidebar. You see the numbers before you hit a limit, not after.

![opencode-claude-usage: Claude usage panel in the OpenCode sidebar, showing the 5-hour and weekly limits with reset countdowns](docs/screenshot.png)

> **Requires OpenCode v2.** This plugin uses the v2 plugin API (`@opencode/plugin`), is tested against v2.4, and does not work with OpenCode v1.

## What it does

- Adds a collapsible **Claude Usage** panel to the sidebar: one row per usage window, showing a bar, the percentage and the time until it resets.
- Rows turn yellow at 75% and red at 90%. If Anthropic's response includes its own thresholds, those are used instead.
- Reuses your existing Claude Code login. You never paste a token or API key.
- Is gentle on the API:
  - every OpenCode instance on the machine shares one cache file, so several open windows still make one request per refresh interval;
  - a `429` backs off exponentially (5 → 10 → 20 → 40 → 60 min, longer if `Retry-After` asks for more), and nothing fetches during the wait, not even a manual refresh.
- If a refresh fails, the last good numbers stay on screen with the error shown under them.

## Install

```sh
opencode plugin add github:sabbaghpierre/opencode-claude-usage
opencode service restart
```

Once published to npm, the short form is `opencode plugin add @sabbaghpierre/opencode-claude-usage`.

> The unscoped npm name `opencode-claude-usage` belongs to a different plugin.

### Requirements

- **macOS.** The login is read from the macOS Keychain item `Claude Code-credentials`.
- **Claude Code signed in with a Claude subscription** (`claude`, then `/login`). Claude Code keeps the token refreshed. If the plugin says the token expired, send one message in Claude Code.

## Usage

| Input                                      | Effect                                        |
| ------------------------------------------ | --------------------------------------------- |
| `/claude-usage` (alias `/clu`)             | Refresh now and show a toast with all windows |
| Palette: *Collapse or expand Claude usage* | Toggle the panel (or click its header)        |

The panel header shows how old the data is (for example `3m`) once it is more than a minute old.

## Configuration

Optional. Pass `refreshMinutes` through the plugin entry in `opencode.jsonc` (default `2`, minimum 0.5):

```jsonc
{
  "plugins": [
    { "package": "github:sabbaghpierre/opencode-claude-usage", "options": { "refreshMinutes": 5 } }
  ]
}
```

## How it works

- **Server part** (`src/index.ts`): reads the Claude Code OAuth token from the Keychain and calls `GET https://api.anthropic.com/api/oauth/usage`, the undocumented endpoint claude.ai uses. The token never leaves this process: the TUI gets percentages only, over the plugin RPC channel.
- **Shared cache** (`src/shared.ts`): `~/.cache/opencode/opencode-claude-usage.json` (or under `$XDG_CACHE_HOME`) holds the last good snapshot and the rate-limit cooldown. It never contains the token.
- **TUI part** (`src/tui.tsx`): renders the panel, the slash command and the toast.

Because the endpoint is undocumented, responses are parsed defensively. Both the legacy `five_hour` / `seven_day` fields and the newer `limits[]` list are understood.

## Development

```sh
npm install
npm run typecheck
npm run build:tui   # compiles src/tui.tsx → dist/tui.js (commit dist/)
```

To run a local checkout, add its absolute path to `plugins` in `~/.config/opencode/opencode.jsonc` and restart OpenCode.

## License

MIT