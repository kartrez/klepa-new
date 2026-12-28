const keys = ["time.today", "time.yesterday", "time.thisWeek", "time.thisMonth", "time.older"] as const
const day = 86_400_000

export function historyGroups(translate: (key: (typeof keys)[number]) => string) {
  const labels = keys.map((key) => translate(key))
  const rank = new Map(labels.map((label, index) => [label, index]))

  function groupBy(session: { updatedAt: string }) {
    // The panel can stay mounted past midnight. Use the local day of each grouping pass.
    const age = new Date().setHours(0, 0, 0, 0) - Date.parse(session.updatedAt)
    if (age <= 0) return labels[0]
    if (age <= day) return labels[1]
    if (age <= 7 * day) return labels[2]
    if (age <= 30 * day) return labels[3]
    return labels[4]
  }

  function sortGroupsBy(a: { category: string }, b: { category: string }) {
    return (rank.get(a.category) ?? 99) - (rank.get(b.category) ?? 99)
  }

  return { groupBy, sortGroupsBy }
}
