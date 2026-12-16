/**
 * TUI part: Claude subscription usage inside the right-hand sidebar.
 */
import { Plugin, usePlugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { For, Show, createSignal } from "solid-js"
import { ClaudeUsage } from "./rpc.ts"
import { errorMessage, type UsageSnapshot, type UsageWindow } from "./usage.ts"

interface State {
  snapshot?: UsageSnapshot
  error?: string
}

const [state, setState] = createSignal<State>({})
/** Re-rendered every 30s so the age and reset countdowns stay honest. */
const [tick, setTick] = createSignal(Date.now())

const BAR_CELLS = 10
const LABEL_WIDTH = 8
const PERCENT_WIDTH = 3
/** Set from the `resetFormat` option: "countdown" (4h48m) or "time" (5:10pm). */
let resetFormat: "countdown" | "time" = "countdown"
/** Set from the `compact` option: hide rows below the response's `meter.show_from`. */
let compact = false

/** 0 normal, 1 warning, 2 critical. */
function levelOf(window: UsageWindow, snapshot: UsageSnapshot | undefined): 0 | 1 | 2 {
  if (window.percent >= (snapshot?.critical ?? 90)) return 2
  if (window.percent >= (snapshot?.warning ?? 75)) return 1
  return 0
}

/** Colours the whole row once usage reaches the warning or critical threshold. */
function toneFor(window: UsageWindow, theme: ResolvedTheme) {
  const level = levelOf(window, state().snapshot)
  if (level === 2) return theme.text.feedback.error.base
  if (level === 1) return theme.text.feedback.warning.base
  return undefined
}

function limitName(window: UsageWindow): string {
  return window.id === "credits" ? "Credits" : `${window.label.charAt(0).toUpperCase()}${window.label.slice(1)} limit`
}

function cells(percent: number): number {
  return Math.max(0, Math.min(BAR_CELLS, Math.round((percent / 100) * BAR_CELLS)))
}

/** "1h02m" / "4d13h" / "now". */
function countdown(resetsAt: string | undefined, now: number): string {
  if (!resetsAt) return ""
  const target = Date.parse(resetsAt)
  if (!Number.isFinite(target)) return ""
  const remaining = target - now
  if (remaining <= 0) return "now"
  const minutes = Math.floor(remaining / 60_000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return `${days}d${String(hours % 24).padStart(2, "0")}h`
  if (hours > 0) return `${hours}h${String(minutes % 60).padStart(2, "0")}m`
  return `${minutes}m`
}

/** "5:10pm" today, "Sat 3pm" on a later day. */
function resetTime(resetsAt: string | undefined, now: number): string {
  if (!resetsAt) return ""
  const target = new Date(resetsAt)
  if (Number.isNaN(target.getTime())) return ""
  const hours = target.getHours()
  const minutes = target.getMinutes()
  const clock = `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}${hours < 12 ? "am" : "pm"}`
  if (target.toDateString() === new Date(now).toDateString()) return clock
  return `${target.toLocaleDateString("en-US", { weekday: "short" })} ${clock}`
}

/** Right-hand column: credit amounts, or the reset in the configured format. */
function rightText(window: UsageWindow, now: number): string {
  if (window.detail) return window.detail
  return resetFormat === "time" ? resetTime(window.resetsAt, now) : countdown(window.resetsAt, now)
}

function age(fetchedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000))
  if (seconds < 45) return ""
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`
}

function error(): string | undefined {
  return state().error ?? state().snapshot?.error
}

function Row(props: { window: UsageWindow; rightWidth: number }) {
  const context = usePlugin()
  const theme = () => context.theme
  const filled = () => cells(props.window.percent)
  const bar = () => "█".repeat(filled()) + "░".repeat(BAR_CELLS - filled())
  const right = () => rightText(props.window, tick())
  const tone = () => toneFor(props.window, theme())
  return (
    <box flexDirection="row">
      <text fg={tone() ?? theme().text.muted}>{props.window.label.padEnd(LABEL_WIDTH)}</text>
      <text fg={tone() ?? theme().text.base}>{bar()}</text>
      <text fg={tone() ?? theme().text.base}>
        {` ${String(Math.round(props.window.percent)).padStart(PERCENT_WIDTH)}%`}
      </text>
      <text fg={tone() ?? theme().text.faint}>{` ${right().padStart(props.rightWidth)}`}</text>
    </box>
  )
}

function Panel(props: { collapsed: boolean; onToggle: () => void }) {
  const context = usePlugin()
  const snapshot = () => state().snapshot
  const fresh = () => (snapshot() ? age(snapshot()!.fetchedAt, tick()) : "")
  const windows = () =>
    (snapshot()?.windows ?? []).filter((window) => !compact || window.percent >= (snapshot()?.showFrom ?? 70))
  const rightWidth = () => Math.max(5, ...windows().map((window) => rightText(window, tick()).length))
  const lineWidth = () => LABEL_WIDTH + BAR_CELLS + 1 + PERCENT_WIDTH + 1 + 1 + rightWidth()
  return (
    <box flexDirection="column">
      <box flexDirection="row" onMouseDown={props.onToggle}>
        <text fg={context.theme.text.muted}>{props.collapsed ? "▸ " : "▾ "}</text>
        <text fg={context.theme.text.base}>Claude Usage</text>
        <text fg={context.theme.text.faint}>{fresh() ? ` ${fresh()}` : ""}</text>
      </box>
      <Show when={!props.collapsed}>
        <Show when={snapshot()?.ok && windows().length > 0}>
          <text fg={context.theme.text.faint}>{"─".repeat(lineWidth())}</text>
          <For each={windows()}>{(item) => <Row window={item} rightWidth={rightWidth()} />}</For>
        </Show>
        <Show when={error()}>
          <text fg={context.theme.text.feedback.error.base}>{error()}</text>
        </Show>
      </Show>
    </box>
  )
}

export default Plugin.define({
  id: "claude-usage.tui",
  setup(context) {
    const configured = Number(context.options.refreshMinutes ?? 2)
    const minutes = Number.isFinite(configured) && configured > 0 ? configured : 2
    // ±10% jitter so OpenCode instances started together don't poll in lockstep.
    const intervalMs = Math.max(30, minutes * 60) * 1000 * (0.9 + Math.random() * 0.2)
    resetFormat = context.options.resetFormat === "time" ? "time" : "countdown"
    compact = context.options.compact === true

    const [ui, updateUI] = context.storage.store("panel", { initial: { collapsed: false } })
    const toggle = () =>
      void updateUI((draft) => {
        draft.collapsed = !draft.collapsed
      })

    let disposed = false

    /** Toasts a window crossing into warning/critical, and a limit resetting. */
    function notifyChanges(before: UsageSnapshot, after: UsageSnapshot) {
      for (const window of after.windows) {
        const old = before.windows.find((item) => item.id === window.id)
        const level = levelOf(window, after)
        if (level > (old ? levelOf(old, before) : 0)) {
          context.ui.toast.show({
            title: "Claude",
            message: `${limitName(window)} at ${Math.round(window.percent)}%`,
            variant: level === 2 ? "error" : "warning",
          })
        } else if (old?.resetsAt && window.percent < old.percent && window.resetsAt !== old.resetsAt) {
          context.ui.toast.show({ title: "Claude", message: `${limitName(window)} reset`, variant: "info" })
        }
      }
    }

    /** Reads the live client each call: it changes after a server restart. */
    async function poll(force: boolean): Promise<boolean> {
      try {
        const client = context.client.rpc(ClaudeUsage)
        const result = (force ? await client.refresh({}) : await client.usage({})) as UsageSnapshot
        if (disposed) return false
        const before = state().snapshot
        if (result.ok && before?.ok) notifyChanges(before, result)
        // A failure without windows keeps the last good rows on screen.
        setState((previous) => ({
          snapshot: result.ok || !previous.snapshot?.ok ? result : previous.snapshot,
          error: result.error,
        }))
        return result.ok
      } catch (caught) {
        if (disposed) return false
        setState((previous) => ({ ...previous, error: errorMessage(caught) }))
        return false
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "claude-usage.refresh",
          title: "Refresh Claude usage",
          group: "Claude",
          palette: true,
          slash: { name: "claude-usage", aliases: ["clu"] },
          run: async () => {
            await poll(true)
            const windows = state().snapshot?.ok ? state().snapshot!.windows : []
            const rows = windows
              .map((w) => {
                const reset = resetTime(w.resetsAt, Date.now())
                const extra = w.detail ?? (reset ? `resets at ${reset}` : "")
                return `${w.label} ${Math.round(w.percent)}%${extra ? ` · ${extra}` : ""}`
              })
              .join("\n")
            context.ui.toast.show({
              title: "Claude",
              message: [rows, error()].filter(Boolean).join("\n") || "usage unavailable",
              variant: !rows ? "error" : error() ? "warning" : "info",
            })
          },
        },
        {
          id: "claude-usage.toggle",
          title: "Collapse or expand Claude usage",
          group: "Claude",
          palette: true,
          run: () => toggle(),
        },
      ],
    }))

    void poll(false)
    const pollTimer = setInterval(() => void poll(false), intervalMs)
    const clock = setInterval(() => setTick(Date.now()), 30_000)

    context.ui.slot({
      append: "sidebar.content",
      render: () => <Panel collapsed={ui.collapsed} onToggle={toggle} />,
    })

    return () => {
      disposed = true
      clearInterval(pollTimer)
      clearInterval(clock)
    }
  },
})