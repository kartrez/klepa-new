import { expect, test } from "bun:test"
import { noticeAction, parseNotice } from "../../src/shared/model-notice"

const notice = {
  id: "01900000-0000-7000-8000-000000000001",
  message: "Появилась новая модель!",
  modelId: "klepa/free",
  modelName: "Klepa Free",
  isFree: true,
  expiresAt: new Date(Date.now() + 60000).toISOString(),
}

test("only free models get the free action, ignoring unexpected fields", () => {
  const free = parseNotice({ notice: { ...notice, url: "invalid" } })
  expect(free).toEqual({ ...notice, expiresAt: Date.parse(notice.expiresAt) })
  expect(noticeAction(free!)).toBe("Попробовать бесплатно")
  const paid = parseNotice({ notice: { ...notice, modelId: "qwen/max-latest", isFree: false } })
  expect(noticeAction(paid!)).toBe("Выбрать модель")
})

test("hide missing, expired and malformed notices", () => {
  for (const data of [
    null,
    {},
    { notice: null },
    ...[
      { expiresAt: "invalid" },
      { expiresAt: "2020-01-01" },
      { modelId: "" },
      { message: "\u001b[0m" },
      { message: "a".repeat(161) },
      { isFree: "false" },
      { modelName: "a\nb" },
    ].map((invalid) => ({ notice: { ...notice, ...invalid } })),
  ]) {
    expect(parseNotice(data)).toBeUndefined()
  }
})
