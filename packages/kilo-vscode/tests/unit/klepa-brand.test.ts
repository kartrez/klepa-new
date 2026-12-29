import { describe, expect, it } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import manifest from "../../package.json"
import { configFeatures } from "../../src/features"
import { brandText, klepaBrandPlugin } from "../../script/klepa-brand"

const root = join(import.meta.dir, "../..")
const dirs = [
  "webview-ui/src/i18n",
  "webview-ui/agent-manager/i18n",
  "src/services/i18n",
  "src/services/cli-backend/i18n",
  "../ui/src/i18n",
  "../kilo-i18n/src",
]
const files = dirs.flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => join(root, dir, file)),
)

function filter() {
  const seen: RegExp[] = []
  klepaBrandPlugin.setup({ onLoad: (opts: { filter: RegExp }) => seen.push(opts.filter) } as never)
  return seen[0]!
}

describe("Klepa names in the bundles", () => {
  it("renames the product and keeps paths and dictionary keys", () => {
    expect(brandText(`"a.aboutKiloCode.x": "Kilo Code reads .kilo/ and Kilo's kilo.json"`)).toBe(
      `"a.aboutKiloCode.x": "Klepa AI reads .kilo/ and Klepa AI's kilo.json"`,
    )
    expect(brandText("Kilo-Agenten, Kiloで修正")).toBe("Klepa-Agenten, Klepa AIで修正")
  })

  it("covers every dictionary and leaves no Kilo name or kilo.ai link in them", () => {
    const pattern = filter()
    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((file) => !pattern.test(file))).toEqual([])
    const left = files.flatMap((file) =>
      [...brandText(readFileSync(file, "utf8")).matchAll(/^\s*"[^"]+":.*?(\bKilo|kilo\.ai|Kilo-Org).*$/gm)].map(
        (hit) => `${file}: ${hit[0].trim()}`,
      ),
    )
    expect(left).toEqual([])
  })
})

describe("Kilo catalog", () => {
  it("has no entry points", () => {
    expect(configFeatures().marketplace).toBe(false)
    expect(JSON.stringify(manifest.contributes).toLowerCase()).not.toContain("marketplace")
  })
})
