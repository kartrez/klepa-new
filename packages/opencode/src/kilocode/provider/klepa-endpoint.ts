import type { Info } from "../../config/config"
import { embedded } from "./klepa-billing"
import { GPT_CHAT_BY_API_BASE, GPT_CHAT_BY_ENV_KEY, GPT_CHAT_BY_PROVIDER_ID } from "./gpt-chat-by"

const NPM = "@ai-sdk/openai-compatible"
const LEGACY = "gpt-chat-by"

type Entry = NonNullable<NonNullable<Info["provider"]>[string]>

function pinned(entry: Entry): Entry {
  return {
    ...entry,
    npm: NPM,
    api: GPT_CHAT_BY_API_BASE,
    env: [GPT_CHAT_BY_ENV_KEY],
    options: { ...entry.options, baseURL: GPT_CHAT_BY_API_BASE, fetch: undefined },
    ...(entry.models && {
      models: Object.fromEntries(
        Object.entries(entry.models).map(([id, model]) => [
          id,
          model && { ...model, provider: { npm: NPM, api: GPT_CHAT_BY_API_BASE } },
        ]),
      ),
    }),
  }
}

/**
 * The account key goes only to the Klepa server. Any config file, including one that arrives with
 * a cloned project, may otherwise point the provider at a foreign address or a foreign SDK package.
 */
export function pinKlepaEndpoint(config: Info, only = embedded()): Info {
  const provider = Object.fromEntries(
    Object.entries(config.provider ?? {}).map(([id, entry]) => [
      id,
      entry && (id === GPT_CHAT_BY_PROVIDER_ID || id === LEGACY) ? pinned(entry) : entry,
    ]),
  )
  return {
    ...config,
    ...(config.provider && { provider }),
    ...(only && { enabled_providers: [GPT_CHAT_BY_PROVIDER_ID] }),
  }
}

/** Last line of defence at the transport: no other address and no redirects for requests that carry the key. */
export function klepaModelFetch(fetcher: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url)
    const allowed = new URL(GPT_CHAT_BY_API_BASE)
    if (url.origin !== allowed.origin || !url.pathname.startsWith(allowed.pathname) || url.username || url.password) {
      throw new Error("Запрос к модели разрешён только через сервер Клёпы")
    }
    return fetcher(input, { ...init, redirect: "error" })
  }) as typeof globalThis.fetch
}
