import { Component, Show, createSignal, onMount, For, Match, Switch } from "solid-js"
import { Button } from "@kilocode/kilo-ui/button"
import { Spinner } from "@kilocode/kilo-ui/spinner"
import { DropdownMenu } from "@kilocode/kilo-ui/dropdown-menu"
import { useVSCode } from "../../context/vscode"
import { useServer } from "../../context/server"
import { useLanguage } from "../../context/language"

const amounts = [5, 10, 20, 50] as const
const windows = ["h5", "d7", "d30"] as const

export const KlepaAccountBar: Component<{ subscriptionMode: boolean }> = (props) => {
  const vscode = useVSCode()
  const server = useServer()
  const language = useLanguage()
  const [topUpBusy, setTopUpBusy] = createSignal(false)

  onMount(() => {
    server.refreshBalance()
    server.refreshKlepaSubscriptionStatus()
  })

  const subscription = () => {
    const value = server.klepaSubscription()
    return value.status === "ready" ? value : undefined
  }
  const date = (value: string) =>
    new Intl.DateTimeFormat(language.locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))

  const label = () => {
    const value = server.balance()
    if (value === null || value === undefined) return "—"
    return value
  }

  const topUp = (amount: number) => {
    if (topUpBusy()) return
    setTopUpBusy(true)
    vscode.postMessage({ type: "klepaTopUp", supply: "API_BALANCE", amount })
    setTimeout(() => setTopUpBusy(false), 1500)
  }

  return (
    <div class="klepa-account-bar">
      <Show when={!props.subscriptionMode}>
        <div class="klepa-account-balance-group">
          <button
            type="button"
            class="klepa-account-balance"
            onClick={() => server.refreshBalance()}
            title={language.t("profile.balance.refresh")}
          >
            <span class="klepa-account-balance-label">{language.t("profile.balance.title")} $</span>
            <Show when={server.balanceBusy()} fallback={<span class="klepa-account-balance-value">{label()}</span>}>
              <Spinner class="klepa-account-balance-spinner" />
            </Show>
          </button>
          <DropdownMenu gutter={4} placement="bottom-start">
            <DropdownMenu.Trigger
              class="klepa-topup-trigger"
              disabled={topUpBusy()}
              aria-label={language.t("account.topUp")}
            >
              <Show when={topUpBusy()} fallback={language.t("account.topUp")}>
                <Spinner class="klepa-account-balance-spinner" />
              </Show>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="klepa-topup-menu">
                <For each={amounts}>
                  {(amount) => (
                    <DropdownMenu.Item onSelect={() => topUp(amount)}>
                      <DropdownMenu.ItemLabel>
                        {language.t("account.topUpAmount", { amount: String(amount) })}
                      </DropdownMenu.ItemLabel>
                    </DropdownMenu.Item>
                  )}
                </For>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>
        </div>
      </Show>
      <Show when={props.subscriptionMode}>
        <div class="klepa-account-subscription" role="group" aria-label="Auto">
          <div class="klepa-account-subscription-summary" aria-live="polite">
            <Switch>
              <Match when={server.klepaSubscription().status === "loading"}>{language.t("account.auto.loading")}</Match>
              <Match when={server.klepaSubscription().status === "unavailable"}>
                {language.t("account.auto.error")}
              </Match>
              <Match when={subscription()?.userState}>
                {(state) => (
                  <>
                    <strong>{state().planName}</strong>{" "}
                    {language.t(
                      state().isActive
                        ? "account.auto.activeUntil"
                        : Date.parse(state().expiredAt) <= Date.now()
                          ? "account.auto.expired"
                          : "account.auto.inactive",
                      { date: date(state().expiredAt) },
                    )}
                  </>
                )}
              </Match>
              <Match when={subscription()}>
                <span>{language.t(subscription()?.enabled ? "account.auto.available" : "account.auto.disabled")}</span>
              </Match>
            </Switch>
          </div>
          <Show when={subscription()?.userState?.isActive && subscription()?.userState?.windows}>
            {(quota) => (
              <div class="klepa-account-subscription-quota" aria-label={language.t("account.auto.remaining")}>
                <For each={windows}>
                  {(key) => {
                    const resetAt = () => quota()[key].resetAt
                    return (
                      <span
                        title={resetAt() ? language.t("account.auto.reset", { date: date(resetAt()!) }) : undefined}
                      >
                        {language.t(`account.auto.${key}`)}{" "}
                        {new Intl.NumberFormat(language.locale(), {
                          style: "percent",
                          maximumFractionDigits: 1,
                        }).format(quota()[key].remainingPercent / 100)}
                      </span>
                    )
                  }}
                </For>
              </div>
            )}
          </Show>
        </div>
      </Show>
      <Button size="small" variant="ghost" onClick={() => server.logout()}>
        {language.t("profile.action.logout")}
      </Button>
    </div>
  )
}
