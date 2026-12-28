import { describe, expect, it } from "bun:test"
import { sessionBillingMode } from "../../src/shared/klepa-billing-mode"
import { parseAssistantError } from "../../webview-ui/src/utils/errorUtils"

describe("Klepa subscription billing", () => {
  it("defaults only new active sessions to subscription", () => {
    expect(sessionBillingMode(undefined, false, true, "klepa")).toBe("subscription")
    expect(sessionBillingMode(undefined, true, true, "klepa")).toBeUndefined()
    expect(sessionBillingMode(undefined, false, false, "klepa")).toBeUndefined()
  })

  it("keeps explicit choices distinct and never downgrades a saved subscription", () => {
    expect(sessionBillingMode("balance", true, true, "klepa")).toBe("balance")
    expect(sessionBillingMode("subscription", true, false, "klepa")).toBe("subscription")
    expect(sessionBillingMode("subscription", true, true, "openrouter")).toBeUndefined()
  })

  it("retains the quota window and reset time from the server", () => {
    const reset = "2026-12-29T10:00:00+00:00"
    expect(
      parseAssistantError({
        name: "APIError",
        data: {
          message: "No quota",
          statusCode: 402,
          isRetryable: false,
          responseBody: JSON.stringify({ code: "auto_subscription_quota_exhausted", window: "5h", reset_at: reset }),
        },
      }),
    ).toMatchObject({ statusCode: 402, code: "auto_subscription_quota_exhausted", window: "5h", resetAt: reset })
  })
})
