// kilocode_change - new file
import { Config } from "@/config/config"
import { ModelCache } from "./model-cache"
import * as Core from "@opencode-ai/core/models-dev"
import { Context, Effect, Layer } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder" // kilocode_change
import { AI_SDK_PROVIDERS, PROMPTS } from "@kilocode/kilo-gateway"
import {
  GPT_CHAT_BY_API_BASE,
  GPT_CHAT_BY_ENV_KEY,
  GPT_CHAT_BY_PROVIDER_ID,
} from "@/kilocode/provider/gpt-chat-by"
import * as UtsGateway from "@/kilocode/provider/uts-gateway"

export const Model = Core.Model
export type Model = Core.Model
export const Provider = Core.Provider
export type Provider = Core.Provider
export const CatalogModelStatus = Core.CatalogModelStatus
export type CatalogModelStatus = Core.CatalogModelStatus

export type Member =
  | { status: "personal" }
  | { status: "unavailable"; message?: string; failure?: UtsGateway.CatalogFailure }
  | { status: "member"; scope: string; stamp: string; models: Provider["models"] }
  | UtsGateway.ManagedCatalog
  | UtsGateway.AnonymousCatalog

export interface Interface extends Core.Interface {
  readonly get: (scoped?: Member) => ReturnType<Core.Interface["get"]>
  readonly member: () => Effect.Effect<Member> // kilocode_change
  readonly getFailure: ModelCache.Interface["getFailure"]
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ModelsDev") {}

export const layer: Layer.Layer<Service, never, Core.Service | Config.Service | ModelCache.Service> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const core = yield* Core.Service
    const config = yield* Config.Service
    const cache = yield* ModelCache.Service

    const member = Effect.fn("ModelsDev.member")(function* (): Effect.fn.Return<Member> {
      return { status: "personal" }
    })

    const get = Effect.fn("ModelsDev.get")(function* (_known?: Member) {
      const cfg = yield* config.get()
      const opts = cfg.provider?.[GPT_CHAT_BY_PROVIDER_ID]?.options
      const api = opts?.baseURL ?? GPT_CHAT_BY_API_BASE
      const fetch = opts?.baseURL ? { baseURL: opts.baseURL } : {}
      const models = yield* cache.refresh(GPT_CHAT_BY_PROVIDER_ID, fetch).pipe(Effect.catch(() => Effect.succeed({})))

      const providers: Record<string, Core.Provider> = {
        [GPT_CHAT_BY_PROVIDER_ID]: {
          id: GPT_CHAT_BY_PROVIDER_ID,
          name: "Klepa",
          env: [GPT_CHAT_BY_ENV_KEY],
          api,
          npm: "@ai-sdk/openai-compatible",
          models,
        },
      }

      return providers
    })

    return Service.of({ get, member, refresh: core.refresh, getFailure: cache.getFailure })
  }),
)

export const defaultLayer: Layer.Layer<Service> = Layer.suspend(() => AppNodeBuilder.build(node)) // kilocode_change - build from the LayerNode graph

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Core.node, Config.node, ModelCache.node],
})

export { AI_SDK_PROVIDERS, PROMPTS }
export * as ModelsDev from "./models"
