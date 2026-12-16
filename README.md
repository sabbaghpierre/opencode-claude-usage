# opencode-claude-usage — Claude subscription usage in the OpenCode sidebar

An OpenCode v2 plugin that shows how much of your Claude Pro / Max subscription you have used. It covers the 5-hour limit, the weekly limit and, when they are on, your extra usage credits, right in the TUI sidebar. You see the numbers before you hit a limit, not after.

![opencode-claude-usage: Claude usage panel in the OpenCode sidebar, showing the 5-hour and weekly limits with reset countdowns](docs/screenshot.png)

> **Requires OpenCode v2.** This plugin uses the v2 plugin API (`@opencode/plugin`), is tested against v2.4, and does not work with OpenCode v1.

## What it does

- Adds a collapsible **Claude Usage** panel to the sidebar: one row per usage window (`5 hour`, `weekly`), showing a bar, the percentage and when it resets, as a countdown (`4h48m`) or a clock time (`5:10pm`, `Sat 3pm`).
- Adds a `credits` row when extra usage credits are on, with the amount spent and the monthly limit (`$12/$50`), or the balance left. It stays visible, at 100%, once the credits run out.
- Rows turn yellow at 75% and red at 90%. If Anthropic's response includes its own thresholds, those are used instead.
- Shows a toast when a window crosses into yellow or red, and when a limit resets.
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

- **macOS, Linux or Windows.** On macOS the login is read from the Keychain item `Claude Code-credentials`; elsewhere, or if the Keychain has none, from `~/.claude/.credentials.json` (or under `$CLAUDE_CONFIG_DIR`).
- **Claude Code signed in with a Claude subscription** (`claude`, then `/login`). Claude Code keeps the token refreshed. If the plugin says the token expired, send one message in Claude Code.

## Usage

| Input                                      | Effect                                        |
| ------------------------------------------ | --------------------------------------------- |
| `/claude-usage` (alias `/clu`)             | Refresh now and show a toast with all windows and their reset times |
| Palette: *Collapse or expand Claude usage* | Toggle the panel (or click its header)        |

The panel header shows how old the data is (for example `3m`) once it is more than a minute old.

## Configuration

Optional. Pass options through the plugin entry in `opencode.jsonc`:

| Option           | Default       | Effect                                                                                  |
| ---------------- | ------------- | --------------------------------------------------------------------------------------- |
| `refreshMinutes` | `2`           | How often to refresh (minimum 0.5)                                                      |
| `resetFormat`    | `"countdown"` | `"countdown"` shows `4h48m`; `"time"` shows `5:10pm` today, `Sat 3pm` on a later day    |
| `compact`        | `false`       | Hide rows below the level where claude.ai starts showing a meter (70% unless Anthropic sends another) |

```jsonc
{
  "plugins": [
    {
      "package": "github:sabbaghpierre/opencode-claude-usage",
      "options": { "refreshMinutes": 5, "resetFormat": "time" }
    }
  ]
}
```

## How it works

- **Server part** (`src/index.ts`): reads the Claude Code OAuth token (Keychain or credentials file) and calls `GET https://api.anthropic.com/api/oauth/usage`, the undocumented endpoint claude.ai uses. The token never leaves this process: the TUI gets percentages only, over the plugin RPC channel.
- **Shared cache** (`src/shared.ts`): `~/.cache/opencode/opencode-claude-usage.json` (or under `$XDG_CACHE_HOME`) holds the last good snapshot and the rate-limit cooldown. It never contains the token.
- **TUI part** (`src/tui.tsx`): renders the panel, the slash command and the toast.

Because the endpoint is undocumented, responses are parsed defensively. Both the legacy `five_hour` / `seven_day` fields and the newer `limits[]` list are understood, and credits are read from `spend` or the older `extra_usage`.

## Development

```sh
npm install
npm run typecheck
npm run build:tui   # compiles src/tui.tsx → dist/tui.js (commit dist/)
```

To run a local checkout, add its absolute path to `plugins` in `~/.config/opencode/opencode.jsonc` and restart OpenCode.

## License

MIT