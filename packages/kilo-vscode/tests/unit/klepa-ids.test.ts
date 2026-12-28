import { describe, expect, it } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import manifest from "../../package.json"
import { rewriteDist, rewriteIds, rewriteManifest, verifyManifest } from "../../script/klepa-ids"

describe("Klepa contribution IDs", () => {
  it("rewrites settings sections, keys, escaped regex forms and view IDs", () => {
    expect(rewriteIds(`getConfiguration("kilo-code.new").get("language")`)).toBe(
      `getConfiguration("klepa").get("language")`,
    )
    expect(rewriteIds("kilo-code.new.model.modelID")).toBe("klepa.model.modelID")
    expect(rewriteIds(String.raw`/^kilo-code\.new\.(\w+)Panel$/`)).toBe(String.raw`/^klepa\.(\w+)Panel$/`)
    expect(rewriteIds(String.raw`"kilo-code\\.new\\.x"`)).toBe(String.raw`"klepa\\.x"`)
    expect(rewriteIds("view == kilo-code.SidebarProvider")).toBe("view == klepa.SidebarProvider")
    expect(rewriteIds("workbench.view.extension.kilo-code-ActivityBar")).toBe(
      "workbench.view.extension.klepa-ActivityBar",
    )
    expect(rewriteIds("kilo-worktree-setup")).toBe("klepa-worktree-setup")
    expect(rewriteIds("$(kilo-logo) Autocomplete")).toBe("$(klepa-logo) Autocomplete")
  })

  it("keeps webview classes, package names and the runtime legacy prefix", () => {
    expect(rewriteIds(`class="kilo-logo-static"`)).toBe(`class="kilo-logo-static"`)
    expect(rewriteIds(`appName: "kilo-code"`)).toBe(`appName: "kilo-code"`)
    expect(rewriteIds(`["kilo-code", "new"].join(".")`)).toBe(`["kilo-code", "new"].join(".")`)
    expect(rewriteIds("@kilocode/sdk kilo-code-bot")).toBe("@kilocode/sdk kilo-code-bot")
  })

  it("produces a manifest without upstream IDs on the Marketplace page", () => {
    const next = rewriteManifest(manifest)
    expect(() => verifyManifest(next)).not.toThrow()
    expect(next.contributes.icons).toHaveProperty("klepa-logo")
    expect(next.contributes.commands.length).toBe(manifest.contributes.commands.length)
    expect(next.contributes.commands.every((item: { command: string }) => item.command.startsWith("klepa."))).toBe(true)
    expect(() => verifyManifest(manifest)).toThrow(/Kilo contribution ID/)
  })

  it("rejects duplicate IDs after the rewrite", () => {
    const bad = { contributes: { commands: [{ command: "klepa.a" }, { command: "klepa.a" }] } }
    expect(() => verifyManifest(bad)).toThrow(/Duplicate/)
  })

  it("rewrites bundled JavaScript in place", () => {
    const dir = mkdtempSync(join(tmpdir(), "klepa-ids-"))
    writeFileSync(join(dir, "extension.js"), `x("kilo-code.new.plusButtonClicked")`)
    writeFileSync(join(dir, "style.css"), ".kilo-code.new{}")
    expect(rewriteDist(dir)).toBe(1)
    expect(readFileSync(join(dir, "extension.js"), "utf8")).toBe(`x("klepa.plusButtonClicked")`)
    expect(readFileSync(join(dir, "style.css"), "utf8")).toBe(".kilo-code.new{}")
    rmSync(dir, { recursive: true, force: true })
  })
})
