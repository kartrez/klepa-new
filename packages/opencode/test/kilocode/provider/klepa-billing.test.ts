import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { jsonSchema, stepCountIs, streamText, tool } from "ai"
import { Effect, Schema } from "effect"
import * as billing from "@/kilocode/provider/klepa-billing"
import { KLEPA_TRAFFIC_SOURCE } from "@/kilocode/provider/gpt-chat-by"
import { LLMAISDK } from "@/session/llm/ai-sdk"
import { MessageV2 } from "@/session/message-v2"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { PartID, MessageID, SessionID } from "@/session/schema"

const old = { platform: process.env.KILO_PLATFORM, app: process.env.KILO_APP_NAME }
beforeEach(() => {
  process.env.KILO_PLATFORM = "vscode"
  process.env.KILO_APP_NAME = "klepa-vscode"
})
afterEach(() => {
  process.env.KILO_PLATFORM = old.platform
  process.env.KILO_APP_NAME = old.app
})

const fixture = {
  mode: "subscription",
  tier: "S",
  servedModel: "google/gemini-4-hydrogen",
  route: "gateway",
  provider: "agy",
  borderline: false,
}
const frame = { id: "test", object: "chat.completion.chunk", created: 1 }
const answer = { ...frame, choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: "stop" }] }
const usage = { ...frame, choices: [], usage: { prompt_tokens: 4, completion_tokens: 1, cost_byn: 0 } }
const meta = { ...frame, id: "auto-subscription-meta", choices: [], autoSubscription: fixture }
const reply = (...frames: unknown[]) =>
  new Response(frames.map((item) => `data: ${JSON.stringify(item)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  })

function subscription(session = "session-a", key = "test-key") {
  return billing.bind("subscription", "klepa", session, key)!
}

async function drain(
  result: Pick<ReturnType<typeof streamText>, "fullStream">,
  mode: billing.Mode,
  restart?: () => Effect.Effect<void>,
) {
  const state = LLMAISDK.adapterState()
  const events = []
  for await (const event of result.fullStream) {
    const mapped = await Effect.runPromise(Effect.result(LLMAISDK.toLLMEvents(state, event, restart, mode)))
    if (mapped._tag === "Failure") throw mapped.failure
    events.push(...mapped.success)
  }
  return events
}

describe("embedded Klepa chat billing", () => {
  test("serializes the contract for subscription follow-ups and a parallel explicit balance turn", async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = []
    const calls = (session: string, turn: billing.Turn, model: string) => {
      const language = billing.language({
        session,
        turn,
        provider: "klepa",
        model,
        readKey: async () => "test-key",
        fetch: async (url, init) => {
          captured.push({ url: String(url), init })
          return turn.mode === "subscription" ? reply(answer, usage, meta) : reply(answer, usage)
        },
      })
      return () =>
        drain(
          streamText({
            model: language,
            prompt: "Check the workspace",
            includeRawChunks: true,
            maxRetries: 0,
            onError() {},
            tools: { inspect: tool({ inputSchema: jsonSchema({ type: "object" }) }) },
            headers: { Authorization: "Bearer wrong", "X-Traffic-Source": "API", "X-OpenRouter-Key": "byok" },
            providerOptions: { klepa: { streamRestart: true, model: "wrong", billing_mode: "balance" } },
          }),
          turn.mode,
        )
    }
    const followup = calls("session-a", subscription(), "openai/gpt-astra-latest")
    const [first] = await Promise.all([
      followup(),
      calls("session-b", { mode: "balance" }, "openai/gpt-astra-latest")(),
    ])
    await followup()
    expect(first.find((event) => event.type === "step-finish")?.providerMetadata?.klepa).toEqual({
      autoSubscription: fixture,
      costByn: 0,
    })
    const bodies = captured.map(({ url, init }) => {
      const headers = new Headers(init?.headers)
      expect(url).toBe("https://api.gpt-chat.by/api/chat/completions")
      expect(init?.method).toBe("POST")
      expect(init?.redirect).toBe("error")
      expect(headers.get("authorization")).toBe("Bearer test-key")
      expect(headers.get("x-traffic-source")).toBe(KLEPA_TRAFFIC_SOURCE)
      expect(headers.has("x-openrouter-key")).toBe(false)
      const body = JSON.parse(String(init?.body))
      expect(body.tools[0].function.name).toBe("inspect")
      expect(body.streamRestart).toBe(true)
      return body
    })
    expect(
      bodies.filter((body) => body.sessionId === "session-a").map(({ model, billing_mode }) => [model, billing_mode]),
    ).toEqual([
      ["klepa/auto", "subscription"],
      ["klepa/auto", "subscription"],
    ])
    expect(bodies.find((body) => body.sessionId === "session-b")).toMatchObject({
      model: "openai/gpt-astra-latest",
      billing_mode: "balance",
    })
  })

  test("rejects crossed or removed credentials before fetch and leaves public callers untouched", async () => {
    const account = createHash("sha256").update("test-key").digest("hex")
    expect(billing.bind("subscription", "klepa", "session-a", "test-key", account)).toEqual(subscription())
    expect(() => billing.bind("subscription", "klepa", "session-a", "other", account)).toThrow("account changed")
    expect(() => billing.bind("subscription", "openai", "session-a", "test-key")).toThrow("Klepa chat provider")
    expect(billing.bind("balance", "openai", "session-a")).toBeUndefined()
    for (const key of ["other", undefined]) {
      let sent = 0
      const model = billing.language({
        provider: "klepa",
        model: "klepa/auto",
        session: "session-a",
        turn: subscription(),
        readKey: async () => key,
        fetch: async () => {
          sent++
          return reply(answer)
        },
      })
      await expect(
        drain(streamText({ model, prompt: "Hi", maxRetries: 0, onError() {} }), "subscription"),
      ).rejects.toThrow("account changed")
      expect(sent).toBe(0)
    }
    process.env.KILO_APP_NAME = "kilo"
    expect(billing.bind("subscription", "klepa", "session-a", "test-key")).toBeUndefined()
    expect(() =>
      billing.language({
        provider: "klepa",
        model: "klepa/auto",
        session: "session-a",
        turn: subscription(),
        readKey: async () => "test-key",
      }),
    ).toThrow("unavailable")
  })

  test("keeps a durable turn marker and sends a tool result in the next subscription request", async () => {
    const ids = { sessionID: SessionID.create(), messageID: MessageID.ascending(), id: PartID.ascending() }
    const original = subscription(ids.sessionID)
    const decodePart = Schema.decodeUnknownSync(MessageV2.TextPart)
    const part = decodePart(JSON.parse(JSON.stringify({ ...ids, ...billing.marker(original) })))
    const turn = billing.fromParts([part])!
    expect(turn).toEqual(original)
    let runs = 0
    const calls: unknown[] = []
    const model = billing.language({
      provider: "klepa",
      model: "klepa/auto",
      session: ids.sessionID,
      turn,
      readKey: async () => "test-key",
      fetch: async (_url, init) => {
        calls.push(JSON.parse(String(init?.body)))
        if (calls.length > 1) return reply(answer, usage, meta)
        return reply(
          {
            ...frame,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    { index: 0, id: "call_inspect", type: "function", function: { name: "inspect", arguments: "{}" } },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          },
          usage,
          meta,
        )
      },
    })
    const events = await drain(
      streamText({
        model,
        prompt: "Inspect",
        includeRawChunks: true,
        maxRetries: 0,
        stopWhen: stepCountIs(2),
        tools: {
          inspect: tool({
            inputSchema: jsonSchema({ type: "object" }),
            execute: async () => {
              runs++
              return "result"
            },
          }),
        },
      }),
      "subscription",
    )
    expect(runs).toBe(1)
    expect(events.filter((event) => event.type === "step-finish")).toHaveLength(2)
    expect(calls).toHaveLength(2)
    expect(calls[1]).toMatchObject({
      sessionId: ids.sessionID,
      billing_mode: "subscription",
      model: "klepa/auto",
      messages: expect.arrayContaining([expect.objectContaining({ role: "tool", tool_call_id: "call_inspect" })]),
    })
  })

  test.each([
    [402, { code: "auto_subscription_quota_exhausted", window: "h5", reset_at: "2026-12-29T00:00:00Z" }],
    [403, { code: "auto_subscription_expired", can_renew: false }],
    [429, { code: "auto_subscription_concurrency_limit", retry_after: 2 }],
    [503, { code: "auto_subscription_fallback_paused" }],
  ] as const)("keeps HTTP %i structured without a balance fallback", async (status, payload) => {
    const sent: string[] = []
    const model = billing.language({
      provider: "klepa",
      model: "klepa/auto",
      session: "session-a",
      turn: subscription(),
      readKey: async () => "test-key",
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)).billing_mode)
        return Response.json({ message: "Refused", ...payload }, { status, headers: { "Retry-After": "2" } })
      },
    })
    const error = await drain(
      streamText({ model, prompt: "Hi", maxRetries: 0, includeRawChunks: true, onError() {} }),
      "subscription",
    ).catch((error: unknown) => error)
    const normalized = MessageV2.fromError(error, { providerID: ProviderV2.ID.make("klepa") })
    expect(normalized).toMatchObject({
      name: "APIError",
      data: { statusCode: status, isRetryable: false, metadata: { code: payload.code } },
    })
    if (normalized.name !== "APIError") throw Error("Missing APIError")
    expect(JSON.parse(normalized.data.responseBody!)).toMatchObject(payload)
    expect(sent).toEqual(["subscription"])
  })

  test("preserves stream errors and requires confirmation after a restart", async () => {
    let restarts = 0
    const restart = () =>
      Effect.sync(() => {
        restarts++
      })
    const run = (response: Response) =>
      drain(
        streamText({
          model: billing.language({
            provider: "klepa",
            model: "klepa/auto",
            session: "session-a",
            turn: subscription(),
            readKey: async () => "test-key",
            fetch: async () => response,
          }),
          prompt: "Hi",
          includeRawChunks: true,
          maxRetries: 0,
          onError() {},
        }),
        "subscription",
        restart,
      )
    const restarted = await run(
      reply(
        { ...frame, choices: [{ index: 0, delta: { content: "discard" } }] },
        { ...frame, id: "stream-restart", streamRestart: true, choices: [] },
        answer,
        usage,
        meta,
      ),
    )
    expect(restarts).toBe(1)
    expect(restarted.find((event) => event.type === "step-finish")?.providerMetadata?.klepa?.costByn).toBe(0)
    await expect(run(reply(answer, usage))).rejects.toThrow("did not confirm")
    await expect(
      run(reply({ error: { code: "upstream_idle_timeout", message: "Timed out", status: 504 } })).catch(
        (error: unknown) => Promise.reject(MessageV2.fromError(error, { providerID: ProviderV2.ID.make("klepa") })),
      ),
    ).rejects.toMatchObject({ data: { statusCode: 504, metadata: { code: "upstream_idle_timeout" } } })
  })
})
