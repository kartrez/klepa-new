import { existsSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

// A project fixture must start outside Git, even when the system temp folder
// contains leftover .git metadata that Git itself does not recognize.
export function projectTempRoot(candidates = [tmpdir(), "/var/tmp"]) {
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const root = realpathSync(candidate)
    for (let dir = root; ; dir = dirname(dir)) {
      if (basename(dir).toLowerCase() === ".git" || existsSync(join(dir, ".git"))) break
      if (existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"))) break
      if (dirname(dir) === dir) return root
    }
  }
  throw new Error("Set TMPDIR to a temporary directory outside a Git repository")
}
