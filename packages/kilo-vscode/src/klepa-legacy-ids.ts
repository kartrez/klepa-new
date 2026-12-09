import * as vscode from "vscode"

// The VSIX build (script/klepa-ids.ts) renames this section to `klepa`. The legacy name is assembled
// at runtime so the build leaves it intact; in development builds both are equal and nothing happens.
const CURRENT = "kilo-code.new"
const LEGACY = ["kilo-code", "new"].join(".")
const GLOBAL_FLAG = "klepa.legacySettingsMigrated.global"
const WORKSPACE_FLAG = "klepa.legacySettingsMigrated.workspace"

type Prefixes = { current: string; legacy: string }
type Section = { properties?: Record<string, unknown> }
type Contributes = { commands?: Array<{ command: string }>; configuration?: Section | Section[] }

function owned(ids: string[], prefixes: Prefixes) {
  return ids.filter((id) => id.startsWith(prefixes.current + "."))
}

function legacy(id: string, prefixes: Prefixes) {
  return prefixes.legacy + id.slice(prefixes.current.length)
}

async function copy(
  config: vscode.WorkspaceConfiguration,
  key: string,
  from: string,
  scope: "globalValue" | "workspaceValue" | "workspaceFolderValue",
  target: vscode.ConfigurationTarget,
) {
  const value = config.inspect(from)?.[scope]
  if (value === undefined || config.inspect(key)?.[scope] !== undefined) return
  await config.update(key, value, target).then(undefined, (err: unknown) => {
    console.warn(`[Klepa] Could not move setting ${from} to ${key}:`, err)
  })
}

async function migrateSettings(context: vscode.ExtensionContext, keys: string[], prefixes: Prefixes) {
  if (!context.globalState.get(GLOBAL_FLAG)) {
    const config = vscode.workspace.getConfiguration()
    for (const key of keys) {
      await copy(config, key, legacy(key, prefixes), "globalValue", vscode.ConfigurationTarget.Global)
    }
    await context.globalState.update(GLOBAL_FLAG, true)
  }

  const folders = vscode.workspace.workspaceFolders ?? []
  if (folders.length === 0 || context.workspaceState.get(WORKSPACE_FLAG)) return
  const config = vscode.workspace.getConfiguration()
  for (const key of keys) {
    await copy(config, key, legacy(key, prefixes), "workspaceValue", vscode.ConfigurationTarget.Workspace)
  }
  // Folder-level values differ from workspace values only in a multi-root workspace.
  if (vscode.workspace.workspaceFile) {
    for (const folder of folders) {
      const scoped = vscode.workspace.getConfiguration(undefined, folder.uri)
      for (const key of keys) {
        await copy(
          scoped,
          key,
          legacy(key, prefixes),
          "workspaceFolderValue",
          vscode.ConfigurationTarget.WorkspaceFolder,
        )
      }
    }
  }
  await context.workspaceState.update(WORKSPACE_FLAG, true)
}

function registerLegacyCommands(context: vscode.ExtensionContext, commands: string[], prefixes: Prefixes) {
  for (const command of commands) {
    const alias = legacy(command, prefixes)
    context.subscriptions.push(
      vscode.commands.registerCommand(alias, (...args: unknown[]) => vscode.commands.executeCommand(command, ...args)),
    )
  }
}

/**
 * Keeps settings and keybindings of users who installed a build with upstream IDs:
 * copies `<legacy>.*` setting values into the renamed keys once and aliases the old command IDs.
 */
export async function migrateLegacyIds(
  context: vscode.ExtensionContext,
  prefixes: Prefixes = { current: CURRENT, legacy: LEGACY },
) {
  if (prefixes.current === prefixes.legacy) return
  const contributes = ((context.extension?.packageJSON ?? {}) as { contributes?: Contributes }).contributes ?? {}
  const sections = Array.isArray(contributes.configuration) ? contributes.configuration : [contributes.configuration]
  const keys = owned(
    sections.flatMap((section) => Object.keys(section?.properties ?? {})),
    prefixes,
  )
  const commands = owned(
    (contributes.commands ?? []).map((item) => item.command),
    prefixes,
  )
  registerLegacyCommands(context, commands, prefixes)
  await migrateSettings(context, keys, prefixes).catch((err: unknown) => {
    console.error("[Klepa] Legacy settings migration failed:", err)
  })
}
