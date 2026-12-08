import { isRecord } from "@/util/record"

export class ProviderIdleTimeout extends Error {
  static readonly code = "upstream_idle_timeout"
  constructor() {
    super("Поставщик модели перестал передавать ответ.")
  }
}

export function recoveryFrame(raw: unknown) {
  if (!isRecord(raw)) return
  if (
    raw.id === "stream-restart" &&
    raw.object === "chat.completion.chunk" &&
    raw.streamRestart === true &&
    Array.isArray(raw.choices) &&
    raw.choices.length === 0
  )
    return "restart"
  if (isRecord(raw.error) && raw.error.code === ProviderIdleTimeout.code && raw.error.status === 504) return "timeout"
}
