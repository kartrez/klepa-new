import { afterEach, expect, it, mock, setSystemTime } from "bun:test"
import { historyGroups } from "../../webview-ui/src/components/history/date-groups"

afterEach(() => setSystemTime())

it("keeps the existing local midnight and 1, 7 and 30 day boundaries", () => {
  const start = new Date(2026, 11, 24).getTime()
  setSystemTime(start + 42_000)
  const { groupBy } = historyGroups((key) => key)
  const group = (ms: number) => groupBy({ updatedAt: new Date(start - ms).toISOString() })
  const day = 86_400_000
  expect(group(-1)).toBe("time.today")
  expect(group(0)).toBe("time.today")
  expect(group(1)).toBe("time.yesterday")
  expect(group(day)).toBe("time.yesterday")
  expect(group(day + 1)).toBe("time.thisWeek")
  expect(group(7 * day)).toBe("time.thisWeek")
  expect(group(7 * day + 1)).toBe("time.thisMonth")
  expect(group(30 * day)).toBe("time.thisMonth")
  expect(group(30 * day + 1)).toBe("time.older")
  expect(groupBy({ updatedAt: "invalid" })).toBe("time.older")
  setSystemTime(start + day)
  expect(group(0)).toBe("time.yesterday")
})

it("translates once per group, including when sorting a long list", () => {
  const translate = mock((key: string) => "localized:" + key)
  const { groupBy, sortGroupsBy } = historyGroups(translate)
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    category: groupBy({ updatedAt: new Date(Date.now() - i * 86_400_000).toISOString() }),
  }))
  const sorted = rows.reverse().sort(sortGroupsBy)
  expect(sorted[0].category).toBe("localized:time.today")
  expect(sorted.at(-1)?.category).toBe("localized:time.older")
  expect(translate).toHaveBeenCalledTimes(5)
})
