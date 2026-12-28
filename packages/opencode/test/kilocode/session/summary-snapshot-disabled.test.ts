import { describe, expect, test } from "bun:test"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Effect, Layer } from "effect"
import { Config } from "@/config/config"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionSummary } from "@/session/summary"
import { TestConfig } from "../../fixture/config"

const sessionID = SessionID.make("ses_test-summary-snapshot")
const messageID = MessageID.make("msg_test-summary-snapshot")

/** Summarizes a turn with snapshots switched on or off and returns the sessions whose history was read. */
async function summarize(snapshot: boolean) {
  const reads: SessionID[] = []
  const layer = LayerNode.compile(SessionSummary.node, [
    [Config.node, TestConfig.layer({ get: () => Effect.succeed({ snapshot }) })],
    [
      Session.node,
      Layer.mock(Session.Service)({
        messages: (input) =>
          Effect.sync(() => {
            reads.push(input.sessionID)
            return []
          }),
      }),
    ],
  ])
  await Effect.runPromise(
    SessionSummary.Service.use((summary) => summary.summarize({ sessionID, messageID })).pipe(Effect.provide(layer)),
  )
  return reads
}

describe("session summary with snapshots switched off", () => {
  test("does not read the conversation", async () => {
    expect(await summarize(false)).toEqual([])
  })

  test("still reads the conversation when snapshots are on", async () => {
    expect(await summarize(true)).toEqual([sessionID])
  })
})
