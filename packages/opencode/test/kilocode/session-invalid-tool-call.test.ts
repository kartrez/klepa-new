import { expect, test } from "bun:test"
import { streamText, tool } from "ai"
import { MockLanguageModelV3, simulateReadableStream } from "ai/test"
import { Effect } from "effect"
import z from "zod"
import { InvalidToolCallError } from "../../src/kilocode/session/invalid-tool-call"
import { LLMAISDK } from "../../src/session/llm/ai-sdk"
import { errorMessage } from "../../src/util/error"

// Прогоняет настоящий streamText: пометку `invalid` ставит сама библиотека, и её смена сломает счётчик молча.
async function failure(name: string, input: string) {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  }
  const result = streamText({
    model: new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: "call", toolName: name, input },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
          ],
        }),
      }),
    }),
    prompt: "test",
    tools: {
      read: tool({
        inputSchema: z.object({ filePath: z.string() }),
        execute: async (): Promise<string> => {
          throw new Error("file not found")
        },
      }),
    },
  })
  const state = LLMAISDK.adapterState()
  const events = []
  for await (const event of result.fullStream) {
    events.push(...(await Effect.runPromise(LLMAISDK.toLLMEvents(state, event))))
  }
  expect(state.invalidTools.size).toBe(0)
  return events.find((event) => event.type === "tool-error")
}

test("marks an unknown tool as an invalid call and keeps the text for the model", async () => {
  const event = await failure("missing", "{}")
  expect(event?.error).toBeInstanceOf(InvalidToolCallError)
  expect(errorMessage(event?.error)).toContain("unavailable tool 'missing'")
})

test("marks unreadable JSON arguments as an invalid call", async () => {
  const event = await failure("read", '{"filePath": ')
  expect(event?.error).toBeInstanceOf(InvalidToolCallError)
  expect(errorMessage(event?.error)).toContain("Invalid input for tool read")
})

test("keeps a failure inside the tool as an ordinary error", async () => {
  const event = await failure("read", '{"filePath": "a.ts"}')
  expect(event?.error).toBeInstanceOf(Error)
  expect(event?.error).not.toBeInstanceOf(InvalidToolCallError)
})
