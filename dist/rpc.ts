/**
 * RPC contract: the server part reads the credential, the TUI part renders.
 * The dispatcher rejects a missing `input`, so both methods take an object.
 */
import { Rpc } from "@opencode/plugin/rpc"

const window = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    percent: { type: "number" },
    resetsAt: { type: "string" },
    detail: { type: "string" },
  },
  required: ["id", "label", "percent"],
} as const

const input = { type: "object", properties: {} } as const

const output = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    fetchedAt: { type: "number" },
    windows: { type: "array", items: window },
    error: { type: "string" },
    warning: { type: "number" },
    critical: { type: "number" },
    showFrom: { type: "number" },
  },
  required: ["ok", "fetchedAt", "windows"],
} as const

export const ClaudeUsage = Rpc.define({
  id: "claude-usage",
  methods: {
    usage: { input, output },
    refresh: { input, output },
  },
  events: {},
})