/**
 * Fetch and normalise Claude subscription usage.
 *
 * Endpoint:  GET https://api.anthropic.com/api/oauth/usage (undocumented, used by claude.ai)
 * Auth:      Authorization: Bearer <Claude Code OAuth access token>
 *            anthropic-beta: oauth-2025-04-20
 * Response:  { "five_hour": { "utilization": 55.0, "resets_at": "..." }, "seven_day": {...}, ... }
 *            Windows that do not apply to the plan are null. Newer responses also list
 *            windows in `limits[]` (`kind: "session" | "weekly_all"`), may carry
 *            `percent_precise`, and give colour thresholds in `meter`.
 */

export const USAGE_URL = "https://api.anthropic.com/api/oauth/usage"

export interface UsageWindow {
  id: string
  label: string
  /** 0-100. */
  percent: number
  resetsAt?: string
}

export interface UsageSnapshot {
  ok: boolean
  fetchedAt: number
  windows: UsageWindow[]
  error?: string
  /** Colour thresholds from the response's `meter`, in percent. */
  warning?: number
  critical?: number
  /** Failed requests only: HTTP status, and the 429 Retry-After delay. */
  status?: number
  retryAfterMs?: number
}

const WINDOWS = [
  { id: "five_hour", label: "5h" },
  { id: "seven_day", label: "wk" },
] as const

const LIMIT_KINDS: Record<string, (typeof WINDOWS)[number]> = {
  session: WINDOWS[0],
  weekly_all: WINDOWS[1],
}

function messageOf(body: unknown): string | undefined {
  const error = (body as { error?: unknown } | undefined)?.error
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const detail = error as { message?: unknown; type?: unknown }
    if (typeof detail.message === "string") return detail.message
    if (typeof detail.type === "string") return detail.type
  }
  return undefined
}

function windowFrom(id: string, label: string, raw: unknown): UsageWindow | undefined {
  const fields = raw as { percent_precise?: unknown; utilization?: unknown; resets_at?: unknown } | null | undefined
  const percent = typeof fields?.percent_precise === "number" ? fields.percent_precise : fields?.utilization
  if (typeof percent !== "number" || !Number.isFinite(percent)) return undefined
  return { id, label, percent, ...(typeof fields?.resets_at === "string" ? { resetsAt: fields.resets_at } : {}) }
}

export function parseUsage(body: unknown, now = Date.now()): UsageSnapshot {
  const usage = (body ?? {}) as Record<string, unknown>
  const found = new Map<string, UsageWindow>()
  for (const { id, label } of WINDOWS) {
    const window = windowFrom(id, label, usage[id])
    if (window) found.set(id, window)
  }
  // Newer responses list windows in limits[]; they win over the legacy fields.
  if (Array.isArray(usage.limits)) {
    for (const limit of usage.limits) {
      const known = LIMIT_KINDS[String((limit as { kind?: unknown } | null)?.kind)]
      const window = known && windowFrom(known.id, known.label, limit)
      if (window) found.set(window.id, window)
    }
  }
  const windows = WINDOWS.flatMap(({ id }) => found.get(id) ?? [])
  if (windows.length === 0) {
    return { ok: false, fetchedAt: now, windows, error: messageOf(body) ?? "usage response had no windows" }
  }
  const meter = usage.meter as { warning?: unknown; critical?: unknown } | null | undefined
  return {
    ok: true,
    fetchedAt: now,
    windows,
    // Ignore thresholds that look like fractions rather than percents.
    ...(typeof meter?.warning === "number" && meter.warning > 1 ? { warning: meter.warning } : {}),
    ...(typeof meter?.critical === "number" && meter.critical > 1 ? { critical: meter.critical } : {}),
  }
}

/** Retry-After is either seconds or an HTTP date. */
function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return seconds * 1000
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

export async function fetchUsage(token: string): Promise<UsageSnapshot> {
  try {
    const response = await fetch(USAGE_URL, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "anthropic-beta": "oauth-2025-04-20",
        "user-agent": "opencode-claude-usage/0.1.0",
      },
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      body = { error: `non-JSON response (HTTP ${response.status})` }
    }
    if (!response.ok) {
      const reason = messageOf(body) ?? `HTTP ${response.status}`
      const retryAfter = response.status === 429 ? retryAfterMs(response.headers.get("retry-after")) : undefined
      return {
        ok: false,
        fetchedAt: Date.now(),
        windows: [],
        status: response.status,
        ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
        error: response.status === 401 ? `token rejected (401): ${reason}` : reason,
      }
    }
    return parseUsage(body)
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.name === "TimeoutError"
          ? "usage request timed out"
          : error.message
        : String(error)
    return { ok: false, fetchedAt: Date.now(), windows: [], error: reason }
  }
}

/** RPC failures arrive as plain `{ type, message }` objects, not Errors. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  const detail = error as { message?: unknown; type?: unknown } | undefined
  if (typeof detail?.message === "string" && detail.message) return detail.message
  if (typeof detail?.type === "string" && detail.type) return detail.type
  return String(error)
}