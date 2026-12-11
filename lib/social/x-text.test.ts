import assert from "node:assert/strict"
import { test } from "node:test"
import {
  X_MAX_WEIGHTED_LENGTH,
  X_INSIGHT_HEADING,
  composeXPost,
  jstDateKey,
  postSlotFor,
  truncateToWeight,
  xPostBodyBudget,
  xWeightedLength,
} from "./x-text.ts"

test("weights latin as 1, Japanese as 2, URLs as 23", () => {
  assert.equal(xWeightedLength("abc"), 3)
  assert.equal(xWeightedLength("インド"), 6)
  assert.equal(xWeightedLength("https://example.com/a/very/long/path/that/is/long"), 23)
  assert.equal(xWeightedLength("見て https://example.com"), 2 + 2 + 1 + 23)
})

test("truncateToWeight keeps within budget and adds an ellipsis", () => {
  const out = truncateToWeight("あいうえおかきくけこ", 10)
  assert.equal(out, "あいうえ…")
  assert.ok(xWeightedLength(out) <= 10)
  assert.equal(truncateToWeight("short", 10), "short")
})

const URL = "https://indobiz-japan.launchers-g.com/article/0b7c1e1c-1111-2222-3333-444455556666/india-semiconductor-packaging"

test("post keeps title, insight and link; no hashtags by default", () => {
  const text = composeXPost({
    title: "インド政府、半導体支援の第2弾",
    categoryLabel: "経済",
    bodyHeading: X_INSIGHT_HEADING,
    body: "後工程の部材・検査に商機。",
    url: URL,
  })
  assert.equal(
    text,
    `【経済】インド政府、半導体支援の第2弾\n\n▶日本企業への示唆\n後工程の部材・検査に商機。\n\n▼詳細はこちら(全文無料)\n${URL}`,
  )
})

test("no body means no heading", () => {
  const text = composeXPost({ title: "見出し", bodyHeading: X_INSIGHT_HEADING, url: URL })
  assert.equal(text, `見出し\n\n▼詳細はこちら(全文無料)\n${URL}`)
})

test("hashtags are appended only when given", () => {
  const text = composeXPost({ title: "見出し", url: URL, hashtags: ["#インド"] })
  assert.ok(text.endsWith(`${URL}\n\n#インド`))
})

test("long body is truncated but title and URL survive", () => {
  const text = composeXPost({
    title: "インド準備銀行が政策金利を据え置き、インフレ見通しを上方修正",
    categoryLabel: "経済",
    bodyHeading: X_INSIGHT_HEADING,
    body: "あ".repeat(300),
    url: URL,
  })
  assert.ok(xWeightedLength(text) <= X_MAX_WEIGHTED_LENGTH, `got ${xWeightedLength(text)}`)
  assert.ok(text.startsWith("【経済】インド準備銀行が"))
  assert.ok(text.includes(X_INSIGHT_HEADING) && text.includes("…"))
  assert.ok(text.endsWith(URL))
})

test("absurdly long title is truncated, body dropped, URL kept", () => {
  const text = composeXPost({
    title: "見".repeat(200),
    categoryLabel: "社会・文化",
    bodyHeading: X_INSIGHT_HEADING,
    body: "示唆",
    url: URL,
  })
  assert.ok(xWeightedLength(text) <= X_MAX_WEIGHTED_LENGTH, `got ${xWeightedLength(text)}`)
  assert.ok(!text.includes("示唆"))
  assert.ok(text.endsWith(URL))
})

test("body budget is exactly what fits", () => {
  const input = { title: "インド政府、半導体支援の第2弾", categoryLabel: "経済", bodyHeading: X_INSIGHT_HEADING }
  const budget = xPostBodyBudget(input)
  const body = "あ".repeat(Math.floor(budget / 2))
  const text = composeXPost({ ...input, body, url: URL })
  assert.ok(text.includes(body), "body at budget must not be truncated")
  assert.ok(xWeightedLength(text) <= X_MAX_WEIGHTED_LENGTH)
})

test("jstDateKey rolls over at 15:00 UTC", () => {
  assert.equal(jstDateKey(new Date("2026-11-23T14:59:59Z")), "2026-11-23")
  assert.equal(jstDateKey(new Date("2026-11-23T15:00:00Z")), "2026-11-24")
  assert.equal(jstDateKey(new Date("2026-11-23T22:05:00Z")), "2026-11-24")
})

test("postSlotFor maps JST time of day to a slot", () => {
  // 2026-11-25 07:00 / 07:14 / 12:15 / 12:29 / 21:00 / 21:14 JST
  assert.equal(postSlotFor(new Date("2026-11-24T22:00:00Z")), "morning")
  assert.equal(postSlotFor(new Date("2026-11-24T22:14:00Z")), "morning")
  assert.equal(postSlotFor(new Date("2026-11-25T03:15:00Z")), "noon")
  assert.equal(postSlotFor(new Date("2026-11-25T03:29:00Z")), "noon")
  assert.equal(postSlotFor(new Date("2026-11-25T12:00:00Z")), "evening")
  assert.equal(postSlotFor(new Date("2026-11-25T12:14:00Z")), "evening")
})
