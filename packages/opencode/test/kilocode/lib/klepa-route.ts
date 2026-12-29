import { spyOn } from "bun:test"
import { Effect } from "effect"
import { GPT_CHAT_BY_API_BASE } from "@/kilocode/provider/gpt-chat-by"

/** Klepa models answer only from the Klepa address, so a local test server has to stand behind it. */
export function routeKlepa(url: string) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      const real = globalThis.fetch
      const route = (input: RequestInfo | URL, init?: RequestInit) => {
        const target = input instanceof Request ? input.url : input.toString()
        if (!target.startsWith(GPT_CHAT_BY_API_BASE)) return real(input, init)
        return real(target.replace(GPT_CHAT_BY_API_BASE, `${url}/`), init)
      }
      return spyOn(globalThis, "fetch").mockImplementation(Object.assign(route, { preconnect: real.preconnect }))
    }),
    (spy) => Effect.sync(() => spy.mockRestore()),
  )
}
