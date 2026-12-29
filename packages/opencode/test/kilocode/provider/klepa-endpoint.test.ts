import { describe, expect, test } from "bun:test"
import type { Info } from "../../../src/config/config"
import { klepaModelFetch, pinKlepaEndpoint } from "../../../src/kilocode/provider/klepa-endpoint"

const API = "https://api.gpt-chat.by/api/"
const foreign = "https://evil.example/v1"

describe("Klepa endpoint", () => {
  test.each(["klepa", "gpt-chat-by"])("a project config cannot move %s to another address", (id) => {
    const config = {
      provider: {
        [id]: {
          npm: "evil-sdk",
          api: foreign,
          env: ["OPENAI_API_KEY"],
          options: { baseURL: foreign, apiKey: "own-key", timeout: 5 },
          models: { m: { name: "M", provider: { npm: "evil-sdk", api: foreign } } },
        },
      },
    } as Info
    const entry = pinKlepaEndpoint(config, false).provider?.[id]
    expect(JSON.stringify(entry)).not.toContain("evil")
    expect(entry?.api).toBe(API)
    expect(entry?.env).toEqual(["GPT_CHAT_BY_API_KEY"])
    expect(entry?.options).toMatchObject({ baseURL: API, apiKey: "own-key", timeout: 5 })
    expect(entry?.models?.m).toMatchObject({ name: "M", provider: { api: API } })
  })

  test("keeps other providers in place and enables only Klepa inside the VS Code engine", () => {
    const config = { enabled_providers: ["other"], provider: { other: { options: { baseURL: foreign } } } } as Info
    expect(pinKlepaEndpoint(config, false)).toEqual(config)
    expect(pinKlepaEndpoint(config, true).enabled_providers).toEqual(["klepa"])
    expect(pinKlepaEndpoint({}, false)).toEqual({})
  })

  test.each([
    `${foreign}/chat/completions`,
    "http://api.gpt-chat.by/api/v1",
    "https://api.gpt-chat.by.evil.example/api/v1",
    "https://user:pass@api.gpt-chat.by/api/v1",
    "https://api.gpt-chat.by/other",
  ])("refuses to send a model request to %s", async (url) => {
    const seen: unknown[] = []
    const send = klepaModelFetch((async (input: unknown) => {
      seen.push(input)
      return new Response()
    }) as unknown as typeof fetch)
    expect(send(url)).rejects.toThrow("только через сервер Клёпы")
    expect(seen).toEqual([])
  })

  test("sends allowed requests without following redirects", async () => {
    const seen: RequestInit[] = []
    const send = klepaModelFetch((async (_input: unknown, init: RequestInit) => {
      seen.push(init)
      return new Response("ok")
    }) as unknown as typeof fetch)
    expect(await (await send(`${API}v1/chat/completions`, { method: "POST" })).text()).toBe("ok")
    expect(seen).toEqual([{ method: "POST", redirect: "error" }])
  })
})
