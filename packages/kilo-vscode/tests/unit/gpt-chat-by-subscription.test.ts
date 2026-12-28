import { afterEach, expect, spyOn, test } from "bun:test"
import * as vscode from "vscode"
import { KiloProvider } from "../../src/KiloProvider"
import {
  fetchKlepaSubscription,
  KlepaSubscriptionReader,
} from "../../src/kilo-provider/handlers/gpt-chat-by-subscription"
import type { KlepaSubscriptionStatus } from "../../src/shared/klepa-subscription"

const fixture = {
  enabled: false,
  can_purchase: false,
  can_renew: false,
  can_upgrade: false,
  can_request: false,
  user_state: {
    is_active: true,
    plan_name: "Auto Start",
    expired_at: "2027-01-31T12:00:00+03:00",
    windows: {
      h5: { remaining_percent: 92.5, reset_at: "2027-01-04T17:00:00+03:00" },
      d7: { remaining_percent: 100, reset_at: null },
      d30: { remaining_percent: 45, reset_at: "2027-01-20T12:00:00+03:00" },
    },
    channels: { ignored: true },
  },
  balance_byn: 25,
  recent_usage: [{ private_payload: "fixture-key" }],
}

afterEach(() => {
  vscode.window.onDidChangeWindowState = originalFocus
  vscode.env.openExternal = originalOpen
})

const originalFocus = vscode.window.onDidChangeWindowState
const originalOpen = vscode.env.openExternal

test("reads the documented authenticated route and only returns display fields", async () => {
  const status = await fetchKlepaSubscription("fixture-key", (async (input, init) => {
    expect(String(input)).toBe("https://api.gpt-chat.by/api/auto-subscriptions/plans")
    expect(init?.method).toBe("GET")
    expect(init?.redirect).toBe("error")
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-key")
    expect(new Headers(init?.headers).get("Accept")).toBe("application/json")
    return Response.json(fixture)
  }) as typeof fetch)
  expect(status).toEqual({
    status: "ready",
    enabled: false,
    canPurchase: false,
    canRenew: false,
    canUpgrade: false,
    canRequest: false,
    userState: {
      isActive: true,
      planName: "Auto Start",
      expiredAt: fixture.user_state.expired_at,
      windows: {
        h5: { remainingPercent: 92.5, resetAt: fixture.user_state.windows.h5.reset_at },
        d7: { remainingPercent: 100, resetAt: null },
        d30: { remainingPercent: 45, resetAt: fixture.user_state.windows.d30.reset_at },
      },
    },
  })
  expect(JSON.stringify(status)).not.toContain("fixture-key")
})

test("coalesces reads for the account across panels and drops a held reply after sign-out", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(() => {
    started.resolve()
    return held.promise
  })
  const published: KlepaSubscriptionStatus[] = []
  const reader = new KlepaSubscriptionReader((status) => published.push(status))
  const otherPanel = new KlepaSubscriptionReader(() => {})
  const resolve = async () => "old-key"
  try {
    const first = reader.refresh(1, resolve, () => true)
    expect(reader.refresh(1, resolve, () => true)).toBe(first)
    const second = otherPanel.refresh(1, resolve, () => true)
    await started.promise
    expect(fetchMock).toHaveBeenCalledTimes(1)
    reader.reset()
    held.resolve(Response.json(fixture))
    expect(await first).toEqual({ status: "unavailable" })
    expect(await second).toMatchObject({ status: "ready" })
    expect(published).toEqual([{ status: "loading" }, { status: "signed-out" }])
    expect(reader.getActiveToken()).toBeUndefined()
  } finally {
    fetchMock.mockRestore()
  }
})

test("a changed CLI key cannot publish the prior account; refresh can recover after a network error", async () => {
  let token = "old-key"
  const fetchMock = spyOn(globalThis, "fetch")
    .mockImplementationOnce(async () => {
      token = "new-key"
      return Response.json(fixture)
    })
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ ...fixture, user_state: null }))
  const reader = new KlepaSubscriptionReader(() => {})
  const refresh = () => reader.refresh(1, async () => token, () => true)
  try {
    expect(await refresh()).toEqual({ status: "unavailable" })
    expect(reader.getActiveToken()).toBeUndefined()
    expect(await refresh()).toEqual({ status: "unavailable" })
    expect(await refresh()).toMatchObject({ status: "ready", userState: null })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  } finally {
    fetchMock.mockRestore()
  }
})

test("switching accounts while a read is pending leaves only the new account's snapshot", async () => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const fetchMock = spyOn(globalThis, "fetch")
    .mockImplementationOnce(() => {
      started.resolve()
      return held.promise
    })
    .mockResolvedValueOnce(Response.json({ ...fixture, user_state: { ...fixture.user_state, plan_name: "Auto Plus" } }))
  const published: KlepaSubscriptionStatus[] = []
  const reader = new KlepaSubscriptionReader((status) => published.push(status))
  let scope = 1
  try {
    const first = reader.refresh(1, async () => "old-key", () => scope === 1)
    await started.promise
    scope++
    reader.reset()
    const latest = await reader.refresh(2, async () => "new-key", () => scope === 2)
    expect(latest).toMatchObject({ status: "ready", userState: { planName: "Auto Plus" } })
    held.resolve(Response.json(fixture))
    expect(await first).toEqual({ status: "unavailable" })
    expect(reader.get()).toBe(latest)
    expect(reader.getActiveToken()).toBe("new-key")
    expect(JSON.stringify(published)).not.toMatch(/Auto Start|old-key|new-key/)
  } finally {
    fetchMock.mockRestore()
  }
})

test("host refreshes on VS Code focus and opens only the fixed browser billing URL", async () => {
  let focus: ((event: vscode.WindowState) => unknown) | undefined
  vscode.window.onDidChangeWindowState = (listener) => {
    focus = listener
    return { dispose() {} }
  }
  const send = Promise.withResolvers<void>()
  const opens: Array<Pick<vscode.Uri, "scheme" | "authority" | "path" | "query" | "fragment">> = []
  vscode.env.openExternal = async (uri) => {
    opens.push(uri)
    return true
  }
  const statuses: KlepaSubscriptionStatus[] = []
  const provider: KiloProvider = Object.assign(Object.create(KiloProvider.prototype), {
    connectionService: { getClient: () => client },
    isWebviewReady: true,
    settingsDirectory: () => "/workspace",
    klepaSubscription: new KlepaSubscriptionReader((status) => {
      statuses.push(status)
      if (status.status === "ready" && !status.userState?.isActive) send.resolve()
    }),
  })
  const client = { provider: { list: async () => ({ data: { all: [{ id: "klepa", key: "fixture-key" }] } }) } }
  const handle = (provider as unknown as { handleKlepaAuthMessage(message: unknown): Promise<boolean> })
    .handleKlepaAuthMessage.bind(provider)
  const fetchMock = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(fixture))
    .mockResolvedValueOnce(Response.json({ ...fixture, user_state: { ...fixture.user_state, is_active: false } }))
  try {
    await handle({ type: "requestKlepaSubscriptionStatus" })
    expect(provider.getKlepaSubscriptionStatus()).toMatchObject({ status: "ready", userState: { isActive: true } })
    await handle({ type: "openKlepaSubscriptionBilling", url: "https://example.test/?secret=fixture-key" })
    expect(opens).toMatchObject([{ scheme: "https", authority: "gpt-chat.by", path: "/billing/", query: "", fragment: "" }])
    focus?.({ focused: false, active: false })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    focus?.({ focused: true, active: true })
    await send.promise
    await handle({ type: "openKlepaSubscriptionBilling" })
    expect(opens).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(statuses)).not.toContain("fixture-key")
  } finally {
    fetchMock.mockRestore()
  }
})
