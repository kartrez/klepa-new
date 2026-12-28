import assert from "node:assert/strict"
import { Window } from "happy-dom"
import type { ExtensionMessage, WebviewMessage } from "../../webview-ui/src/types/messages"

const window = new Window({ url: "https://kilo.test" })
Object.defineProperty(window, "origin", { value: window.location.origin })
Object.assign(globalThis, {
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  MessageEvent: window.MessageEvent,
  MutationObserver: window.MutationObserver,
  ResizeObserver: window.ResizeObserver,
  IntersectionObserver: window.IntersectionObserver,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  getComputedStyle: window.getComputedStyle.bind(window),
})

const messages: WebviewMessage[] = []
Object.defineProperty(globalThis, "acquireVsCodeApi", {
  value: () => ({
    postMessage: (message: WebviewMessage) => messages.push(message),
    getState: () => undefined,
    setState: () => {},
  }),
})

const { render } = await import("solid-js/web")
const { createSignal } = await import("solid-js")
const { VSCodeProvider } = await import("../../webview-ui/src/context/vscode")
const { ServerProvider } = await import("../../webview-ui/src/context/server")
const { LanguageProvider } = await import("../../webview-ui/src/context/language")
const { KlepaAccountBar } = await import("../../webview-ui/src/components/account/KlepaAccountBar")
const { post } = await import("../../webview-ui/src/utils/webview-message")

const root = document.createElement("div")
const [subscriptionMode, setSubscriptionMode] = createSignal(false)
document.body.append(root)
const dispose = render(
  () => (
    <VSCodeProvider>
      <ServerProvider>
        <LanguageProvider languageOverride={() => "en"}>
          <KlepaAccountBar subscriptionMode={subscriptionMode()} />
        </LanguageProvider>
      </ServerProvider>
    </VSCodeProvider>
  ),
  root,
)

const status = (subscription: Extract<ExtensionMessage, { type: "klepaSubscriptionStatus" }>["subscription"]) =>
  post({ type: "klepaSubscriptionStatus", subscription })
const button = (label: string) =>
  [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
const ready = {
  status: "ready" as const,
  enabled: true,
  canPurchase: true,
  canRenew: false,
  canUpgrade: false,
  canRequest: false,
  userState: null,
}
const userState = {
  isActive: true,
  planName: "Auto Start",
  expiredAt: "2027-01-31T12:00:00+03:00",
  windows: {
    h5: { remainingPercent: 92.5, resetAt: "2027-01-04T17:00:00+03:00" },
    d7: { remainingPercent: 100, resetAt: null },
    d30: { remainingPercent: 45, resetAt: null },
  },
}

try {
  assert(messages.some(({ type }) => type === "requestKlepaSubscriptionStatus"))
  assert(messages.some(({ type }) => type === "refreshBalance"))
  post({ type: "balanceData", balance: "15.50" })
  const topUp = root.querySelector('[aria-label="Top up"]')
  assert(topUp)
  assert.match(root.textContent!, /15\.50/)
  status({ ...ready, userState })
  assert.doesNotMatch(root.textContent!, /Auto Start/)
  setSubscriptionMode(true)
  assert.doesNotMatch(root.textContent!, /15\.50/)
  assert(!root.querySelector('[aria-label="Top up"]'))

  status({ status: "loading" })
  assert.match(root.textContent!, /Checking Auto subscription/)
  status({ status: "unavailable" })
  assert.match(root.textContent!, /Could not load Auto subscription status/)
  assert(!button("Auto billing"))
  assert(!button("Refresh Auto"))

  status(ready)
  assert.match(root.textContent!, /Auto is available/)
  assert(!button("Auto billing"))

  status({ ...ready, enabled: false, canPurchase: false })
  assert.match(root.textContent!, /Auto is not available/)
  assert(!button("Auto billing"))

  status({ ...ready, enabled: false, canPurchase: false, userState })
  assert.match(root.textContent!, /Auto Start Active until/)
  assert.match(root.textContent!, /5 h: 92\.5%/)
  assert.match(root.textContent!, /7 d: 100%/)
  assert.match(root.textContent!, /30 d: 45%/)
  assert(root.querySelector('[title^="Resets "]'))
  assert(!button("View on website"))
  assert(!button("Auto billing"))

  status({
    ...ready,
    enabled: false,
    canPurchase: false,
    userState: { ...userState, isActive: false, expiredAt: "2020-01-31T12:00:00+03:00" },
  })
  assert.match(root.textContent!, /Auto Start Expired/)
  assert(!root.querySelector('[aria-label="Auto quota remaining"]'))
  assert(!button("View on website"))
  assert.doesNotMatch(root.textContent!, /15\.50/)
  setSubscriptionMode(false)
  assert(root.querySelector('[aria-label="Top up"]'))
  assert.doesNotMatch(root.textContent!, /Auto Start/)
  assert.match(root.textContent!, /15\.50/)
} finally {
  dispose()
  await window.happyDOM.close()
}
