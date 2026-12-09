// Klepa AI ships its own contribution IDs while the sources keep the upstream
// Kilo names, so merges from upstream `main` into `rework` stay conflict-free.
// The VSIX build rewrites the manifest and the bundled JavaScript with these rules.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const RULES: Array<[RegExp, string]> = [
  // `kilo-code.new` section and `kilo-code.new.<id>` keys; `\\*` keeps escaped regex/string forms working.
  [/kilo-code(\\*)\.new(?![\w$])/g, "klepa"],
  [/kilo-code(\\*)\./g, "klepa$1."],
  [/kilo-code-ActivityBar/g, "klepa-ActivityBar"],
  [/kilo-worktree-setup/g, "klepa-worktree-setup"],
  // Only the product icon reference: the webview CSS keeps its own `kilo-logo` classes.
  [/\$\(kilo-logo\)/g, "$(klepa-logo)"],
]

const LEFTOVER = /kilo-code|kilo-worktree-setup|kilo-logo/i

export function rewriteIds(text: string): string {
  return RULES.reduce((out, [pattern, next]) => out.replace(pattern, next), text)
}

type Manifest = {
  contributes?: {
    commands?: Array<{ command: string }>
    configuration?: { properties?: Record<string, unknown> } | Array<{ properties?: Record<string, unknown> }>
    icons?: Record<string, unknown>
  }
}

export function rewriteManifest<T extends Manifest>(manifest: T): T {
  const contributes = JSON.parse(rewriteIds(JSON.stringify(manifest.contributes ?? {})))
  if (contributes.icons?.["kilo-logo"]) {
    contributes.icons["klepa-logo"] = contributes.icons["kilo-logo"]
    delete contributes.icons["kilo-logo"]
  }
  return { ...manifest, contributes }
}

function duplicates(values: string[]) {
  return values.filter((value, index) => values.indexOf(value) !== index)
}

export function verifyManifest(manifest: Manifest) {
  const contributes = manifest.contributes ?? {}
  const visible = JSON.stringify(contributes)
  const leftover = visible.match(new RegExp(`[\\w.$()-]*(${LEFTOVER.source})[\\w.$()-]*`, "i"))
  if (leftover) throw new Error(`Kilo contribution ID left in package.json: ${leftover[0]}`)
  const sections = Array.isArray(contributes.configuration) ? contributes.configuration : [contributes.configuration]
  const settings = sections.flatMap((section) => Object.keys(section?.properties ?? {}))
  const commands = (contributes.commands ?? []).map((item) => item.command)
  const repeated = [...duplicates(settings), ...duplicates(commands)]
  if (repeated.length) throw new Error(`Duplicate contribution IDs after rewrite: ${repeated.join(", ")}`)
}

export function rewriteDist(dir: string) {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".js"))
  for (const file of files) {
    const path = join(dir, file)
    const text = readFileSync(path, "utf8")
    const next = rewriteIds(text)
    if (next !== text) writeFileSync(path, next)
    if (/kilo-code\\*\.new(?![\w$])/.test(next)) throw new Error(`Kilo settings section left in ${path}`)
  }
  return files.length
}

// Rewrites dist/ in place and swaps package.json for the packaging run; the source manifest is restored on exit.
export function applyKlepaIds(manifestPath: string, distDir: string) {
  console.log(`\n🏷️  Applying Klepa contribution IDs to ${rewriteDist(distDir)} bundle file(s)...`)
  const source = readFileSync(manifestPath, "utf8")
  const manifest = rewriteManifest(JSON.parse(source))
  verifyManifest(manifest)
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n")
  process.on("exit", () => writeFileSync(manifestPath, source))
}
