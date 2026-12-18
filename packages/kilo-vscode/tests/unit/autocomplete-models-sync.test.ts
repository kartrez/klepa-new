import { describe, it, expect } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { AUTOCOMPLETE_MODELS } from "../../src/shared/autocomplete-models"
import {
  AUTOCOMPLETE_SELECTOR_MODELS,
  getAutocompleteSelection,
} from "../../webview-ui/src/components/settings/autocomplete-model-selector"

describe("Klepa autocomplete model settings", () => {
  it("provides unique selector values and non-empty labels for every model", () => {
    const ids = AUTOCOMPLETE_SELECTOR_MODELS.map((item) => [item.providerID, item.id].join("/"))
    expect(new Set(ids).size).toBe(AUTOCOMPLETE_MODELS.length)
    for (const model of AUTOCOMPLETE_SELECTOR_MODELS) {
      expect(model.name.trim()).not.toBe("")
      expect(model.providerName.trim()).not.toBe("")
    }
  })

  it("round-trips each selection without switching providers", () => {
    for (const { id, providerID } of AUTOCOMPLETE_SELECTOR_MODELS) {
      expect(getAutocompleteSelection(providerID, id)).toEqual({ providerID, modelID: id })
    }
  })

  it("leaves the selection unset and does not expose a duplicate VS Code setting", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8"))
    expect(pkg.contributes.configuration.properties["kilo-code.new.autocomplete.model"]).toBeUndefined()
    expect(getAutocompleteSelection()).toBeNull()
  })
})
