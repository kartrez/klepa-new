import { expect, test } from "bun:test"
import { defaultModelIDs } from "../../src/provider/provider"

test("Klepa prefers Astra, falls back to Auto and leaves other providers alone", () => {
  const astra = { id: "openai/gpt-astra-latest" }
  const auto = { id: "klepa/auto" }
  const other = { id: "gpt-5" }
  const models = { [other.id]: other, [auto.id]: auto, [astra.id]: astra }
  expect(defaultModelIDs({ klepa: { models }, custom: { models } })).toEqual({ klepa: astra.id, custom: other.id })
  expect(defaultModelIDs({ klepa: { models: { [other.id]: other, [auto.id]: auto } } }).klepa).toBe(auto.id)
  expect(defaultModelIDs({ klepa: { models: { [other.id]: other } } }).klepa).toBe(other.id)
})
