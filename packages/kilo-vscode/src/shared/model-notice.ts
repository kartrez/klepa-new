export interface ModelNotice {
  id: string
  message: string
  modelId: string
  modelName: string
  isFree: boolean
  expiresAt: number
}

function line(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    Array.from(value).length <= 160 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  )
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function parseNotice(data: unknown): ModelNotice | undefined {
  if (!record(data) || !record(data.notice)) return undefined
  const { id, message, modelId, modelName, isFree, expiresAt } = data.notice
  if (!line(id) || !/^[a-f0-9-]{36}$/.test(id) || !line(message) || !line(modelName)) return undefined
  if (!line(modelId) || typeof isFree !== "boolean" || typeof expiresAt !== "string") return undefined
  const expiry = Date.parse(expiresAt)
  if (!(expiry > Date.now())) return undefined
  return { id, message, modelId, modelName, isFree, expiresAt: expiry }
}

export async function fetchNotice(base: string) {
  try {
    const response = await fetch(base + "klepa/model-notice", { signal: AbortSignal.timeout(5000), redirect: "error" })
    return response.ok ? parseNotice(await response.json()) : undefined
  } catch {
    // An unavailable announcement must not interrupt the chat.
    return undefined
  }
}

export function noticeAction(notice: ModelNotice) {
  return notice.isFree ? "Попробовать бесплатно" : "Выбрать модель"
}
