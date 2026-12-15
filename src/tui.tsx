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
const LABEL_WIDTH = 5
const PERCENT_WIDTH = 3
const RESET_WIDTH = 5
const LINE_WIDTH = LABEL_WIDTH + BAR_CELLS + 1 + PERCENT_WIDTH + 1 + 1 + RESET_WIDTH

/** Colours the whole row once usage reaches the warning or critical threshold. */
function toneFor(window: UsageWindow, theme: ResolvedTheme) {
  const snapshot = state().snapshot
  if (window.percent >= (snapshot?.critical ?? 90)) return theme.text.feedback.error.base
  if (window.percent >= (snapshot?.warning ?? 75)) return theme.text.feedback.warning.base
  return undefined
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

function age(fetchedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000))
  if (seconds < 45) return ""
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`
}

function error(): string | undefined {
  return state().error ?? state().snapshot?.error
}

function Row(props: { window: UsageWindow }) {
  const context = usePlugin()
  const theme = () => context.theme
  const filled = () => cells(props.window.percent)
  const bar = () => "█".repeat(filled()) + "░".repeat(BAR_CELLS - filled())
  const reset = () => countdown(props.window.resetsAt, tick())
  const tone = () => toneFor(props.window, theme())
  return (
    <box flexDirection="row">
      <text fg={tone() ?? theme().text.muted}>{props.window.label.padEnd(LABEL_WIDTH)}</text>
      <text fg={tone() ?? theme().text.base}>{bar()}</text>
      <text fg={tone() ?? theme().text.base}>
        {` ${String(Math.round(props.window.percent)).padStart(PERCENT_WIDTH)}%`}
      </text>
      <text fg={tone() ?? theme().text.faint}>{` ${reset().padStart(RESET_WIDTH)}`}</text>
    </box>
  )
}

function Panel(props: { collapsed: boolean; onToggle: () => void }) {
  const context = usePlugin()
  const snapshot = () => state().snapshot
  const fresh = () => (snapshot() ? age(snapshot()!.fetchedAt, tick()) : "")
  return (
    <box flexDirection="column">
      <box flexDirection="row" onMouseDown={props.onToggle}>
        <text fg={context.theme.text.muted}>{props.collapsed ? "▸ " : "▾ "}</text>
        <text fg={context.theme.text.base}>Claude Usage</text>
        <text fg={context.theme.text.faint}>{fresh() ? ` ${fresh()}` : ""}</text>
      </box>
      <Show when={!props.collapsed}>
        <Show when={snapshot()?.ok}>
          <text fg={context.theme.text.faint}>{"─".repeat(LINE_WIDTH)}</text>
          <For each={snapshot()?.windows ?? []}>{(item) => <Row window={item} />}</For>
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

    const [ui, updateUI] = context.storage.store("panel", { initial: { collapsed: false } })
    const toggle = () =>
      void updateUI((draft) => {
        draft.collapsed = !draft.collapsed
      })

    let disposed = false

    /** Reads the live client each call: it changes after a server restart. */
    async function poll(force: boolean): Promise<boolean> {
      try {
        const client = context.client.rpc(ClaudeUsage)
        const result = (force ? await client.refresh({}) : await client.usage({})) as UsageSnapshot
        if (disposed) return false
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
            const rows = windows.map((w) => `${w.label} ${Math.round(w.percent)}%`).join(" · ")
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