import { createComponent as _$createComponent } from "opentui:runtime-module:%40opentui%2Fsolid";
import { createTextNode as _$createTextNode } from "opentui:runtime-module:%40opentui%2Fsolid";
import { memo as _$memo } from "opentui:runtime-module:%40opentui%2Fsolid";
import { effect as _$effect } from "opentui:runtime-module:%40opentui%2Fsolid";
import { insertNode as _$insertNode } from "opentui:runtime-module:%40opentui%2Fsolid";
import { insert as _$insert } from "opentui:runtime-module:%40opentui%2Fsolid";
import { setProp as _$setProp } from "opentui:runtime-module:%40opentui%2Fsolid";
import { createElement as _$createElement } from "opentui:runtime-module:%40opentui%2Fsolid";
/**
 * TUI part: Claude subscription usage inside the right-hand sidebar.
 */
import { Plugin, usePlugin } from "opentui:runtime-module:%40opencode%2Fplugin%2Ftui";
import { For, Show, createSignal } from "opentui:runtime-module:solid-js";
import { ClaudeUsage } from "./rpc.ts";
import { errorMessage } from "./usage.ts";
const [state, setState] = createSignal({});
/** Re-rendered every 30s so the age and reset countdowns stay honest. */
const [tick, setTick] = createSignal(Date.now());
const BAR_CELLS = 10;
const LABEL_WIDTH = 8;
const PERCENT_WIDTH = 3;
/** Set from the `resetFormat` option: "countdown" (4h48m) or "time" (5:10pm). */
let resetFormat = "countdown";
/** Set from the `compact` option: hide rows below the response's `meter.show_from`. */
let compact = false;

/** 0 normal, 1 warning, 2 critical. */
function levelOf(window, snapshot) {
  if (window.percent >= (snapshot?.critical ?? 90)) return 2;
  if (window.percent >= (snapshot?.warning ?? 75)) return 1;
  return 0;
}

/** Colours the whole row once usage reaches the warning or critical threshold. */
function toneFor(window, theme) {
  const level = levelOf(window, state().snapshot);
  if (level === 2) return theme.text.feedback.error.base;
  if (level === 1) return theme.text.feedback.warning.base;
  return undefined;
}
function limitName(window) {
  return window.id === "credits" ? "Credits" : `${window.label.charAt(0).toUpperCase()}${window.label.slice(1)} limit`;
}
function cells(percent) {
  return Math.max(0, Math.min(BAR_CELLS, Math.round(percent / 100 * BAR_CELLS)));
}

/** "1h02m" / "4d13h" / "now". */
function countdown(resetsAt, now) {
  if (!resetsAt) return "";
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target)) return "";
  const remaining = target - now;
  if (remaining <= 0) return "now";
  const minutes = Math.floor(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d${String(hours % 24).padStart(2, "0")}h`;
  if (hours > 0) return `${hours}h${String(minutes % 60).padStart(2, "0")}m`;
  return `${minutes}m`;
}

/** "5:10pm" today, "Sat 3pm" on a later day. */
function resetTime(resetsAt, now) {
  if (!resetsAt) return "";
  const target = new Date(resetsAt);
  if (Number.isNaN(target.getTime())) return "";
  const hours = target.getHours();
  const minutes = target.getMinutes();
  const clock = `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}${hours < 12 ? "am" : "pm"}`;
  if (target.toDateString() === new Date(now).toDateString()) return clock;
  return `${target.toLocaleDateString("en-US", {
    weekday: "short"
  })} ${clock}`;
}

/** Right-hand column: credit amounts, or the reset in the configured format. */
function rightText(window, now) {
  if (window.detail) return window.detail;
  return resetFormat === "time" ? resetTime(window.resetsAt, now) : countdown(window.resetsAt, now);
}
function age(fetchedAt, now) {
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000));
  if (seconds < 45) return "";
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
}
function error() {
  return state().error ?? state().snapshot?.error;
}
function Row(props) {
  const context = usePlugin();
  const theme = () => context.theme;
  const filled = () => cells(props.window.percent);
  const bar = () => "█".repeat(filled()) + "░".repeat(BAR_CELLS - filled());
  const right = () => rightText(props.window, tick());
  const tone = () => toneFor(props.window, theme());
  return (() => {
    var _el$ = _$createElement("box"),
      _el$2 = _$createElement("text"),
      _el$3 = _$createElement("text"),
      _el$4 = _$createElement("text"),
      _el$5 = _$createElement("text");
    _$insertNode(_el$, _el$2);
    _$insertNode(_el$, _el$3);
    _$insertNode(_el$, _el$4);
    _$insertNode(_el$, _el$5);
    _$setProp(_el$, "flexDirection", "row");
    _$insert(_el$2, () => props.window.label.padEnd(LABEL_WIDTH));
    _$insert(_el$3, bar);
    _$insert(_el$4, () => ` ${String(Math.round(props.window.percent)).padStart(PERCENT_WIDTH)}%`);
    _$insert(_el$5, () => ` ${right().padStart(props.rightWidth)}`);
    _$effect(_p$ => {
      var _v$ = tone() ?? theme().text.muted,
        _v$2 = tone() ?? theme().text.base,
        _v$3 = tone() ?? theme().text.base,
        _v$4 = tone() ?? theme().text.faint;
      _v$ !== _p$.e && (_p$.e = _$setProp(_el$2, "fg", _v$, _p$.e));
      _v$2 !== _p$.t && (_p$.t = _$setProp(_el$3, "fg", _v$2, _p$.t));
      _v$3 !== _p$.a && (_p$.a = _$setProp(_el$4, "fg", _v$3, _p$.a));
      _v$4 !== _p$.o && (_p$.o = _$setProp(_el$5, "fg", _v$4, _p$.o));
      return _p$;
    }, {
      e: undefined,
      t: undefined,
      a: undefined,
      o: undefined
    });
    return _el$;
  })();
}
function Panel(props) {
  const context = usePlugin();
  const snapshot = () => state().snapshot;
  const fresh = () => snapshot() ? age(snapshot().fetchedAt, tick()) : "";
  const windows = () => (snapshot()?.windows ?? []).filter(window => !compact || window.percent >= (snapshot()?.showFrom ?? 70));
  const rightWidth = () => Math.max(5, ...windows().map(window => rightText(window, tick()).length));
  const lineWidth = () => LABEL_WIDTH + BAR_CELLS + 1 + PERCENT_WIDTH + 1 + 1 + rightWidth();
  return (() => {
    var _el$6 = _$createElement("box"),
      _el$7 = _$createElement("box"),
      _el$8 = _$createElement("text"),
      _el$9 = _$createElement("text"),
      _el$1 = _$createElement("text");
    _$insertNode(_el$6, _el$7);
    _$setProp(_el$6, "flexDirection", "column");
    _$insertNode(_el$7, _el$8);
    _$insertNode(_el$7, _el$9);
    _$insertNode(_el$7, _el$1);
    _$setProp(_el$7, "flexDirection", "row");
    _$insert(_el$8, () => props.collapsed ? "▸ " : "▾ ");
    _$insertNode(_el$9, _$createTextNode(`Claude Usage`));
    _$insert(_el$1, (() => {
      var _c$ = _$memo(() => !!fresh());
      return () => _c$() ? ` ${fresh()}` : "";
    })());
    _$insert(_el$6, _$createComponent(Show, {
      get when() {
        return !props.collapsed;
      },
      get children() {
        return [_$createComponent(Show, {
          get when() {
            return _$memo(() => !!snapshot()?.ok)() && windows().length > 0;
          },
          get children() {
            return [(() => {
              var _el$10 = _$createElement("text");
              _$insert(_el$10, () => "─".repeat(lineWidth()));
              _$effect(_$p => _$setProp(_el$10, "fg", context.theme.text.faint, _$p));
              return _el$10;
            })(), _$createComponent(For, {
              get each() {
                return windows();
              },
              children: item => _$createComponent(Row, {
                window: item,
                get rightWidth() {
                  return rightWidth();
                }
              })
            })];
          }
        }), _$createComponent(Show, {
          get when() {
            return error();
          },
          get children() {
            var _el$11 = _$createElement("text");
            _$insert(_el$11, error);
            _$effect(_$p => _$setProp(_el$11, "fg", context.theme.text.feedback.error.base, _$p));
            return _el$11;
          }
        })];
      }
    }), null);
    _$effect(_p$ => {
      var _v$5 = props.onToggle,
        _v$6 = context.theme.text.muted,
        _v$7 = context.theme.text.base,
        _v$8 = context.theme.text.faint;
      _v$5 !== _p$.e && (_p$.e = _$setProp(_el$7, "onMouseDown", _v$5, _p$.e));
      _v$6 !== _p$.t && (_p$.t = _$setProp(_el$8, "fg", _v$6, _p$.t));
      _v$7 !== _p$.a && (_p$.a = _$setProp(_el$9, "fg", _v$7, _p$.a));
      _v$8 !== _p$.o && (_p$.o = _$setProp(_el$1, "fg", _v$8, _p$.o));
      return _p$;
    }, {
      e: undefined,
      t: undefined,
      a: undefined,
      o: undefined
    });
    return _el$6;
  })();
}
export default Plugin.define({
  id: "claude-usage.tui",
  setup(context) {
    const configured = Number(context.options.refreshMinutes ?? 2);
    const minutes = Number.isFinite(configured) && configured > 0 ? configured : 2;
    // ±10% jitter so OpenCode instances started together don't poll in lockstep.
    const intervalMs = Math.max(30, minutes * 60) * 1000 * (0.9 + Math.random() * 0.2);
    resetFormat = context.options.resetFormat === "time" ? "time" : "countdown";
    compact = context.options.compact === true;
    const [ui, updateUI] = context.storage.store("panel", {
      initial: {
        collapsed: false
      }
    });
    const toggle = () => void updateUI(draft => {
      draft.collapsed = !draft.collapsed;
    });
    let disposed = false;

    /** Toasts a window crossing into warning/critical, and a limit resetting. */
    function notifyChanges(before, after) {
      for (const window of after.windows) {
        const old = before.windows.find(item => item.id === window.id);
        const level = levelOf(window, after);
        if (level > (old ? levelOf(old, before) : 0)) {
          context.ui.toast.show({
            title: "Claude",
            message: `${limitName(window)} at ${Math.round(window.percent)}%`,
            variant: level === 2 ? "error" : "warning"
          });
        } else if (old?.resetsAt && window.percent < old.percent && window.resetsAt !== old.resetsAt) {
          context.ui.toast.show({
            title: "Claude",
            message: `${limitName(window)} reset`,
            variant: "info"
          });
        }
      }
    }

    /** Reads the live client each call: it changes after a server restart. */
    async function poll(force) {
      try {
        const client = context.client.rpc(ClaudeUsage);
        const result = force ? await client.refresh({}) : await client.usage({});
        if (disposed) return false;
        const before = state().snapshot;
        if (result.ok && before?.ok) notifyChanges(before, result);
        // A failure without windows keeps the last good rows on screen.
        setState(previous => ({
          snapshot: result.ok || !previous.snapshot?.ok ? result : previous.snapshot,
          error: result.error
        }));
        return result.ok;
      } catch (caught) {
        if (disposed) return false;
        setState(previous => ({
          ...previous,
          error: errorMessage(caught)
        }));
        return false;
      }
    }
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "claude-usage.refresh",
        title: "Refresh Claude usage",
        group: "Claude",
        palette: true,
        slash: {
          name: "claude-usage",
          aliases: ["clu"]
        },
        run: async () => {
          await poll(true);
          const windows = state().snapshot?.ok ? state().snapshot.windows : [];
          const rows = windows.map(w => {
            const reset = resetTime(w.resetsAt, Date.now());
            const extra = w.detail ?? (reset ? `resets at ${reset}` : "");
            return `${w.label} ${Math.round(w.percent)}%${extra ? ` · ${extra}` : ""}`;
          }).join("\n");
          context.ui.toast.show({
            title: "Claude",
            message: [rows, error()].filter(Boolean).join("\n") || "usage unavailable",
            variant: !rows ? "error" : error() ? "warning" : "info"
          });
        }
      }, {
        id: "claude-usage.toggle",
        title: "Collapse or expand Claude usage",
        group: "Claude",
        palette: true,
        run: () => toggle()
      }]
    }));
    void poll(false);
    const pollTimer = setInterval(() => void poll(false), intervalMs);
    const clock = setInterval(() => setTick(Date.now()), 30_000);
    context.ui.slot({
      append: "sidebar.content",
      render: () => _$createComponent(Panel, {
        get collapsed() {
          return ui.collapsed;
        },
        onToggle: toggle
      })
    });
    return () => {
      disposed = true;
      clearInterval(pollTimer);
      clearInterval(clock);
    };
  }
});
