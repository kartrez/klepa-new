import { release } from "node:os"
import { Client, type PostHogPolicy, type Scope } from "./client.js"
import { Identity } from "./identity.js"
import { TelemetryEvent } from "./events.js"
import { sanitizeClientFailure, type ClientFailureInput } from "./client-failure.js"

export interface TelemetryProperties {
  appName: string
  appVersion: string
  platform: string
  os_name: string
  os_version: string
  os_arch: string
  editorName?: string
  vscodeVersion?: string
}

export type ReviewCommand = "review"

export interface IndexingTelemetryProperties extends Record<string, unknown> {
  source: "scan" | "watcher"
  provider: string
  vectorStore: "lancedb" | "qdrant"
  modelId?: string
  trigger?: "background" | "manual"
  mode?: "full" | "incremental"
}

export interface IndexingCompletedTelemetryProperties extends IndexingTelemetryProperties {
  trigger: "background" | "manual"
  mode: "full" | "incremental"
  filesIndexed: number
  filesDiscovered: number
  totalBlocks: number
  batchErrors: number
}

export interface IndexingFileCountTelemetryProperties extends IndexingTelemetryProperties {
  mode: "full" | "incremental"
  discovered: number
  candidate: number
}

export interface IndexingRetryTelemetryProperties extends IndexingTelemetryProperties {
  mode: "full" | "incremental"
  attempt: number
  maxRetries: number
  batchSize: number
  error: string
}

export interface IndexingErrorTelemetryProperties extends IndexingTelemetryProperties {
  location: string
  error: string
  retryCount?: number
  maxRetries?: number
}

/** One explicit MCP sign-in attempt admitted by the CLI runtime. Never carries server names, URLs, or OAuth secrets. */
export interface McpAuthStartedProperties extends Record<string, unknown> {
  schemaVersion: number
  attemptId: string
  /** The client opens the authorization URL itself (editors, console) instead of the CLI process. */
  external: boolean
}

export interface McpAuthCompletedProperties extends McpAuthStartedProperties {
  outcome: "success" | "failure" | "denied" | "cancelled" | "timeout" | "superseded" | "interrupted"
  phase:
    | "prepare"
    | "callback_setup"
    | "authorization"
    | "token_exchange"
    | "credential_store"
    | "reconnect"
    | "tool_discovery"
  oauthOutcome: "success" | "failure" | "not_performed" | "not_reached"
  connectionOutcome: "connected" | "failed" | "needs_auth" | "needs_client_registration" | "not_attempted"
  errorCode?: string
  redirect: boolean
  durationMs: number
  /** `verified` only when the effective config matches a public marketplace MCP method. */
  attribution: "verified" | "unknown"
  itemType?: "mcp"
  itemId?: string
  methodId?: string
  methodName?: string
  oauthRequirement?: string
  authHandler?: string
}

/** One marketplace item installed into, or removed from, one config scope. Never carries parameter values. */
export interface MarketplaceItemProperties extends Record<string, unknown> {
  itemId: string
  itemType: string
  itemName?: string
  target: "project" | "global"
  /** `custom` when `KILO_MARKETPLACE_BASE_URL` points at a non-public catalog. */
  catalog: "public" | "custom"
  hasParameters?: boolean
  installationMethodName?: string
}

export namespace Telemetry {
  export const neutral: Scope = {
    distinctId: null,
    organization: null,
    current: () => true,
    check: async () => true,
  }
  let initialized = false
  let startTime = 0
  let host: boolean | undefined
  let props: TelemetryProperties = {
    appName: "klepa-cli",
    appVersion: "unknown",
    platform: process.platform,
    os_name: process.platform,
    os_version: release(),
    os_arch: process.arch,
  }

  function resolveClient(): "vscode" | "cli" {
    if (process.env.KILO_PLATFORM === "vscode" || process.env.KILO_CLIENT === "vscode") {
      return "vscode"
    }
    if (props.appName.toLowerCase().includes("vscode")) {
      return "vscode"
    }
    return "cli"
  }

  export async function init(options: {
    dataPath: string
    version: string
    enabled: boolean
    posthog?: PostHogPolicy
  }): Promise<void> {
    if (initialized) return

    Identity.setDataPath(options.dataPath)
    props.appVersion = options.version

    const app = process.env.KILO_APP_NAME
    if (app) props.appName = app
    const editor = process.env.KILO_EDITOR_NAME
    if (editor) props.editorName = editor
    const platform = process.env.KILO_PLATFORM
    if (platform) props.platform = platform
    const version = process.env.KILO_APP_VERSION
    if (version) props.appVersion = version
    const vscodeVersion = process.env.KILO_VSCODE_VERSION
    if (vscodeVersion) props.vscodeVersion = vscodeVersion

    Client.init(options.dataPath)
    Client.setMeta({
      client: resolveClient(),
      appVersion: props.appVersion,
      os: props.os_name,
      arch: props.os_arch,
      editorVersion: props.vscodeVersion,
    })

    const enabled = level(options.enabled)
    Client.setEnabled(enabled)

    await Identity.getMachineId()

    initialized = true
    startTime = Date.now()
  }

  export function level(configured: boolean): boolean {
    const dnt = process.env.DO_NOT_TRACK?.trim().toLowerCase()
    if (dnt === "1" || dnt === "true") return false

    const klepa = process.env.KLEPA_ANALYTICS?.trim().toLowerCase()
    if (klepa === "0" || klepa === "false") return false

    const env = process.env.KILO_TELEMETRY_LEVEL?.trim().toLowerCase()
    const allowed = !env || env === "all" || env === "on" || env === "true" || env === "1"
    return configured && allowed && (host ?? process.env.KILO_TELEMETRY_HOST_DISABLED !== "1")
  }

  // The editor can lift its own startup restriction, but not a config or environment opt-out.
  export function setHostEnabled(enabled: boolean, configured: boolean) {
    host = enabled
    setEnabled(configured)
  }

  export function setEnabled(configured: boolean) {
    const enabled = level(configured)
    if (enabled === Client.isEnabled()) return enabled
    Client.setEnabled(enabled)
    return enabled
  }

  export function isEnabled(): boolean {
    return Client.isEnabled()
  }

  export const consent = Client.consent

  export function setAuthToken(token: string | null): void {
    Identity.setAuthToken(token)
  }

  export async function updateIdentity(token: string | null, accountId?: string, _scope?: Scope | null): Promise<void> {
    await Identity.updateFromKiloAuth(token, accountId)
  }

  export function track(event: TelemetryEvent | string, properties?: Record<string, unknown>, _scope?: Scope | null): boolean {
    return Client.capture(event, {
      os_name: props.os_name,
      os_arch: props.os_arch,
      ...(props.vscodeVersion && { vscodeVersion: props.vscodeVersion }),
      ...properties,
    })
  }

  // CLI Lifecycle
  export function trackCliStart(scope?: Scope) {
    track(TelemetryEvent.CLI_START, undefined, scope)
  }

  export function flushInBackground() {
    Client.flushInBackground()
  }

  export function trackCliExit(exitCode?: number, scope?: Scope) {
    track(
      TelemetryEvent.CLI_EXIT,
      {
        durationMs: Math.max(0, Date.now() - startTime),
        exitCode,
      },
      scope,
    )
  }

  // Sessions
  export function trackSessionStart(sessionId: string, scope: Scope | null, model?: string, provider?: string) {
    track(TelemetryEvent.SESSION_START, { sessionId, model, provider }, scope)
  }

  export function trackSessionEnd(
    sessionId: string,
    stats: {
      messageCount?: number
      inputTokens?: number
      outputTokens?: number
      duration?: number
    },
    scope: Scope | null,
  ) {
    track(TelemetryEvent.SESSION_END, { sessionId, ...stats }, scope)
  }

  export function trackSessionMessage(sessionId: string, source: "user" | "assistant", scope: Scope | null) {
    track(TelemetryEvent.SESSION_MESSAGE, { sessionId, source }, scope)
  }

  export function trackResponseSuccess(messageID: string) {
    if (resolveClient() === "vscode") track(TelemetryEvent.TASK_COMPLETED, { messageID })
  }

  // LLM
  export function trackLlmCompletion(
    properties: {
      taskId?: string
      mode?: "review"
      feature?: "code_reviews"
      command?: ReviewCommand
      tool?: "suggest"
      apiProvider: string
      modelId: string
      inputTokens?: number
      outputTokens?: number
      cacheReadTokens?: number
      cacheWriteTokens?: number
      cost?: number
      completionTime?: number
      duration?: number
    },
    scope: Scope | null,
  ) {
    track(TelemetryEvent.LLM_COMPLETION, properties, scope)
  }

  // Features
  export function trackCommandUsed(command: string, scope: Scope | null) {
    track(TelemetryEvent.COMMAND_USED, { command }, scope)
  }

  export function trackToolUsed(tool: string, sessionId: string, scope: Scope | null) {
    track(TelemetryEvent.TOOL_USED, { tool, sessionId }, scope ?? null)
  }

  export function trackAgentUsed(agent: string, scope: Scope | null, sessionId?: string) {
    track(TelemetryEvent.AGENT_USED, { agent, sessionId }, scope)
  }

  export function trackPlanFollowup(
    sessionId: string,
    choice: "new_session" | "continue" | "keep_refining" | "custom" | "dismissed",
    scope: Scope | null,
  ) {
    track(TelemetryEvent.PLAN_FOLLOWUP, { sessionId, choice }, scope)
  }

  export function trackSuggestionAccepted(
    properties: {
      sessionId: string
      requestId: string
      index: number
      tool: "suggest"
      command: ReviewCommand
      actionCount?: number
    },
    scope: Scope | null,
  ) {
    track(TelemetryEvent.SUGGESTION_ACCEPTED, properties, scope)
  }

  export function trackSuggestionShown(
    properties: {
      sessionId: string
      requestId: string
      index: number
      tool: "suggest"
      command: ReviewCommand
      actionCount?: number
    },
    scope: Scope | null,
  ) {
    track(TelemetryEvent.SUGGESTION_SHOWN, properties, scope)
  }

  export function trackIndexingStarted(properties: IndexingTelemetryProperties, scope: Scope) {
    track(TelemetryEvent.INDEXING_STARTED, properties, scope ?? null)
  }

  export function trackIndexingCompleted(properties: IndexingCompletedTelemetryProperties, scope: Scope) {
    track(TelemetryEvent.INDEXING_COMPLETED, properties, scope ?? null)
  }

  export function trackIndexingFileCount(properties: IndexingFileCountTelemetryProperties, scope: Scope) {
    track(TelemetryEvent.INDEXING_FILE_COUNT, properties, scope ?? null)
  }

  export function trackIndexingBatchRetry(properties: IndexingRetryTelemetryProperties, scope: Scope) {
    track(TelemetryEvent.INDEXING_BATCH_RETRY, properties, scope ?? null)
  }

  export function trackIndexingError(properties: IndexingErrorTelemetryProperties, scope: Scope) {
    track(TelemetryEvent.INDEXING_ERROR, properties, scope ?? null)
  }

  // Share
  export function trackShareCreated(sessionId: string, scope: Scope | null) {
    track(TelemetryEvent.SHARE_CREATED, { sessionId }, scope)
  }

  export function trackShareDeleted(sessionId: string, scope: Scope | null) {
    track(TelemetryEvent.SHARE_DELETED, { sessionId }, scope)
  }

  // MCP
  export function trackMcpServerConnected(server: string, scope: Scope | null) {
    track(TelemetryEvent.MCP_SERVER_CONNECTED, { server }, scope)
  }

  export function trackMcpServerError(server: string, scope: Scope | null, error?: string) {
    track(TelemetryEvent.MCP_SERVER_ERROR, { server, error }, scope)
  }

  export function trackMcpAuthStarted(properties: McpAuthStartedProperties, scope: Scope) {
    track(TelemetryEvent.MCP_AUTH_STARTED, properties, scope ?? null)
  }

  export function trackMcpAuthCompleted(properties: McpAuthCompletedProperties, scope: Scope) {
    track(TelemetryEvent.MCP_AUTH_COMPLETED, properties, scope ?? null)
  }

  // Marketplace
  export function trackMarketplaceItemInstalled(properties: MarketplaceItemProperties) {
    track(TelemetryEvent.MARKETPLACE_ITEM_INSTALLED, properties, neutral)
  }

  export function trackMarketplaceItemRemoved(properties: MarketplaceItemProperties) {
    track(TelemetryEvent.MARKETPLACE_ITEM_REMOVED, properties, neutral)
  }

  // Remote
  export function trackRemoteConnectionOpened() {
    track(TelemetryEvent.REMOTE_CONNECTION_OPENED, undefined, neutral)
  }

  // Auth
  export function trackAuthSuccess(provider: string, scope: Scope | null) {
    track(TelemetryEvent.AUTH_SUCCESS, { provider }, scope)
  }

  export function trackAuthLogout(provider: string, scope: Scope | null) {
    track(TelemetryEvent.AUTH_LOGOUT, { provider }, scope)
  }

  // Errors
  export function trackError(error: string, scope: Scope | null, context?: string) {
    track(TelemetryEvent.ERROR, { error, context }, scope)
  }

  /**
   * One bounded, PII-free client flow failure. Fire-and-forget: never throws,
   * and the existing consent gate (config, KILO_TELEMETRY_LEVEL=off, host
   * telemetry setting) drops it when telemetry is off.
   */
  export function trackClientFailure(input: ClientFailureInput, scope: Scope | null = neutral): boolean {
    try {
      if (!isEnabled()) return false
      const clean = sanitizeClientFailure(input, props.appVersion)
      if (!clean) return false
      return track(TelemetryEvent.CLIENT_FAILURE, clean, scope) === true
    } catch {
      return false
    }
  }

  // Feedback
  export interface FeedbackProperties extends Record<string, unknown> {
    providerID: string
    modelID: string
    variant?: string
    rating: "up" | "down" | "cleared"
    previousRating?: "up" | "down"
    sessionID?: string
    messageID?: string
    parentMessageID?: string
  }

  export function trackFeedback(feedbackProps: FeedbackProperties, scope: Scope | null = null) {
    return track(TelemetryEvent.FEEDBACK_SUBMITTED, feedbackProps, scope)
  }

  export async function shutdown(timeoutMs?: number): Promise<void> {
    try {
      await Client.shutdown(timeoutMs)
    } finally {
      initialized = false
      host = undefined
    }
  }
}
