import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { brand, brandPrompt } from "../../src/kilocode/klepa-brand"
import * as SystemPrompt from "../../src/session/system"
import { BUILTIN_SKILLS } from "../../src/kilocode/skills/builtin"

const FOREIGN = /\bKilo\b|kilo\.ai|Kilo-Org|opencode/
const dir = join(import.meta.dir, "../../src/session/prompt")

// Real folder, file and command names the agent has to use as they are.
function strip(text: string) {
  return text.replace(/[~\w./-]*\.kilo(?:code)?\b[\w./-]*|[\w./-]*\/kilo\/[\w./-]*|\b(?:kilo|opencode)\.jsonc?\b|\.opencode\b|\bkilo [a-z]+\b/g, "")
}

describe("Klepa brand", () => {
  test("renames the product and keeps paths, files and identifiers", () => {
    expect(brand("Kilo Code reads .kilo/ and kilo.json; ask Kilo's agent")).toBe(
      "Klepa reads .kilo/ and kilo.json; ask Klepa's agent",
    )
    expect(brand("KiloClient X-Kilo-Org @Kilo/x")).toBe("KiloClient X-Kilo-Org @Kilo/x")
  })

  test.each(readdirSync(dir).filter((file) => file.endsWith(".txt")))("%s does not mention Kilo", (file) => {
    expect(strip(brandPrompt(readFileSync(join(dir, file), "utf8")))).not.toMatch(FOREIGN)
  })

  test("sends feedback to Klepa support and drops the pointer to Kilo docs", () => {
    const text = brandPrompt(readFileSync(join(dir, "anthropic.txt"), "utf8"))
    expect(text).toContain("https://klepa.gpt-chat.by/support/")
    expect(text).not.toContain("list of available docs")
    expect(text).toContain("# Tone and style")
  })

  test("the persona and Codex instructions introduce Klepa", () => {
    expect(SystemPrompt.soul()).toContain("Klepa")
    expect(strip(SystemPrompt.soul() + SystemPrompt.instructions())).not.toMatch(FOREIGN)
  })

  test("the configuration skill is named after Klepa", () => {
    const skill = BUILTIN_SKILLS.find((item) => item.name === "klepa-config")
    expect(BUILTIN_SKILLS.map((item) => item.name)).not.toContain("kilo-config")
    expect(strip(`${skill?.description} ${skill?.content}`)).not.toMatch(FOREIGN)
  })
})
