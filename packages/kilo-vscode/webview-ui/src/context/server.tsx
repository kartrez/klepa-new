/**
 * Server connection context
 * Manages connection state to the CLI backend
 */

import { createContext, useContext, createSignal, onMount, onCleanup, ParentComponent, Accessor } from "solid-js"
import { useVSCode } from "./vscode"
import type {
  ConnectionState,
  ServerInfo,
  ProfileData,
  ProfileStatusMessage,
  ProviderUsageData,
  DeviceAuthState,
  ExtensionMessage,
} from "../types/messages"
import { applyFontSize } from "../font-size"
import { KLEPA_LOGOUT_EVENT } from "../klepa-auth-events"
import { GPT_CHAT_BY_PROVIDER_ID } from "../../../src/shared/gpt-chat-by"
import type { KlepaSubscriptionStatus } from "../../../src/shared/klepa-subscription"

interface ServerContextValue {
  connectionState: Accessor<ConnectionState>
  serverInfo: Accessor<ServerInfo | undefined>
  extensionVersion: Accessor<string | undefined>
  errorMessage: Accessor<string | undefined>
  errorDetails: Accessor<string | undefined>
  isConnected: Accessor<boolean>
  profileData: Accessor<ProfileData | null>
  profileStatus: Accessor<ProfileStatusMessage["status"] | undefined>
  profileLoading: Accessor<boolean>
  providerUsage: Accessor<ProviderUsageData | undefined>
  providerUsageLoading: Accessor<boolean>
  providerUsageError: Accessor<string | undefined>
  requestProviderUsage: () => void
  refreshProviderUsage: () => void
  deviceAuth: Accessor<DeviceAuthState>
  authBusy: Accessor<boolean>
  authError: Accessor<string | undefined>
  gptAuthed: Accessor<boolean>
  balance: Accessor<string | null | undefined>
  balanceBusy: Accessor<boolean>
  refreshBalance: () => void
  klepaSubscription: Accessor<KlepaSubscriptionStatus>
  refreshKlepaSubscriptionStatus: () => void
  logout: () => void
  /** The CLI verified no prior account; the view must ask the user to approve the account it shows. */
  reconnectConfirm: Accessor<
    { attemptID: string; account?: { email: string; name?: string }; displayName?: string; error?: string } | undefined
  >
  startReconnect: () => void
  confirmReconnect: (attemptID: string) => void
  startLogin: () => void
  goToLogin: () => void
  vscodeLanguage: Accessor<string | undefined>
  languageOverride: Accessor<string | undefined>
  workspaceDirectory: Accessor<string>
  gitInstalled: Accessor<boolean>
}

export const ServerContext = createContext<ServerContextValue>()

const initialDeviceAuth: DeviceAuthState = { status: "idle" }
const LOGIN_EVENT = "kilo:login"

/**
 * Intercept `goToLogin()` calls in webviews that do not render ProfileView
 * (such as Agent Manager), preventing an invisible device-auth flow and
 * delegating sign-in to the Profile panel instead.
 */
export function interceptLogin(
  handler: () => void,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const listener = (event: Event) => {
    event.preventDefault()
    handler()
  }
  target.addEventListener(LOGIN_EVENT, listener)
  return () => target.removeEventListener(LOGIN_EVENT, listener)
}

type ServerSignals = {
  setServerInfo: (value: ServerInfo | undefined) => void
  setExtensionVersion: (value: string | undefined) => void
  setConnectionState: (value: ConnectionState) => void
  setErrorMessage: (value: string | undefined) => void
  setErrorDetails: (value: string | undefined) => void
  setVscodeLanguage: (value: string | undefined) => void
  setLanguageOverride: (value: string | undefined) => void
  setWorkspaceDirectory: (value: string) => void
  setProfileData: (value: ProfileData | null) => void
  setDeviceAuth: (value: DeviceAuthState) => void
  setAuthBusy: (value: boolean) => void
  setAuthError: (value: string | undefined) => void
  setGptAuthed: (value: boolean) => void
  setBalance: (value: string | null | undefined) => void
  setBalanceBusy: (value: boolean) => void
}

function handleConnectionMessage(message: ExtensionMessage, signals: ServerSignals) {
  if (message.type === "ready") {
    console.log("[Kilo New] Server ready:", message.serverInfo)
    signals.setServerInfo(message.serverInfo)
    if (message.extensionVersion) signals.setExtensionVersion(message.extensionVersion)
    signals.setConnectionState("connected")
    signals.setErrorMessage(undefined)
    signals.setErrorDetails(undefined)
    if (message.vscodeLanguage) signals.setVscodeLanguage(message.vscodeLanguage)
    if (message.languageOverride) signals.setLanguageOverride(message.languageOverride)
    if (message.workspaceDirectory) signals.setWorkspaceDirectory(message.workspaceDirectory)
    return true
  }

  if (message.type === "workspaceDirectoryChanged") {
    signals.setWorkspaceDirectory(message.directory)
    return true
  }

  if (message.type === "languageChanged") {
    signals.setLanguageOverride(message.locale || undefined)
    return true
  }

  if (message.type === "connectionState") {
    console.log("[Kilo New] Connection state changed:", message.state)
    signals.setConnectionState(message.state)
    if (message.error) {
      signals.setErrorMessage(message.userMessage ?? message.error)
      signals.setErrorDetails(message.userDetails ?? message.error)
    } else if (message.state === "connected") {
      signals.setErrorMessage(undefined)
      signals.setErrorDetails(undefined)
    }
    return true
  }

  if (message.type === "error") {
    console.error("[Kilo New] Server error:", message.message)
    signals.setErrorMessage(message.message)
    signals.setErrorDetails(message.message)
    return true
  }

  if (message.type === "profileData") {
    console.log("[Kilo New] Profile data:", message.data ? "received" : "null")
    signals.setProfileData(message.data)
    return true
  }

  if (message.type === "balanceData") {
    signals.setBalanceBusy(false)
    signals.setBalance(message.error ? null : message.balance)
    return true
  }

  return false
}

function handleDeviceAuthMessage(message: ExtensionMessage, signals: ServerSignals) {
  if (message.type === "deviceAuthStarted") {
    console.log("[Kilo New] Device auth started")
    signals.setDeviceAuth({
      status: "pending",
      code: message.code,
      verificationUrl: message.verificationUrl,
      expiresIn: message.expiresIn,
    })
    return true
  }

  if (message.type === "deviceAuthComplete") {
    console.log("[Kilo New] Device auth complete")
    signals.setDeviceAuth({ status: "success" })
    setTimeout(() => signals.setDeviceAuth(initialDeviceAuth), 1500)
    return true
  }

  if (message.type === "deviceAuthFailed") {
    signals.setDeviceAuth({
      status: "error",
      reason: message.reason,
      ...("retryAfterSeconds" in message ? { retryAfterSeconds: message.retryAfterSeconds } : { error: message.error }),
    })
    return true
  }

  if (message.type === "deviceAuthCancelled") {
    console.log("[Kilo New] Device auth cancelled")
    signals.setDeviceAuth(initialDeviceAuth)
    return true
  }

  return false
}

function handleGptAuthMessage(message: ExtensionMessage, signals: ServerSignals) {
  if (message.type === "authStarted") {
    signals.setAuthBusy(true)
    signals.setAuthError(undefined)
    return true
  }

  if (message.type === "authComplete") {
    signals.setAuthBusy(false)
    signals.setAuthError(undefined)
    signals.setGptAuthed(true)
    return true
  }

  if (message.type === "authFailed") {
    signals.setAuthBusy(false)
    signals.setAuthError(message.error)
    return true
  }

  if (message.type === "authLoggedOut") {
    signals.setGptAuthed(false)
    signals.setBalance(undefined)
    return true
  }

  if (
    message.type === "providersLoaded" &&
    message.ready !== false &&
    message.authStates?.[GPT_CHAT_BY_PROVIDER_ID] === undefined &&
    message.authStates?.["gpt-chat-by"] === undefined
  ) {
    signals.setGptAuthed(false)
    signals.setBalance(undefined)
    return true
  }

  return false
}

function handleServerMessage(message: ExtensionMessage, signals: ServerSignals) {
  if (handleConnectionMessage(message, signals)) return
  if (handleDeviceAuthMessage(message, signals)) return
  handleGptAuthMessage(message, signals)
}

export const ServerProvider: ParentComponent = (props) => {
  const vscode = useVSCode()

  const [connectionState, setConnectionState] = createSignal<ConnectionState>("connecting")
  const [serverInfo, setServerInfo] = createSignal<ServerInfo | undefined>()
  const [extensionVersion, setExtensionVersion] = createSignal<string | undefined>()
  const [errorMessage, setErrorMessage] = createSignal<string | undefined>()
  const [errorDetails, setErrorDetails] = createSignal<string | undefined>()
  const [profileData, setProfileData] = createSignal<ProfileData | null>(null)
  const [profileStatus, setProfileStatus] = createSignal<ProfileStatusMessage["status"]>()
  const [profileLoading, setProfileLoading] = createSignal(true)
  const [providerUsage, setProviderUsage] = createSignal<ProviderUsageData>()
  const [providerUsageLoading, setProviderUsageLoading] = createSignal(false)
  const [providerUsageError, setProviderUsageError] = createSignal<string>()
  const [deviceAuth, setDeviceAuth] = createSignal<DeviceAuthState>(initialDeviceAuth)
  const [authBusy, setAuthBusy] = createSignal(false)
  const [authError, setAuthError] = createSignal<string | undefined>()
  const [gptAuthed, setGptAuthed] = createSignal(false)
  const [balance, setBalance] = createSignal<string | null | undefined>(undefined)
  const [balanceBusy, setBalanceBusy] = createSignal(false)
  const [klepaSubscription, setKlepaSubscription] = createSignal<KlepaSubscriptionStatus>({ status: "signed-out" })
  const [reconnectConfirm, setReconnectConfirm] = createSignal<
    { attemptID: string; account?: { email: string; name?: string }; displayName?: string; error?: string } | undefined
  >()
  const [vscodeLanguage, setVscodeLanguage] = createSignal<string | undefined>()
  const [languageOverride, setLanguageOverride] = createSignal<string | undefined>()
  const [workspaceDirectory, setWorkspaceDirectory] = createSignal<string>("")
  const [gitInstalled, setGitInstalled] = createSignal<boolean>(false)

  // Every device-auth transition takes the next flow number. The success reset timer captures its own, so a
  // timer (or any late answer) from an earlier flow can never reset a newer flow's card.
  let deviceFlow = 0
  let successTimer: ReturnType<typeof setTimeout> | undefined
  /** The flow that opened the reconnect preflight card: a lost connection settles only that card. */
  let preflight: number | undefined
  const nextFlow = () => {
    deviceFlow++
    if (successTimer !== undefined) clearTimeout(successTimer)
    successTimer = undefined
    return deviceFlow
  }
  /**
   * A new connection means a replaced CLI client: a preflight that never named an attempt cannot outlive it.
   * Only the flow that opened that card settles it, never a newer card.
   */
  const settleLostPreflight = (state: ConnectionState) => {
    if (state === "connected" || preflight === undefined || deviceFlow !== preflight) return
    if (deviceAuth().status === "initiating") {
      nextFlow()
      setDeviceAuth(initialDeviceAuth)
    }
    preflight = undefined
  }
  const gitSub = vscode.onMessage((m: ExtensionMessage) => {
    if (m.type === "gitStatus") setGitInstalled(m.repo)
  })

  const subscriptionSub = vscode.onMessage((m: ExtensionMessage) => {
    if (m.type === "klepaSubscriptionStatus") setKlepaSubscription(m.subscription)
    if (m.type === "authLoggedOut") setKlepaSubscription({ status: "signed-out" })
  })

  const fontSub = vscode.onMessage((m: ExtensionMessage) => {
    if (m.type === "ready" && m.fontSize !== undefined) applyFontSize(m.fontSize)
    if (m.type === "fontSizeChanged") applyFontSize(m.fontSize)
  })

  const usageSub = vscode.onMessage((m: ExtensionMessage) => {
    if (m.type !== "providerUsageLoaded") return
    if (m.reset) {
      setProviderUsage(undefined)
      setProviderUsageError(undefined)
      setProviderUsageLoading(false)
      return
    }
    if (m.data) setProviderUsage(m.data)
    setProviderUsageError(m.error)
    setProviderUsageLoading(false)
  })

  const resetProviderUsageForDirectory = () => {
    if (providerUsage() === undefined && !providerUsageLoading()) return
    setProviderUsage(undefined)
    setProviderUsageError(undefined)
    setProviderUsageLoading(false)
  }

  // A profile read (or its absence) clears the status; a status keeps the shown profile.
  const profile = (message: ExtensionMessage) => {
    if (message.type === "profileData") {
      console.log("[Kilo New] Profile data:", message.data ? "received" : "null")
      setProfileData(message.data)
      setProfileStatus(undefined)
      setProfileLoading(false)
    }
    if (message.type === "profileStatus") {
      setProfileStatus(message.status)
      setProfileLoading(false)
    }
  }

  const syncProfileLoading = (state: ConnectionState) => {
    if (state === "error" || state === "disconnected") {
      setProfileLoading(false)
      return
    }
    if (state === "connecting" && profileData() === null && profileStatus() === undefined) {
      setProfileLoading(true)
    }
  }

  onMount(() => {
    const signals: ServerSignals = {
      setServerInfo,
      setExtensionVersion,
      setConnectionState,
      setErrorMessage,
      setErrorDetails,
      setVscodeLanguage,
      setLanguageOverride,
      setWorkspaceDirectory,
      setProfileData,
      setDeviceAuth,
      setAuthBusy,
      setAuthError,
      setGptAuthed,
      setBalance,
      setBalanceBusy,
    }

    const unsubscribe = vscode.onMessage((message: ExtensionMessage) => {
      if (message.type === "workspaceDirectoryChanged") resetProviderUsageForDirectory()
      if (message.type === "connectionState") {
        settleLostPreflight(message.state)
        syncProfileLoading(message.state)
      }
      profile(message)
      handleServerMessage(message, signals)
    })

    onCleanup(() => {
      clearTimeout(successTimer)
      gitSub()
      subscriptionSub()
      fontSub()
      usageSub()
      unsubscribe()
    })

    // Let the extension know the webview has mounted and message handlers are registered.
    // Without this handshake, messages posted during a webview refresh can be lost.
    console.log("[Kilo New] Webview ready")
    vscode.postMessage({ type: "webviewReady" })
  })

  const startLogin = () => {
    const status = deviceAuth().status
    if (status === "initiating" || status === "pending") {
      return
    }
    preflight = undefined
    nextFlow()
    setDeviceAuth({ status: "initiating" })
    vscode.postMessage({ type: "login" })
  }

  /**
   * Route any "Sign In" action through the Profile view so the user always
   * sees the device-auth UI (URL, QR, code, timer, cancel). Entry points
   * outside the Profile page — e.g. the Kilo Gateway card in the Providers
   * settings tab, the provider picker, or chat auth errors — must call this
   * helper instead of `startLogin()` directly. Webviews without an inline
   * Profile view (such as Agent Manager) intercept `LOGIN_EVENT` via
   * `interceptLogin()` to open the Profile panel and trigger login there.
   */
  const refreshBalance = () => {
    if (balanceBusy()) return
    setBalanceBusy(true)
    vscode.postMessage({ type: "refreshBalance" })
  }

  const logout = () => {
    setGptAuthed(false)
    setBalance(undefined)
    setBalanceBusy(false)
    setKlepaSubscription({ status: "signed-out" })
    window.dispatchEvent(new CustomEvent(KLEPA_LOGOUT_EVENT))
    vscode.postMessage({ type: "logout" })
  }

  const goToLogin = () => {
    logout()
  }

  const startReconnect = () => {
    const status = deviceAuth().status
    if (status === "initiating" || status === "pending") return
    // The card stays locally owned until the CLI names an attempt or a newer action replaces it.
    preflight = nextFlow()
    setReconnectConfirm(undefined)
    setDeviceAuth({ status: "initiating", kind: "reconnect" })
    vscode.postMessage({ type: "reconnectKilo" })
  }

  const confirmReconnect = (attemptID: string) => {
    preflight = undefined
    nextFlow()
    setReconnectConfirm(undefined)
    setDeviceAuth({ status: "initiating", kind: "reconnect", attemptID })
    vscode.postMessage({ type: "confirmReconnect", attemptID })
  }

  const requestProviderUsage = () => {
    setProviderUsageLoading(false)
  }

  const refreshProviderUsage = () => {
    setProviderUsageLoading(false)
  }

  const value: ServerContextValue = {
    connectionState,
    serverInfo,
    extensionVersion,
    errorMessage,
    errorDetails,
    isConnected: () => connectionState() === "connected",
    profileData,
    profileStatus,
    profileLoading,
    providerUsage,
    providerUsageLoading,
    providerUsageError,
    requestProviderUsage,
    refreshProviderUsage,
    deviceAuth,
    authBusy,
    authError,
    gptAuthed,
    balance,
    balanceBusy,
    refreshBalance,
    klepaSubscription,
    refreshKlepaSubscriptionStatus: () => vscode.postMessage({ type: "requestKlepaSubscriptionStatus" }),
    logout,
    reconnectConfirm,
    startReconnect,
    confirmReconnect,
    startLogin,
    goToLogin,
    vscodeLanguage,
    languageOverride,
    workspaceDirectory,
    gitInstalled,
  }

  return <ServerContext.Provider value={value}>{props.children}</ServerContext.Provider>
}

export function useServer(): ServerContextValue {
  const context = useContext(ServerContext)
  if (!context) {
    throw new Error("useServer must be used within a ServerProvider")
  }
  return context
}
