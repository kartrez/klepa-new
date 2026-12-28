import { Button } from "@kilocode/kilo-ui/button"
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { GPT_CHAT_BY_PROVIDER_ID } from "../../../../src/shared/gpt-chat-by"
import { noticeAction, type ModelNotice } from "../../../../src/shared/model-notice"
import { useProvider } from "../../context/provider"
import { useSession } from "../../context/session"
import { useVSCode } from "../../context/vscode"

export function KlepaModelNotice(props: { pendingSessionID?: string; blocked: boolean }) {
  const vscode = useVSCode()
  const provider = useProvider()
  const session = useSession()
  const [notice, setNotice] = createSignal<ModelNotice>()
  const visible = createMemo(() => {
    const item = notice()
    if (item && provider.isModelValid({ providerID: GPT_CHAT_BY_PROVIDER_ID, modelID: item.modelId })) return item
  })

  onMount(() => {
    let expiry: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = vscode.onMessage((event) => {
      if (event.type !== "klepaModelNotice") return
      clearTimeout(expiry)
      const item = event.notice
      setNotice(item)
      if (item) expiry = setTimeout(() => setNotice(undefined), item.expiresAt - Date.now())
    })
    const refresh = () => vscode.postMessage({ type: "requestNotifications" })
    refresh()
    const timer = setInterval(refresh, 300_000)
    onCleanup(() => {
      unsubscribe()
      clearInterval(timer)
      clearTimeout(expiry)
    })
  })

  function dismiss(item: ModelNotice) {
    setNotice(undefined)
    vscode.postMessage({ type: "dismissNotification", notificationId: item.id })
  }

  function select(item: ModelNotice) {
    if (props.blocked || visible() !== item || item.expiresAt <= Date.now()) return
    const scope = session.currentSessionID() ?? props.pendingSessionID ?? session.draftSessionID() ?? undefined
    session.selectModel(GPT_CHAT_BY_PROVIDER_ID, item.modelId, scope)
    dismiss(item)
  }

  return (
    <Show when={visible()} keyed>
      {(item) => (
        <div class="kilo-notifications-card klepa-model-notice">
          <div class="kilo-notifications-title">{item.message}</div>
          <div class="kilo-notifications-message">{item.modelName}</div>
          <div class="kilo-notifications-footer">
            <Button size="small" variant="primary" disabled={props.blocked} onClick={() => select(item)}>
              {noticeAction(item)}
            </Button>
            <Button size="small" variant="ghost" onClick={() => dismiss(item)}>
              Скрыть
            </Button>
          </div>
        </div>
      )}
    </Show>
  )
}
