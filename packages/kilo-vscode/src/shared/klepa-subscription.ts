export type KlepaSubscriptionWindow = "h5" | "d7" | "d30"

export type KlepaSubscriptionStatus =
  | { status: "signed-out" | "loading" | "unavailable" }
  | {
      status: "ready"
      enabled: boolean
      canPurchase: boolean
      canRenew: boolean
      canUpgrade: boolean
      canRequest: boolean
      userState: {
        isActive: boolean
        planName: string
        expiredAt: string
        windows: Record<KlepaSubscriptionWindow, { remainingPercent: number; resetAt: string | null }>
      } | null
    }
