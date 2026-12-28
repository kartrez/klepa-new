export type KlepaBillingMode = "subscription" | "balance"

export function klepaBillingMode(value: unknown): KlepaBillingMode | undefined {
  return value === "subscription" || value === "balance" ? value : undefined
}

export function sessionBillingMode(
  saved: unknown,
  existing: boolean,
  active: boolean,
  providerID: string | undefined,
): KlepaBillingMode | undefined {
  if (providerID && providerID !== "klepa" && providerID !== "gpt-chat-by") return undefined
  return klepaBillingMode(saved) ?? (!existing && active ? "subscription" : undefined)
}
