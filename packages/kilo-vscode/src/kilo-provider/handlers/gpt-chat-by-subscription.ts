import { GPT_CHAT_BY_API_BASE, GPT_CHAT_BY_AUTH_URL } from "../../shared/gpt-chat-by"
import type { KlepaSubscriptionStatus } from "../../shared/klepa-subscription"

export const KLEPA_SUBSCRIPTION_BILLING_URL = new URL("/billing/", GPT_CHAT_BY_AUTH_URL).href

const signedOut: KlepaSubscriptionStatus = { status: "signed-out" }
const unavailable: KlepaSubscriptionStatus = { status: "unavailable" }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid subscription status")
  return value as Record<string, unknown>
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
}

function parseWindow(value: unknown) {
  const { remaining_percent, reset_at } = object(value)
  if (
    typeof remaining_percent !== "number" ||
    !Number.isFinite(remaining_percent) ||
    (reset_at !== null && !isDate(reset_at))
  ) {
    throw new Error("Invalid subscription window")
  }
  return { remainingPercent: remaining_percent, resetAt: reset_at }
}

export async function fetchKlepaSubscription(token: string, transport: typeof fetch = fetch) {
  const res = await transport(new URL("auto-subscriptions/plans", GPT_CHAT_BY_API_BASE), {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error("Subscription status request failed")
  const { enabled, can_purchase, can_renew, can_upgrade, can_request, user_state } = object(await res.json())
  if (
    typeof enabled !== "boolean" ||
    typeof can_purchase !== "boolean" ||
    typeof can_renew !== "boolean" ||
    typeof can_upgrade !== "boolean" ||
    typeof can_request !== "boolean"
  ) {
    throw new Error("Invalid subscription availability")
  }

  let userState: Extract<KlepaSubscriptionStatus, { status: "ready" }>["userState"] = null
  if (user_state !== null) {
    const { is_active, plan_name, expired_at, windows } = object(user_state)
    if (typeof is_active !== "boolean" || typeof plan_name !== "string" || !isDate(expired_at)) {
      throw new Error("Invalid subscription user state")
    }
    const { h5, d7, d30 } = object(windows)
    userState = {
      isActive: is_active,
      planName: plan_name,
      expiredAt: expired_at,
      windows: { h5: parseWindow(h5), d7: parseWindow(d7), d30: parseWindow(d30) },
    }
  }

  return {
    status: "ready",
    enabled,
    canPurchase: can_purchase,
    canRenew: can_renew,
    canUpgrade: can_upgrade,
    canRequest: can_request,
    userState,
  } satisfies KlepaSubscriptionStatus
}

// Every panel owns its displayed snapshot, but panels in the same account scope share a pending GET.
const reads = new Map<number, Map<string, ReturnType<typeof fetchKlepaSubscription>>>()

function readSubscription(scope: number, token: string) {
  const scoped = reads.get(scope) ?? new Map<string, ReturnType<typeof fetchKlepaSubscription>>()
  const pending = scoped.get(token)
  if (pending) return pending
  const request = fetchKlepaSubscription(token).finally(() => {
    scoped.delete(token)
    if (scoped.size === 0) reads.delete(scope)
  })
  scoped.set(token, request)
  reads.set(scope, scoped)
  return request
}

export class KlepaSubscriptionReader {
  private current: KlepaSubscriptionStatus = signedOut
  private pending?: Promise<KlepaSubscriptionStatus>
  private verifiedToken?: string

  constructor(private readonly publish: (value: KlepaSubscriptionStatus) => void) {}

  get() {
    return this.current
  }

  getActiveToken() {
    return this.current.status === "ready" && this.current.userState?.isActive ? this.verifiedToken : undefined
  }

  private set(value: KlepaSubscriptionStatus, verifiedToken?: string) {
    this.current = value
    this.verifiedToken = verifiedToken
    this.publish(value)
    return value
  }

  reset() {
    this.pending = undefined
    if (this.current.status !== "signed-out") this.set(signedOut)
  }

  refresh(
    scope: number,
    resolveToken: () => Promise<string | null>,
    canPublish: () => boolean,
  ): Promise<KlepaSubscriptionStatus> {
    if (this.pending) return this.pending
    const current = () => this.pending === request && canPublish()
    const request: Promise<KlepaSubscriptionStatus> = Promise.resolve()
      .then(async () => {
        if (!current()) return unavailable
        if (this.current.status !== "ready") this.set({ status: "loading" })
        const token = await resolveToken()
        if (!current()) return unavailable
        if (!token) return this.set(signedOut)
        if (this.current.status === "ready" && token !== this.verifiedToken) this.set({ status: "loading" })
        const subscription = await readSubscription(scope, token)
        if (!current()) return unavailable
        // The CLI credential may also change outside a webview's account transition.
        const latest = await resolveToken()
        if (!current()) return unavailable
        if (latest !== token) return this.set(latest ? unavailable : signedOut)
        return this.set(subscription, token)
      })
      .catch(() => (current() ? this.set(unavailable) : unavailable))
      .finally(() => {
        if (this.pending === request) this.pending = undefined
      })
    this.pending = request
    return request
  }
}
