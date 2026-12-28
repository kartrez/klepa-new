import { describe, expect } from "bun:test"
import { Database } from "@opencode-ai/core/database/database"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { Effect } from "effect"
import { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID, type SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { testEffect } from "../../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Session.node, MessageV2.node, SessionProjector.node])))

const model = { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test") }

const open = Effect.gen(function* () {
  const session = yield* Session.Service
  const info = yield* Effect.acquireRelease(session.create({}), (info) => session.remove(info.id).pipe(Effect.ignore))
  return info.id
})

const user = Effect.fn("HistoryBoundaryTest.user")(function* (sessionID: SessionID, text: string) {
  const session = yield* Session.Service
  const id = MessageID.ascending()
  yield* session.updateMessage({ id, sessionID, role: "user", time: { created: Date.now() }, agent: "test", model })
  yield* session.updatePart({ id: PartID.ascending(), sessionID, messageID: id, type: "text", text })
  return id
})

const chat = (sessionID: SessionID, count: number) =>
  Effect.forEach(Array.from({ length: count }), (_, index) => user(sessionID, `message ${index}`))

const compact = Effect.fn("HistoryBoundaryTest.compact")(function* (
  sessionID: SessionID,
  input?: { tail?: MessageID; error?: SessionV1.Assistant["error"] },
) {
  const session = yield* Session.Service
  const id = yield* user(sessionID, "compact")
  yield* session.updatePart({
    id: PartID.ascending(),
    sessionID,
    messageID: id,
    type: "compaction",
    auto: true,
    tail_start_id: input?.tail,
  })
  const summary = MessageID.ascending()
  yield* session.updateMessage({
    id: summary,
    sessionID,
    role: "assistant",
    time: { created: Date.now() },
    parentID: id,
    ...model,
    mode: "compaction",
    agent: "compaction",
    path: { cwd: "/", root: "/" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    summary: true,
    finish: "stop",
    error: input?.error,
  })
  return [id, summary]
})

/** Loads the model-facing history twice, with and without the early stop, and counts database reads of each. */
const load = Effect.fn("HistoryBoundaryTest.load")(function* (sessionID: SessionID) {
  const { db } = yield* Database.Service
  const selects = { count: 0 }
  const service = Database.Service.of({
    db: new Proxy(db, {
      get(target, key) {
        if (key === "select") selects.count++
        const value = Reflect.get(target, key)
        return typeof value === "function" ? value.bind(target) : value
      },
    }),
  })
  const history = yield* MessageV2.filterCompactedEffect(sessionID).pipe(
    Effect.provideService(Database.Service, service),
  )
  const reads = selects.count
  const all = yield* MessageV2.stream(sessionID).pipe(Effect.provideService(Database.Service, service))
  return { history, full: MessageV2.filterCompacted(all), reads, fullReads: selects.count - reads }
})

const ids = (messages: SessionV1.WithParts[]) => messages.map((message) => message.info.id)

describe("history reading stops at the compaction boundary", () => {
  it.instance("does not read pages older than a completed compaction", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      yield* chat(sessionID, 120)
      const boundary = yield* compact(sessionID)
      const recent = yield* chat(sessionID, 3)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual([...boundary, ...recent])
      expect(result.history).toEqual(result.full)
      expect(result.reads).toBeLessThan(result.fullReads)
    }),
  )

  it.instance("keeps a retained tail that starts on an older page", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      const old = yield* chat(sessionID, 160)
      const boundary = yield* compact(sessionID, { tail: old[90] })
      const recent = yield* chat(sessionID, 3)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual([...boundary, ...old.slice(90), ...recent])
      expect(result.history).toEqual(result.full)
      expect(result.reads).toBeLessThan(result.fullReads)
    }),
  )

  it.instance("stops at the latest of several compactions", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      yield* chat(sessionID, 60)
      yield* compact(sessionID)
      yield* chat(sessionID, 60)
      const boundary = yield* compact(sessionID)
      const recent = yield* chat(sessionID, 3)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual([...boundary, ...recent])
      expect(result.history).toEqual(result.full)
      expect(result.reads).toBeLessThan(result.fullReads)
    }),
  )

  it.instance("reads the whole conversation when the compaction failed", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      const old = yield* chat(sessionID, 120)
      const boundary = yield* compact(sessionID, {
        error: new MessageV2.AbortedError({ message: "stopped" }).toObject(),
      })
      const recent = yield* chat(sessionID, 3)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual([...old, ...boundary, ...recent])
      expect(result.history).toEqual(result.full)
    }),
  )

  it.instance("reads the whole conversation when the retained tail was removed", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      const old = yield* chat(sessionID, 120)
      const boundary = yield* compact(sessionID, { tail: MessageID.ascending() })
      const recent = yield* chat(sessionID, 3)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual([...old, ...boundary, ...recent])
      expect(result.history).toEqual(result.full)
    }),
  )

  it.instance("reads the whole conversation when it was never compacted", () =>
    Effect.gen(function* () {
      const sessionID = yield* open
      const old = yield* chat(sessionID, 120)

      const result = yield* load(sessionID)
      expect(ids(result.history)).toEqual(old)
      expect(result.history).toEqual(result.full)
    }),
  )
})
