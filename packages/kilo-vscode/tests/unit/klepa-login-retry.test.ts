import { expect, spyOn, test } from "bun:test"
import * as vscode from "vscode"
import { KiloProvider } from "../../src/KiloProvider"
import { TelemetryEventName, TelemetryProxy } from "../../src/services/telemetry"
import { EXTENSION_ID, EXTENSION_LOGIN_PATH } from "../../src/shared/gpt-chat-by"

test("browser login retries failed persistence, suppresses duplicates and never logs the callback", async () => {
  const events: unknown[] = []
  let saves = 0
  const client = {
    auth: {
      async set() {
        saves++
        if (saves === 1) throw new Error("offline")
      },
    },
  }
  const provider: KiloProvider = Object.assign(Object.create(KiloProvider.prototype), {
    connectionService: { getClient: () => client },
    disposeGlobal: async () => {},
    fetchAndSendProviders: async () => {},
    handleRefreshBalance: async () => {},
    refreshKlepaSubscriptionStatus: async () => ({ status: "signed-out" }),
    postMessage: (event: unknown) => events.push(event),
  })
  const login = vscode.Uri.parse(`vscode://${EXTENSION_ID}${EXTENSION_LOGIN_PATH}?state=fixture&token=test-login-key`)
  const capture = spyOn(TelemetryProxy, "capture").mockImplementation(() => {})
  const log = spyOn(console, "log").mockImplementation(() => {})
  try {
    await provider.handleGptChatByAuthCallback(login)
    expect(capture).not.toHaveBeenCalled()
    await Promise.all([provider.handleGptChatByAuthCallback(login), provider.handleGptChatByAuthCallback(login)])
    await provider.handleGptChatByAuthCallback(login)
    expect(saves).toBe(2)
    expect(events).toEqual([{ type: "authFailed", error: "offline" }, { type: "authComplete" }])
    expect(capture.mock.calls).toEqual([[TelemetryEventName.ACCOUNT_CONNECT_SUCCESS]])
    expect(JSON.stringify(log.mock.calls)).not.toContain("test-login-key")
  } finally {
    capture.mockRestore()
    log.mockRestore()
  }
})
