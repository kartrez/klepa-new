import { createHash } from "node:crypto"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { APICallError } from "ai"
import { Effect, Schema } from "effect"
import type { Auth } from "@/auth"
import type { MessageV2 } from "@/session/message-v2"
import { isRecord } from "@/util/record"
import { GPT_CHAT_BY_API_BASE, GPT_CHAT_BY_PROVIDER_ID, isKlepaProvider, KLEPA_TRAFFIC_SOURCE } from "./gpt-chat-by"

export const Mode = Schema.Literals(["subscription", "balance"])
export type Mode = typeof Mode.Type
export type Turn = { mode: Mode; account?: string }
export const autoModel = "klepa/auto"
const endpoint = new URL("chat/completions", GPT_CHAT_BY_API_BASE).href

export function embedded() {
  return process.env.KILO_PLATFORM === "vscode" && process.env.KILO_APP_NAME === "klepa-vscode"
}

export function credential(auth: Pick<Auth.Interface, "get">) {
  return Effect.gen(function* () {
    const info = (yield* auth.get(GPT_CHAT_BY_PROVIDER_ID)) ?? (yield* auth.get("gpt-chat-by"))
    return info?.type === "api" && /^[^\s,]+$/.test(info.key) ? info.key : undefined
  })
}

function digest(key: string) {
  return createHash("sha256").update(key).digest("hex")
}

export function verify(turn: Turn, session: string, key: string | undefined) {
  if (!key || (turn.mode === "subscription" && digest(`klepa-billing:${session}:${key}`) !== turn.account)) {
    throw accountError()
  }
  return key
}

export function childAccount(turn: Turn, session: string, key: string | undefined) {
  return digest(verify(turn, session, key))
}

export function bind(
  mode: Mode | undefined,
  provider: string,
  session: string,
  key?: string,
  expected?: string,
): Turn | undefined {
  if (!mode || !embedded()) return
  if (!isKlepaProvider(provider)) {
    if (mode === "subscription")
      throw localError("klepa_subscription_transport_unavailable", "Subscription requires the Klepa chat provider.")
    return
  }
  if (mode === "balance") return { mode }
  if (!key || (expected !== undefined && expected !== digest(key))) throw accountError()
  return { mode, account: digest(`klepa-billing:${session}:${key}`) }
}

export function fromParts(parts: readonly MessageV2.Part[]): Turn | undefined {
  for (const part of parts) {
    if (part.type !== "text" || !part.ignored) continue
    const marker = part.metadata?.klepaBillingTurn
    if (!isRecord(marker) || (marker.mode !== "subscription" && marker.mode !== "balance")) continue
    return { mode: marker.mode, account: typeof marker.account === "string" ? marker.account : undefined }
  }
}

export function marker(turn: Turn) {
  return { type: "text" as const, text: "", ignored: true, synthetic: true, metadata: { klepaBillingTurn: turn } }
}

function localError(code: string, message: string) {
  return new BillingError({ code, message })
}

function accountError() {
  return localError(
    "klepa_subscription_account_changed",
    "The Klepa account changed or is signed out. Sign in with the same account before continuing.",
  )
}

export function language(input: {
  turn: Turn
  session: string
  provider: string
  model: string
  readKey: () => Promise<string | undefined>
  fetch?: (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>
}) {
  const { turn } = input
  if (!embedded() || !isKlepaProvider(input.provider)) {
    throw localError(
      "klepa_subscription_transport_unavailable",
      "Klepa billing is unavailable for this chat transport.",
    )
  }
  const model = turn.mode === "subscription" ? autoModel : input.model
  return createOpenAICompatible({
    name: input.provider,
    baseURL: GPT_CHAT_BY_API_BASE,
    includeUsage: true,
    transformRequestBody: (body) => ({ ...body, model, billing_mode: turn.mode, sessionId: input.session }),
    fetch: (async (url, init) => {
      if (String(url) !== endpoint || init?.method !== "POST" || typeof init.body !== "string") {
        throw localError(
          "klepa_subscription_transport_unavailable",
          "Klepa billing requires the authenticated chat endpoint.",
        )
      }
      const body = JSON.parse(init.body)
      if (
        body.billing_mode !== turn.mode ||
        body.model !== model ||
        body.sessionId !== input.session ||
        body.stream !== true
      ) {
        throw localError(
          "klepa_subscription_transport_unavailable",
          "The Klepa chat request is missing its billing mode.",
        )
      }
      const key = verify(turn, input.session, await input.readKey())
      const headers = new Headers(init.headers)
      headers.set("Authorization", `Bearer ${key}`)
      headers.set("X-Traffic-Source", KLEPA_TRAFFIC_SOURCE)
      headers.delete("X-OpenRouter-Key")
      headers.delete("X-Billing-Mode")
      return (input.fetch ?? globalThis.fetch)(url, { ...init, headers, redirect: "error" })
    }) as typeof globalThis.fetch,
  }).chatModel(model)
}

const Confirmation = Schema.Struct({
  mode: Schema.Literal("subscription"),
  tier: Schema.Literals(["S", "M", "L"]),
  servedModel: Schema.NonEmptyString,
  route: Schema.Literals(["gateway", "openrouter_emergency"]),
  provider: Schema.NonEmptyString,
  borderline: Schema.Boolean,
})
const decodeConfirmation = Schema.decodeUnknownOption(Confirmation)

export function confirmation(value: unknown) {
  if (!isRecord(value)) return
  const result = decodeConfirmation(value.autoSubscription)
  if (result._tag === "Some") return result.value
}

export function costByn(value: unknown) {
  if (!isRecord(value) || !isRecord(value.usage)) return
  const cost = value.usage.cost_byn
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) return cost
}

export function unconfirmed() {
  return localError(
    "klepa_subscription_unconfirmed",
    "The gateway did not confirm subscription billing for this response.",
  )
}

export class BillingError extends Error {
  constructor(
    readonly payload: Record<string, unknown>,
    readonly status?: number,
    readonly headers?: Record<string, string>,
  ) {
    super(typeof payload.message === "string" ? payload.message : "Klepa chat request failed.")
  }

  get metadata() {
    return Object.fromEntries(
      Object.entries(this.payload)
        .filter((entry) => ["string", "number", "boolean"].includes(typeof entry[1]))
        .map(([key, value]) => [key, String(value)]),
    )
  }
}

export function streamError(value: unknown) {
  if (!isRecord(value) || !isRecord(value.error)) return
  const { payload, ...error } = value.error
  return new BillingError(
    { ...error, ...(isRecord(payload) ? payload : {}) },
    typeof error.status === "number" ? error.status : undefined,
  )
}

export function httpError(value: unknown) {
  if (value instanceof BillingError) return value
  if (!APICallError.isInstance(value)) return
  try {
    const body: unknown = value.responseBody ? JSON.parse(value.responseBody) : value.data
    if (isRecord(body)) {
      const payload = isRecord(body.error) ? body.error : body
      return new BillingError({ message: value.message, ...payload }, value.statusCode, value.responseHeaders)
    }
  } catch {
    // The failed response may be an HTML proxy error.
  }
  return new BillingError({ message: value.message }, value.statusCode, value.responseHeaders)
}
