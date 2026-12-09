import { afterEach, describe, expect, it } from "bun:test"
import * as vscode from "vscode"
import { migrateLegacyIds } from "../../src/klepa-legacy-ids"

const prefixes = { current: "klepa", legacy: "kilo-code.new" }
type Values = { globalValue?: unknown; workspaceValue?: unknown; workspaceFolderValue?: unknown }

const original = {
  getConfiguration: vscode.workspace.getConfiguration,
  registerCommand: vscode.commands.registerCommand,
  executeCommand: vscode.commands.executeCommand,
}

afterEach(() => {
  Object.assign(vscode.workspace, { getConfiguration: original.getConfiguration })
  Object.assign(vscode.commands, { registerCommand: original.registerCommand, executeCommand: original.executeCommand })
})

function memento() {
  const state = new Map<string, unknown>()
  return {
    get: (key: string) => state.get(key),
    update: async (key: string, value: unknown) => void state.set(key, value),
  }
}

function setup(settings: Record<string, Values>) {
  const writes: Array<[string, unknown, unknown]> = []
  Object.assign(vscode.workspace, {
    getConfiguration: () => ({
      inspect: (key: string) => settings[key] ?? {},
      update: async (key: string, value: unknown, target: unknown) => {
        writes.push([key, value, target])
        const scope = target === vscode.ConfigurationTarget.Global ? "globalValue" : "workspaceValue"
        settings[key] = { ...settings[key], [scope]: value }
      },
    }),
  })
  const aliases = new Map<string, (...args: unknown[]) => unknown>()
  const executed: unknown[][] = []
  Object.assign(vscode.commands, {
    registerCommand: (id: string, run: (...args: unknown[]) => unknown) => {
      aliases.set(id, run)
      return { dispose: () => {} }
    },
    executeCommand: async (...args: unknown[]) => void executed.push(args),
  })
  const context = {
    subscriptions: [] as unknown[],
    globalState: memento(),
    workspaceState: memento(),
    extension: {
      packageJSON: {
        contributes: {
          commands: [{ command: "klepa.newTask" }],
          configuration: { properties: { "klepa.model.modelID": {}, "klepa.language": {} } },
        },
      },
    },
  }
  return { context: context as unknown as vscode.ExtensionContext, writes, aliases, executed, settings }
}

describe("legacy Kilo IDs", () => {
  it("copies user and workspace values into renamed keys once", async () => {
    const env = setup({
      "kilo-code.new.model.modelID": { globalValue: "claude", workspaceValue: "qwen" },
      "kilo-code.new.language": { globalValue: "ru" },
      "klepa.language": { globalValue: "en" },
    })
    await migrateLegacyIds(env.context, prefixes)
    expect(env.writes).toEqual([
      ["klepa.model.modelID", "claude", vscode.ConfigurationTarget.Global],
      ["klepa.model.modelID", "qwen", vscode.ConfigurationTarget.Workspace],
    ])

    env.settings["klepa.model.modelID"] = {}
    await migrateLegacyIds(env.context, prefixes)
    expect(env.writes.length).toBe(2)
  })

  it("keeps old command IDs as aliases of the renamed commands", async () => {
    const env = setup({})
    await migrateLegacyIds(env.context, prefixes)
    await env.aliases.get("kilo-code.new.newTask")?.("arg")
    expect(env.executed).toEqual([["klepa.newTask", "arg"]])
  })

  it("does nothing in builds that keep upstream IDs", async () => {
    const env = setup({ "kilo-code.new.model.modelID": { globalValue: "claude" } })
    await migrateLegacyIds(env.context, { current: "kilo-code.new", legacy: "kilo-code.new" })
    expect(env.writes).toEqual([])
    expect(env.aliases.size).toBe(0)
  })
})
