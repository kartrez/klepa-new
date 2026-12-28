import { afterEach, describe, expect } from "bun:test"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { applyPatch } from "diff"
import { Effect, Schema } from "effect"
import path from "path"
import { Agent } from "@/agent/agent"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Format } from "@/format"
import { LSP } from "@/lsp/lsp"
import { MessageID, SessionID } from "@/session/schema"
import { EditTool } from "@/tool/edit"
import * as Tool from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { WriteTool } from "@/tool/write"
import { disposeAllInstances, TestInstance } from "../../fixture/fixture"
import { testEffect } from "../../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([LSP.node, FSUtil.node, Format.node, EventV2Bridge.node, Truncate.node, Agent.node]),
  ),
)

afterEach(async () => {
  await disposeAllInstances()
})

const Shown = Schema.Struct({ diff: Schema.String, filediff: Schema.Struct({ patch: Schema.String }) })

/** A tool context that approves every request and keeps what the user was shown. */
function approve() {
  const shown: Array<typeof Shown.Type> = []
  const ctx: Tool.Context = {
    sessionID: SessionID.make("ses_test-file-diff"),
    messageID: MessageID.make("msg_test-file-diff"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    ask: (request) =>
      Effect.sync(() => {
        shown.push(Schema.decodeUnknownSync(Shown)(request.metadata))
      }),
  }
  return { shown, ctx }
}

const place = Effect.fn("FileDiffTest.place")(function* (name: string, text: string) {
  const fs = yield* FSUtil.Service
  const { directory } = yield* TestInstance
  const file = path.join(directory, name)
  yield* fs.writeWithDirs(file, text)
  return file
})

const edit = Effect.fn("FileDiffTest.edit")(function* (args: Tool.InferParameters<typeof EditTool>) {
  const { shown, ctx } = approve()
  const tool = yield* EditTool.pipe(Effect.flatMap((info) => info.init()))
  const result = yield* tool.execute(args, ctx)
  const fs = yield* FSUtil.Service
  return { shown, diff: result.metadata.diff, text: yield* fs.readFileString(args.filePath) }
})

const write = Effect.fn("FileDiffTest.write")(function* (args: Tool.InferParameters<typeof WriteTool>) {
  const { shown, ctx } = approve()
  const tool = yield* WriteTool.pipe(Effect.flatMap((info) => info.init()))
  yield* tool.execute(args, ctx)
  const fs = yield* FSUtil.Service
  return { shown, text: yield* fs.readFileString(args.filePath) }
})

// Above the limit where the per-file patch is dropped, so only the plain diff can describe the change.
const large = "line\n".repeat(100_001)

const formatter = {
  upper: {
    extensions: [".upper"],
    command: [
      "node",
      "-e",
      "const fs = require('fs'); const file = process.argv[1]; fs.writeFileSync(file, fs.readFileSync(file, 'utf8').toUpperCase())",
      "$FILE",
    ],
  },
}

describe("edit diff", () => {
  it.instance("shows the same change before and after editing a file with Unix line endings", () =>
    Effect.gen(function* () {
      const before = "alpha\nbeta\ngamma\n"
      const file = yield* place("unix.txt", before)
      const result = yield* edit({ filePath: file, oldString: "beta", newString: "delta" })

      expect(result.text).toBe("alpha\ndelta\ngamma\n")
      expect(result.shown).toHaveLength(1)
      expect(result.shown[0].diff).toBe(result.diff)
      expect(applyPatch(before, result.diff)).toBe(result.text)
      expect(applyPatch(before, result.shown[0].filediff.patch)).toBe(result.text)
    }),
  )

  it.instance("keeps carriage returns out of the diff of a file with Windows line endings", () =>
    Effect.gen(function* () {
      const file = yield* place("windows.txt", "alpha\r\nbeta\r\ngamma\r\n")
      const result = yield* edit({ filePath: file, oldString: "beta", newString: "delta" })

      expect(result.text).toBe("alpha\r\ndelta\r\ngamma\r\n")
      expect(result.shown[0].diff).toBe(result.diff)
      expect(result.diff).not.toContain("\r")
      expect(applyPatch("alpha\nbeta\ngamma\n", result.diff)).toBe("alpha\ndelta\ngamma\n")
      expect(result.shown[0].filediff.patch).toContain("+delta\r\n")
    }),
  )

  it.instance(
    "describes what the formatter left on disk",
    () =>
      Effect.gen(function* () {
        const before = "ALPHA\nBETA\n"
        const file = yield* place("file.upper", before)
        const result = yield* edit({ filePath: file, oldString: "BETA", newString: "delta" })

        expect(result.text).toBe("ALPHA\nDELTA\n")
        expect(applyPatch(before, result.shown[0].diff)).toBe("ALPHA\ndelta\n")
        expect(applyPatch(before, result.diff)).toBe(result.text)
      }),
    { config: { formatter } },
  )

  it.instance("still describes a change in a file too large for a per-file patch", () =>
    Effect.gen(function* () {
      const file = yield* place("large.txt", "head\n" + large)
      const result = yield* edit({ filePath: file, oldString: "head", newString: "start" })

      expect(result.shown[0].filediff.patch).toBe("")
      expect(result.shown[0].diff).toBe(result.diff)
      expect(result.diff).toContain("-head\n+start\n")
    }),
  )
})

describe("write diff", () => {
  it.instance("shows the change for Unix and Windows line endings", () =>
    Effect.forEach(["\n", "\r\n"], (ending) =>
      Effect.gen(function* () {
        const before = ["alpha", "beta", "gamma", ""].join(ending)
        const after = ["alpha", "delta", "gamma", ""].join(ending)
        const file = yield* place("file.txt", before)
        const result = yield* write({ filePath: file, content: after })

        expect(result.text).toBe(after)
        expect(result.shown).toHaveLength(1)
        expect(applyPatch(before, result.shown[0].diff)).toBe(after)
        expect(applyPatch(before, result.shown[0].filediff.patch)).toBe(after)
      }),
    ),
  )

  it.instance("still describes a change in a file too large for a per-file patch", () =>
    Effect.gen(function* () {
      const file = yield* place("large.txt", "head\n" + large)
      const result = yield* write({ filePath: file, content: "start\n" + large })

      expect(result.shown[0].filediff.patch).toBe("")
      expect(result.shown[0].diff).toContain("-head\n+start\n")
    }),
  )
})
