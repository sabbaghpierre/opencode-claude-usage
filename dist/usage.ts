/**
 * Fetch and normalise Claude subscription usage.
 *
 * Endpoint:  GET https://api.anthropic.com/api/oauth/usage (undocumented, used by claude.ai)
 * Auth:      Authorization: Bearer <Claude Code OAuth access token>
 *            anthropic-beta: oauth-2025-04-20
 * Response:  { "five_hour": { "utilization": 55.0, "resets_at": "..." }, "seven_day": {...}, ... }
 *            Windows that do not apply to the plan are null. Newer responses also list
 *            windows in `limits[]` (`kind: "session" | "weekly_all"`), may carry
 *            `percent_precise`, and give colour thresholds in `meter`. Extra credits
 *            appear in `spend` (money as `amount_minor` + `exponent`) and in the older
 *            `extra_usage` (minor units + `decimal_places`).
 */

export const USAGE_URL = "https://api.anthropic.com/api/oauth/usage"

export interface UsageWindow {
  id: string
  label: string
  /** 0-100. */
  percent: number
  resetsAt?: string
  /** Shown instead of the reset time, e.g. "$12/$50" for credits. */
  detail?: string
}

export interface UsageSnapshot {
  ok: boolean
  fetchedAt: number
  windows: UsageWindow[]
  error?: string
  /** Colour thresholds from the response's `meter`, in percent. */
  warning?: number
  critical?: number
  /** Percent below which claude.ai hides a meter (the `compact` option). */
  showFrom?: number
  /** Failed requests only: HTTP status, and the 429 Retry-After delay. */
  status?: number
  retryAfterMs?: number
}

const WINDOWS = [
  { id: "five_hour", label: "5 hour" },
  { id: "seven_day", label: "weekly" },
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

interface Money {
  amount: number
  currency: string
}

function numberOr(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function minorToMoney(minor: unknown, exponent: unknown, currency: unknown): Money | undefined {
  const amount = numberOr(minor)
  if (amount === undefined) return undefined
  return {
    amount: amount / 10 ** (numberOr(exponent) ?? 2),
    currency: typeof currency === "string" && currency ? currency : "USD",
  }
}

function moneyFrom(raw: unknown): Money | undefined {
  const fields = raw as { amount_minor?: unknown; exponent?: unknown; currency?: unknown } | null | undefined
  return minorToMoney(fields?.amount_minor, fields?.exponent, fields?.currency)
}

function formatMoney({ amount, currency }: Money): string {
  const digits = Number.isInteger(amount) ? 0 : 2
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount)
}

/** Extra credits, only when enabled on the account. */
function creditsFrom(usage: Record<string, unknown>): UsageWindow | undefined {
  const spend = usage.spend as
    | { enabled?: unknown; percent?: unknown; used?: unknown; limit?: unknown; balance?: unknown }
    | null
    | undefined
  const extra = usage.extra_usage as
    | {
        is_enabled?: unknown
        monthly_limit?: unknown
        used_credits?: unknown
        utilization?: unknown
        currency?: unknown
        decimal_places?: unknown
        spend_limit_reached?: unknown
      }
    | null
    | undefined
  // Spent credits can switch `enabled` off; still show the row then.
  const exhausted = extra?.spend_limit_reached === true
  if (spend?.enabled !== true && extra?.is_enabled !== true && !exhausted) return undefined
  const used = moneyFrom(spend?.used) ?? minorToMoney(extra?.used_credits, extra?.decimal_places, extra?.currency)
  const limit = moneyFrom(spend?.limit) ?? minorToMoney(extra?.monthly_limit, extra?.decimal_places, extra?.currency)
  const balance = moneyFrom(spend?.balance)
  const percent = exhausted
    ? 100
    : (numberOr(spend?.percent) ??
      numberOr(extra?.utilization) ??
      (used && limit && limit.amount > 0 ? (used.amount / limit.amount) * 100 : undefined))
  if (percent === undefined) return undefined
  const detail =
    used && limit
      ? `${formatMoney(used)}/${formatMoney(limit)}`
      : balance
        ? `${formatMoney(balance)} left`
        : used
          ? formatMoney(used)
          : exhausted
            ? "limit"
            : undefined
  return { id: "credits", label: "credits", percent, ...(detail ? { detail } : {}) }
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
  const credits = creditsFrom(usage)
  if (credits) windows.push(credits)
  const meter = usage.meter as { warning?: unknown; critical?: unknown; show_from?: unknown } | null | undefined
  return {
    ok: true,
    fetchedAt: now,
    windows,
    // Ignore thresholds that look like fractions rather than percents.
    ...(typeof meter?.warning === "number" && meter.warning > 1 ? { warning: meter.warning } : {}),
    ...(typeof meter?.critical === "number" && meter.critical > 1 ? { critical: meter.critical } : {}),
    ...(typeof meter?.show_from === "number" && meter.show_from > 1 ? { showFrom: meter.show_from } : {}),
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