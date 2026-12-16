/**
 * Server part: reads the Claude Code login (macOS Keychain, else
 * ~/.claude/.credentials.json; Claude Code keeps it refreshed) and asks
 * Anthropic how much of the plan is used.
 * The token never leaves the server; the TUI only sees percentages.
 */
import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { ClaudeUsage } from "./rpc.ts"
import { sharedFetcher } from "./shared.ts"
import { fetchUsage, type UsageSnapshot } from "./usage.ts"

const KEYCHAIN_SERVICE = "Claude Code-credentials"
const run = promisify(execFile)
const fetchShared = sharedFetcher()

interface OAuth {
  accessToken?: unknown
  expiresAt?: unknown
  accountUuid?: unknown
}

/** Keychain on macOS; the credentials file elsewhere, or when the Keychain has none. */
async function readLogin(): Promise<OAuth | undefined> {
  if (process.platform === "darwin") {
    try {
      const { stdout } = await run("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], {
        timeout: 5000,
      })
      const oauth: OAuth | undefined = JSON.parse(stdout).claudeAiOauth
      if (typeof oauth?.accessToken === "string") return oauth
    } catch {}
  }
  try {
    const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
    return JSON.parse(await readFile(join(configDir, ".credentials.json"), "utf8")).claudeAiOauth
  } catch {
    return undefined
  }
}

function failure(error: string): UsageSnapshot {
  return { ok: false, fetchedAt: Date.now(), windows: [], error }
}

export default Plugin.define({
  id: "claude-usage",
  async setup(ctx) {
    const configured = Number(ctx.options.refreshMinutes ?? 2)
    const minutes = Number.isFinite(configured) && configured > 0 ? configured : 2
    const cacheMs = Math.max(30, minutes * 60) * 1000

    async function load(force: boolean): Promise<UsageSnapshot> {
      const oauth = await readLogin()
      if (!oauth) return failure("Claude Code login not found. Sign in with Claude Code first.")
      const token = oauth?.accessToken
      if (typeof token !== "string") return failure("Claude Code login holds no access token.")
      if (Number(oauth?.expiresAt) < Date.now()) {
        return failure("Claude token expired. Send a message with the Claude agent to refresh it.")
      }
      return fetchShared(String(oauth?.accountUuid), cacheMs, force, () => fetchUsage(token))
    }

    await ctx.rpc.register(ClaudeUsage, {
      usage: async () => load(false),
      refresh: async () => load(true),
    })
  },
})