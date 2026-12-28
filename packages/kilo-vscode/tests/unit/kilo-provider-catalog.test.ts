import { describe, expect, it, mock } from "bun:test"
import type { Config, PermissionManagedState } from "@kilocode/sdk/v2/client"
import type { AuthContext } from "../../src/kilo-provider/handlers/auth"
import { withAccountTransition } from "../../src/kilo-provider/account-generation"
import { createCatalogRetry } from "../../src/kilo-provider/catalog-retry"

const { KiloProvider } = await import("../../src/KiloProvider")

const external = { id: "external", name: "External", models: { model: { id: "model" } } }
const catalog = (account: string) => ({
  data: {
    all: [
      {
        id: "klepa",
        name: "Klepa",
        key: "test-key",
        models: { [`${account}/first`]: { id: `${account}/first` }, [`${account}/model`]: { id: `${account}/model` } },
      },
      external,
    ],
    connected: ["klepa", "external"],
    default: { klepa: `${account}/model`, external: "model" },
  },
})

type Internals = {
  connectionState: string
  cachedConfigMessage: unknown
  cachedProvidersMessage: unknown
  providersRetry: boolean
  providersRefresh: Promise<void> | null
  catalogRetry: ReturnType<typeof createCatalogRetry>
  authCtx: AuthContext
  fetchAndSendProviders(): Promise<void>
  invalidateProviders(): void
  handleEvent(event: unknown, directory?: string): void
  reloadAfterAuthChange(): Promise<void>
}

function setup(list: () => Promise<ReturnType<typeof catalog>>) {
  const client = {
    provider: { list, auth: async () => ({ data: {} }) },
    permission: { policy: async (): Promise<{ data: PermissionManagedState }> => ({ data: { status: "personal" } }) },
    kilo: { authStatus: mock(async () => ({ data: { authenticated: true, type: "oauth", organizationId: "legacy" } })) },
    config: {
      get: async (): Promise<{ data: Config }> => ({ data: {} }),
      overlay: async () => ({ data: {} }),
    },
    global: { config: { get: async () => ({ data: {} }) } },
    experimental: { capabilities: { get: async () => ({ data: {} }) } },
  }
  const provider = new KiloProvider(
    {} as never,
    { getClient: () => client, resolveEventSessionId: () => undefined } as never,
  )
  const internal = provider as unknown as Internals
  Object.assign(internal, {
    connectionState: "connected",
    fetchAndSendAgents: async () => {},
    fetchAndSendSkills: async () => {},
    fetchAndSendCommands: async () => {},
    fetchAndSendIndexingStatus: async () => {},
    fetchAndSendNotifications: async () => {},
    seedSessionStatusMap: async () => {},
    seedSessionWakeups: async () => {},
  })
  const reloads: Promise<void>[] = []
  const reload = internal.reloadAfterAuthChange.bind(internal)
  internal.reloadAfterAuthChange = () => {
    const task = reload()
    reloads.push(task)
    return task
  }
  const messages: Array<Record<string, unknown>> = []
  provider.postMessage = (message) => void messages.push(message as Record<string, unknown>)
  return { internal, messages, client, reloads }
}

describe("KiloProvider catalog refresh", () => {
  it("drops the old Klepa catalog on account change without reading legacy policy", async () => {
    const pending = Promise.withResolvers<{ data: PermissionManagedState }>()
    let org = "old"
    const { internal, messages, client } = setup(async () => catalog(org))
    await internal.fetchAndSendProviders()
    client.permission.policy = () => pending.promise
    const first = internal.fetchAndSendProviders()
    await withAccountTransition(async () => {
      expect(internal.cachedProvidersMessage).toBeNull()
      expect(messages.at(-1)).toEqual({ type: "providersReset" })
      org = "new"
    })
    pending.resolve({
      data: {
        status: "active",
        organization: "old",
        revision: 1,
        unrestricted: false,
        client_configuration: { disable_client_byok: true },
      },
    })
    await first
    client.permission.policy = async () => ({ data: { status: "personal" } })
    await internal.fetchAndSendProviders()
    expect(messages.filter((msg) => msg.type === "providersLoaded").map((msg) => msg.defaults)).toEqual([
      { klepa: "old/model", external: "model" },
      { klepa: "new/model", external: "model" },
    ])
    expect(messages.at(-1)).toMatchObject({ organizationId: null, byokRestricted: undefined })
    expect(client.kilo.authStatus).not.toHaveBeenCalled()
  })

  it("invalidates cached Klepa data before another account refresh", async () => {
    const { internal, messages } = setup(async () => catalog("account"))
    await internal.fetchAndSendProviders()
    expect(internal.cachedProvidersMessage).toMatchObject({
      organizationId: null,
      ready: true,
      authStates: { klepa: "api" },
      defaultSelection: { providerID: "klepa", modelID: "openai/gpt-astra-latest" },
      defaults: { klepa: "account/model" },
    })
    expect(JSON.stringify(messages)).not.toContain("test-key")

    internal.invalidateProviders()

    expect(internal.cachedProvidersMessage).toBeNull()
    expect(messages.at(-1)).toEqual({ type: "providersLoading" })
  })

  it("publishes only the newest catalog and recommendation after a queued switch", async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalog>>()
    const started = Promise.withResolvers<void>()
    let account = "a"
    let calls = 0
    const { internal, messages } = setup(async () => {
      calls++
      if (calls !== 1) return catalog(account)
      started.resolve()
      return first.promise
    })

    const before = internal.fetchAndSendProviders()
    await started.promise
    account = "b"
    const after = internal.fetchAndSendProviders()
    first.resolve(catalog("a"))
    await Promise.all([before, after])

    expect(calls).toBe(2)
    expect(messages).toHaveLength(1)
    expect(messages.at(0)).toMatchObject({
      type: "providersLoaded",
      organizationId: null,
      ready: true,
      defaults: { klepa: "b/model" },
      providers: { klepa: { models: { "b/model": { id: "b/model" } } } },
    })
  })

  it.each([false, true])("preserves a queued refresh through auth invalidation (failure: %s)", async (fail) => {
    const first = Promise.withResolvers<ReturnType<typeof catalog>>()
    let account = "a"
    let calls = 0
    const { internal, messages } = setup(async () => (++calls === 1 ? first.promise : catalog(account)))
    const before = internal.fetchAndSendProviders()
    const queued = internal.fetchAndSendProviders()

    account = "b"
    internal.authCtx.invalidateProviders()
    if (fail) first.reject(new Error("Old catalog unavailable"))
    if (!fail) first.resolve(catalog("a"))
    await Promise.all([before, queued])

    expect(calls).toBe(2)
    expect(messages).toHaveLength(2)
    expect(messages.at(0)).toEqual({ type: "providersLoading" })
    expect(messages.at(-1)).toMatchObject({
      type: "providersLoaded",
      organizationId: null,
      ready: true,
      defaults: { klepa: "b/model" },
      providers: { klepa: { models: { "b/model": { id: "b/model" } } }, external },
    })
  })

  it.each(["global.disposed", "server.instance.disposed"])(
    "%s restores a fresh catalog without waiting for config",
    async (type) => {
      const config = Promise.withResolvers<{ data: Config }>()
      const { internal, messages, client, reloads } = setup(async () => catalog("account"))
      const preference = { model: "external/model" }
      internal.cachedConfigMessage = { config: preference }
      client.config.get = () => config.promise
      await internal.fetchAndSendProviders()
      const fresh = internal.cachedProvidersMessage

      internal.handleEvent(
        { type, properties: { directory: "/repo" } },
        type === "global.disposed" ? "global" : "/repo",
      )
      try {
        expect(messages.at(-1)).toEqual({ type: "providersLoading" })
        expect(internal.providersRefresh).not.toBeNull()
        await internal.providersRefresh

        expect(internal.cachedProvidersMessage).toEqual(fresh)
        expect(messages.at(-1)).toMatchObject({
          type: "providersLoaded",
          ready: true,
          providers: { external },
          defaultSelection: { providerID: "external", modelID: "model" },
        })
        expect(messages.some((message) => message.type === "configLoaded")).toBe(false)
        expect(internal.cachedConfigMessage).toEqual({ config: preference })
      } finally {
        config.resolve({ data: preference })
        await Promise.all(reloads)
      }
      expect(internal.cachedProvidersMessage).toEqual(fresh)
    },
  )

  it("global disposal invalidates every view and publishes only the new account while config is delayed", async () => {
    const config = Promise.withResolvers<{ data: Config }>()
    const first = Promise.withResolvers<ReturnType<typeof catalog>>()
    let account = "a"
    let delayed = false
    const views = Array.from({ length: 2 }, () =>
      setup(async () => (delayed && account === "a" ? first.promise : catalog(account))),
    )
    await Promise.all(views.map((view) => view.internal.fetchAndSendProviders()))
    delayed = true
    const pending = views.map((view) => view.internal.fetchAndSendProviders())
    const queued = views.map((view) => view.internal.fetchAndSendProviders())
    account = "b"
    views.at(0)!.internal.authCtx.invalidateProviders()
    for (const view of views) {
      view.client.config.get = () => config.promise
      view.internal.handleEvent({ type: "global.disposed", properties: {} }, "global")
      expect(view.internal.cachedProvidersMessage).toBeNull()
      expect(view.messages.at(-1)).toEqual({ type: "providersLoading" })
    }
    first.resolve(catalog("a"))
    try {
      await Promise.all([...pending, ...queued])
      for (const view of views) {
        expect(view.messages.filter((message) => message.type === "providersLoaded")).toHaveLength(2)
        expect(view.internal.cachedProvidersMessage).toMatchObject({
          organizationId: null,
          ready: true,
          defaults: { klepa: "b/model" },
          providers: { klepa: { models: { "b/model": { id: "b/model" } } }, external },
        })
        expect(view.messages.some((message) => message.type === "configLoaded")).toBe(false)
      }
    } finally {
      config.resolve({ data: {} })
      await Promise.all(views.flatMap((view) => view.reloads))
    }
  })

  it("cannot republish an in-flight old catalog after invalidation", async () => {
    const first = Promise.withResolvers<ReturnType<typeof catalog>>()
    const { internal, messages } = setup(() => first.promise)
    const pending = internal.fetchAndSendProviders()

    internal.invalidateProviders()
    first.resolve(catalog("old"))
    await pending

    expect(messages).toEqual([{ type: "providersLoading" }])
    expect(internal.cachedProvidersMessage).toBeNull()
  })

  it("does not restore an old catalog when the new account cannot load", async () => {
    let fail = false
    const { internal, messages } = setup(async () => {
      if (fail) throw new Error("Catalog unavailable")
      return catalog("old")
    })
    await internal.fetchAndSendProviders()
    internal.invalidateProviders()
    fail = true
    await internal.fetchAndSendProviders()

    const loads = messages.filter((message) => message.type === "providersLoaded")
    expect(
      loads.filter((message) => message.providers && Object.keys(message.providers as object).length > 0),
    ).toHaveLength(1)
    expect(messages.at(-1)).toMatchObject({ type: "providersLoaded", providers: {} })
    expect(messages.at(-1)).toMatchObject({ type: "providersLoaded", providers: {}, loadFailed: true })
    expect(internal.cachedProvidersMessage).toBeNull()
  })

  it("ignores the legacy gateway even if the server advertises it alongside Klepa", async () => {
    const result = catalog("current")
    const legacy = { id: "kilo", name: "Kilo Gateway", models: { model: { id: "model" } } }
    const { internal, client, messages } = setup(async () => ({
      data: {
        ...result.data,
        all: [...result.data.all, legacy],
        connected: [...result.data.connected, "kilo"],
        default: { ...result.data.default, kilo: "model" },
      },
    }))
    await internal.fetchAndSendProviders()
    expect(client.kilo.authStatus).not.toHaveBeenCalled()
    expect(messages.at(-1)).toMatchObject({ ready: true, organizationId: null, connected: ["klepa", "external"] })
    expect(messages.at(-1)?.defaults).toEqual(result.data.default)
    expect(messages.at(-1)?.providers).not.toHaveProperty("kilo")
  })

  it("preserves the Klepa failure for the picker and cancels the retry once it recovers", async () => {
    const failure = { providerID: "klepa", kind: "http", status: 503 }
    let offline = true
    const { internal, messages } = setup(async () => ({
      data: { ...catalog("current").data, failures: offline ? [failure] : [] },
    }))
    const cancel = mock(() => {})
    const schedule = mock(() => cancel)
    internal.catalogRetry.dispose()
    internal.catalogRetry = createCatalogRetry({ refresh: () => void internal.fetchAndSendProviders(), schedule })
    await internal.fetchAndSendProviders()
    expect(messages.at(-1)).toMatchObject({ failures: [failure] })
    expect(schedule).toHaveBeenCalledTimes(1)
    offline = false
    await internal.fetchAndSendProviders()
    expect(messages.at(-1)).toMatchObject({ failures: [] })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it("does not keep retrying invalid Klepa credentials", async () => {
    const { internal } = setup(async () => ({
      data: { ...catalog("current").data, failures: [{ providerID: "klepa", kind: "unauthorized", status: 401 }] },
    }))
    const schedule = mock(() => () => {})
    internal.catalogRetry.dispose()
    internal.catalogRetry = createCatalogRetry({ refresh: () => void internal.fetchAndSendProviders(), schedule })
    await internal.fetchAndSendProviders()
    expect(schedule).not.toHaveBeenCalled()
  })

  it("does not schedule gateway retries for a legacy catalog failure", async () => {
    const { internal, messages } = setup(async () => ({
      data: { ...catalog("current").data, failed: ["kilo"] },
    }))
    const schedule = mock(() => () => {})
    internal.catalogRetry.dispose()
    internal.catalogRetry = createCatalogRetry({ refresh: () => void internal.fetchAndSendProviders(), schedule })
    await internal.fetchAndSendProviders()
    expect(messages.at(-1)).toMatchObject({
      type: "providersLoaded",
      kiloUnavailable: false,
      defaults: { klepa: "current/model" },
    })
    expect(schedule).not.toHaveBeenCalled()
  })

  it("marks an initial failure for retry on reconnect and clears the retry flag after recovery", async () => {
    let offline = true
    const { internal, messages } = setup(async () => {
      if (offline) throw new Error("offline")
      return catalog("recovered")
    })
    await internal.fetchAndSendProviders()
    expect(internal.providersRetry).toBe(true)
    expect(messages.at(-1)).toMatchObject({ type: "providersLoaded", loadFailed: true, ready: false })
    offline = false
    await internal.fetchAndSendProviders()
    expect(internal.providersRetry).toBe(false)
    expect(messages.at(-1)).toMatchObject({ type: "providersLoaded", defaults: { klepa: "recovered/model" } })
  })

  it("refreshes providers when the model catalog is refreshed", async () => {
    let account = "a"
    const { internal, messages } = setup(async () => catalog(account))
    await internal.fetchAndSendProviders()
    account = "b"
    internal.handleEvent({ type: "models-dev.refreshed", properties: {} }, "global")
    expect(internal.providersRefresh).not.toBeNull()
    await internal.providersRefresh
    expect(messages.at(-1)).toMatchObject({
      type: "providersLoaded",
      organizationId: null,
      defaults: { klepa: "b/model" },
    })
  })
})
