import { rejects } from "node:assert/strict"
import { expect, test } from "bun:test"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { wrapLanguageModel } from "ai"
import { klepaResponse } from "@/kilocode/provider/klepa-response"

const notice =
  "«Kimi Code» завершила ответ, но не вернула текст. Попробуйте переформулировать вопрос или выбрать другую модель."

function chunk(delta: object, finish_reason: string | null = null) {
  return { id: "response", choices: [{ index: 0, delta, finish_reason }] }
}

async function stream(parts: object[], cost?: number) {
  const usage = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, cost, cost_byn: cost && cost * 3 }
  const frames = [...parts, { id: "chat-usage", choices: [], usage }]
  const body = frames.map((part) => "data: " + JSON.stringify(part) + "\n\n").join("") + "data: [DONE]\n\n"
  const sdk = createOpenAICompatible({
    name: "klepa",
    baseURL: "https://example.invalid",
    fetch: Object.assign(async () => new Response(body, { headers: { "Content-Type": "text/event-stream" } }), {
      preconnect: fetch.preconnect,
    }),
  })
  const model = wrapLanguageModel({ model: sdk.chatModel("test"), middleware: klepaResponse })
  const result = await model.doStream({ prompt: [] })
  const types = []
  for await (const part of result.stream) types.push(part.type)
  return types
}

test("a free stop followed by a split empty-answer notice is an error", async () => {
  const parts = [chunk({}, "stop"), chunk({ content: notice.slice(0, 5) }), chunk({ content: notice.slice(5) })]
  await rejects(stream(parts, 0), /без текста/)
  await rejects(stream([chunk({}, "stop")], 0), /без текста/)
  expect(await stream(parts, 0.001)).toContain("finish")
  expect(await stream(parts)).toContain("finish")
})

test("ordinary free replies and tool calls remain successful", async () => {
  for (const content of ["Готово", "«Цитата»", " ".repeat(600) + "OK", notice + " продолжение"]) {
    expect(await stream([chunk({ content }), chunk({}, "stop")], 0)).toContain("text-delta")
  }
  const call = { index: 0, id: "read1", type: "function", function: { name: "read", arguments: "{}" } }
  expect(await stream([chunk({ tool_calls: [call] }), chunk({}, "stop")], 0)).toContain("tool-call")
})
