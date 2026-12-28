import { createStore } from "solid-js/store"
import { klepaBillingMode, sessionBillingMode, type KlepaBillingMode } from "../../../src/shared/klepa-billing-mode"
import type { KlepaSubscriptionStatus } from "../../../src/shared/klepa-subscription"
import type { ModelSelection } from "../types/messages"
import type { useVSCode } from "./vscode"

export function createSessionBilling(input: {
  vscode: ReturnType<typeof useVSCode>
  composer: string
  current: () => string | undefined
  status: () => KlepaSubscriptionStatus
  selected: (id?: string) => ModelSelection | null
  available: (model: ModelSelection | null, id?: string) => model is ModelSelection
  record: (providerID: string, modelID: string) => void
}) {
  const { vscode, composer } = input
  const [modes, set] = createStore<Record<string, KlepaBillingMode | undefined>>(
    vscode.getState<{ klepaBillingModes?: Record<string, KlepaBillingMode> }>()?.klepaBillingModes ?? {},
  )
  const active = () => {
    const snapshot = input.status()
    return snapshot.status === "ready" && snapshot.userState?.isActive === true
  }
  const mode = (id: string | undefined, model = input.selected(id), existing = id === input.current() && !!id) =>
    id?.startsWith("cloud:")
      ? undefined
      : sessionBillingMode(modes[id ?? composer], existing, active(), model?.providerID)
  const save = (id: string | undefined, value: KlepaBillingMode | undefined) => {
    set(id ?? composer, value)
    const saved = Object.fromEntries(
      Object.entries(modes).filter(([id, value]) => id !== composer && klepaBillingMode(value)),
    )
    vscode.setState({ ...vscode.getState<Record<string, unknown>>(), klepaBillingModes: saved })
    if (id?.startsWith("ses_") && value)
      vscode.postMessage({ type: "persistKlepaBillingMode", sessionID: id, mode: value })
  }
  return {
    active,
    mode,
    save,
    move(draft: string | undefined, session: string) {
      if (!draft || !modes[draft]) return
      save(session, modes[draft])
      save(draft, undefined)
    },
    receive(id: string, value: KlepaBillingMode | undefined) {
      if (value) set(id, value)
    },
    restore: (value: Record<string, KlepaBillingMode>) => set(value),
    compact(sessionID: string) {
      const model = input.selected(sessionID)
      const billingMode = mode(sessionID, model)
      if (billingMode === "subscription") return { type: "compact" as const, sessionID, billingMode }
      if (!input.available(model, sessionID)) return
      return { type: "compact" as const, sessionID, ...model, billingMode: "balance" as const }
    },
    select(scope: string | undefined, existing: boolean, model: ModelSelection | null) {
      const billing = mode(scope, model, existing)
      if (billing === "subscription") return { billing, model: { providerID: "klepa", modelID: "klepa/auto" } }
      if (!input.available(model, scope)) return
      input.record(model.providerID, model.modelID)
      return { billing, model }
    },
    commit(scope: string | undefined, billing: KlepaBillingMode | undefined, clear: boolean) {
      if (scope && billing) save(scope, billing)
      if (clear) save(undefined, undefined)
    },
  }
}
