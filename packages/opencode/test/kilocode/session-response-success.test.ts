// kilocode_change - new file
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { Telemetry } from "@kilocode/kilo-telemetry"
import { KiloSessionProcessor } from "../../src/kilocode/session/processor"
import type { MessageV2 } from "../../src/session/message-v2"

afterEach(() => mock.restore())

function response(info = {}, parts: unknown[] = [{ type: "text", text: "response" }]) {
  return {
    info: {
      id: "msg_result",
      role: "assistant",
      parentID: "msg_turn",
      finish: "stop",
      time: { completed: 123 },
      ...info,
    },
    parts,
  } as MessageV2.WithParts
}

test("reports only the parent turn ID of a newly completed text response", () => {
  const capture = spyOn(Telemetry, "trackResponseSuccess").mockImplementation(() => {})
  KiloSessionProcessor.trackResponse(response(), "msg_result")
  expect(capture.mock.calls).toEqual([["msg_turn"]])
})

test("skips replay, failures, truncated output, tools, summaries and non-visible text", () => {
  const capture = spyOn(Telemetry, "trackResponseSuccess").mockImplementation(() => {})
  KiloSessionProcessor.trackResponse(response(), "msg_other")
  KiloSessionProcessor.trackResponse(response())
  for (const info of [
    { role: "user" },
    { finish: "tool-calls" },
    { finish: "length" },
    { finish: "error" },
    { finish: "unknown" },
    { summary: true },
    { error: { name: "MessageAbortedError" } },
    { time: {} },
  ]) {
    KiloSessionProcessor.trackResponse(response(info), "msg_result")
  }
  for (const parts of [
    [],
    [{ type: "tool" }, { type: "text", text: "intermediate" }],
    [{ type: "reasoning", text: "hidden" }],
    [{ type: "text", text: " " }],
    [{ type: "text", text: "notice", ignored: true }],
    [{ type: "text", text: "notice", synthetic: true }],
  ]) {
    KiloSessionProcessor.trackResponse(response({}, parts), "msg_result")
  }
  expect(capture).not.toHaveBeenCalled()
})

test("the prompt loop records the final answer only for the main session", async () => {
  const { Server } = await import("../../src/server/server")
  const { tmpdir } = await import("../fixture/fixture")
  const path = await import("node:path")
  const capture = spyOn(Telemetry, "trackResponseSuccess").mockImplementation(() => {})
  await using tmp = await tmpdir({ git: true })
  using llm = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      const chunks = [
        { choices: [{ index: 0, delta: { role: "assistant", content: "done" } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } },
      ]
      return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  await Bun.write(
    path.join(tmp.path, "kilo.json"),
    JSON.stringify({
      model: "fixture/model",
      small_model: "fixture/model",
      enabled_providers: ["fixture"],
      snapshot: false,
      provider: {
        fixture: {
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test-key", baseURL: `${llm.url}v1` },
          models: { model: { name: "Fixture", limit: { context: 100000, output: 1000 } } },
        },
      },
    }),
  )
  const server = await Server.listen({ hostname: "127.0.0.1", port: 0, mdns: false })
  async function post(url: string, data: object) {
    const response = await fetch(new URL(url, server.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-kilo-directory": tmp.path },
      body: JSON.stringify(data),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  try {
    const root = (await post("session", { title: "Main" })) as { id: string }
    const child = (await post("session", { parentID: root.id, title: "Child" })) as { id: string }
    for (const { id } of [child, root]) {
      const response = (await post(`session/${id}/message`, {
        parts: [{ type: "text", text: "Hello" }],
      })) as { info: { parentID: string; finish: string } }
      expect(response.info.finish).toBe("stop")
      expect(capture.mock.calls).toEqual(id === root.id ? [[response.info.parentID]] : [])
    }
  } finally {
    await server.stop(true)
  }
}, 30_000)
