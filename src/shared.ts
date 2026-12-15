/**
 * One upstream answer shared by every OpenCode instance on the machine.
 *
 * The last good snapshot lives in a cache file, so separate OpenCode processes
 * reuse it instead of each asking Anthropic. A 429 sets `nextAllowedAt` with
 * exponential backoff, and no process fetches before then, not even on a
 * manual refresh. Any failure returns the last good snapshot with an `error`.
 *
 * OpenCode loads a fresh copy of the plugin module per location, so the
 * in-flight request lives on `globalThis`: concurrent misses in one process
 * join one request.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import type { UsageSnapshot } from "./usage.ts"

export type SharedFetcher = (
  key: string,
  ttlMs: number,
  force: boolean,
  fetch: () => Promise<UsageSnapshot>,
) => Promise<UsageSnapshot>

interface CacheFile {
  key: string
  snapshot?: UsageSnapshot
  nextAllowedAt: number
  rateLimits: number
}

const BACKOFF_BASE_MS = 5 * 60_000
const BACKOFF_MAX_MS = 60 * 60_000

function cachePath(): string {
  const cacheHome = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache")
  return join(cacheHome, "opencode", "opencode-claude-usage.json")
}

async function readCache(key: string): Promise<CacheFile> {
  try {
    const cache = JSON.parse(await readFile(cachePath(), "utf8")) as CacheFile
    if (cache.key === key && typeof cache.nextAllowedAt === "number") return cache
  } catch {}
  return { key, nextAllowedAt: 0, rateLimits: 0 }
}

/** Atomic (temp file + rename); a failed write only costs coordination. */
async function writeCache(cache: CacheFile): Promise<void> {
  const path = cachePath()
  try {
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(cache))
    await rename(temporary, path)
  } catch {}
}

function rateLimited(until: number): string {
  return `rate limited, retrying at ${new Date(until).toTimeString().slice(0, 5)}`
}

function withError(cache: CacheFile, error: string): UsageSnapshot {
  return cache.snapshot?.ok
    ? { ...cache.snapshot, error }
    : { ok: false, fetchedAt: Date.now(), windows: [], error }
}

async function load(
  key: string,
  ttlMs: number,
  force: boolean,
  fetch: () => Promise<UsageSnapshot>,
): Promise<UsageSnapshot> {
  const cache = await readCache(key)
  if (!force && cache.snapshot?.ok && Date.now() - cache.snapshot.fetchedAt < ttlMs) return cache.snapshot
  if (Date.now() < cache.nextAllowedAt) return withError(cache, rateLimited(cache.nextAllowedAt))

  const result = await fetch()
  if (result.ok) {
    await writeCache({ key, snapshot: result, nextAllowedAt: 0, rateLimits: 0 })
    return result
  }
  if (result.status === 429) {
    const rateLimits = cache.rateLimits + 1
    const backoffMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (rateLimits - 1))
    const nextAllowedAt = Date.now() + Math.max(backoffMs, result.retryAfterMs ?? 0)
    await writeCache({ ...cache, nextAllowedAt, rateLimits })
    return withError(cache, rateLimited(nextAllowedAt))
  }
  return withError(cache, result.error ?? "usage unavailable")
}

/** The process-wide fetcher; the `Symbol.for` slot survives plugin reloads. */
export function sharedFetcher(): SharedFetcher {
  const slot = Symbol.for("opencode-claude-usage.shared.v2")
  const store = globalThis as unknown as Record<symbol, SharedFetcher | undefined>
  return (store[slot] ??= createSharedFetcher())
}

function createSharedFetcher(): SharedFetcher {
  let inflight: { key: string; promise: Promise<UsageSnapshot> } | undefined
  return (key, ttlMs, force, fetch) => {
    if (inflight?.key === key) return inflight.promise
    const promise = load(key, ttlMs, force, fetch).finally(() => {
      if (inflight?.promise === promise) inflight = undefined
    })
    inflight = { key, promise }
    return promise
  }
}
