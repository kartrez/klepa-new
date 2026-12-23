import type { LanguageModelV3Middleware, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { recoveryFrame } from "./stream-recovery"

const notice =
  /^«[^»]+» завершила ответ, но не вернула текст\. Попробуйте переформулировать вопрос или выбрать другую модель\.$/

// Klepa can append a notice after a normal stop. Decide only when the final usage
// arrives and never replay a tool or turn an ordinary free answer into an error.
export function checkKlepaResponse() {
  let text: string | undefined = ""
  let output = false
  return new TransformStream<LanguageModelV3StreamPart, LanguageModelV3StreamPart>({
    transform(part, controller) {
      if (part.type === "raw" && recoveryFrame(part.rawValue) === "restart") text = ""
      if (part.type === "tool-call" || part.type === "tool-result" || part.type === "file") output = true
      if (part.type === "text-delta" && text !== undefined) {
        const next = (text + part.delta).trimStart()
        text = next.length <= 512 && (!next || next.startsWith("«")) ? next : undefined
      }
      if (part.type === "finish" && part.finishReason.unified === "stop" && !output && text !== undefined) {
        const usage = part.usage.raw
        if (usage?.cost === 0 && (usage.cost_byn ?? 0) === 0 && (!text.trim() || notice.test(text.trim()))) {
          throw new Error("Модель завершила ответ без текста. Результат не получен.")
        }
      }
      controller.enqueue(part)
    },
  })
}

export const klepaResponse: LanguageModelV3Middleware = {
  specificationVersion: "v3",
  async wrapStream({ doStream }) {
    const result = await doStream()
    return { ...result, stream: result.stream.pipeThrough(checkKlepaResponse()) }
  },
}
