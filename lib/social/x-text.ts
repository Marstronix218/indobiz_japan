/**
 * X(旧Twitter)投稿文の組み立てと文字数計算。純粋関数のみ(テスト: x-text.test.ts)。
 *
 * Xの上限は「重み付き」280。twitter-text v3 の規則に合わせ、
 * ラテン文字など一部の範囲は1、それ以外(日本語・絵文字など)は2、
 * URLは長さに関係なく t.co 短縮後の23として数える。
 */

export const X_MAX_WEIGHTED_LENGTH = 280
export const X_URL_WEIGHT = 23

/** twitter-text v3 で重み1になるコードポイント範囲。 */
const LIGHT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
]

function charWeight(codePoint: number): number {
  for (const [start, end] of LIGHT_RANGES) {
    if (codePoint >= start && codePoint <= end) return 1
  }
  return 2
}

const URL_PATTERN = /https?:\/\/[^\s]+/g

/**
 * Xの重み付き文字数。絵文字の結合シーケンスはXでは2だが、ここでは
 * コードポイントごとに数えるので多めに出る(上限超過を起こさない側に倒れる)。
 */
export function xWeightedLength(text: string): number {
  const normalized = text.normalize("NFC")
  let total = 0
  let lastIndex = 0
  for (const match of normalized.matchAll(URL_PATTERN)) {
    total += plainWeight(normalized.slice(lastIndex, match.index))
    total += X_URL_WEIGHT
    lastIndex = (match.index ?? 0) + match[0].length
  }
  total += plainWeight(normalized.slice(lastIndex))
  return total
}

function plainWeight(text: string): number {
  let total = 0
  for (const char of text) total += charWeight(char.codePointAt(0) ?? 0)
  return total
}

/** 重み付きで `maxWeight` 以内に収まるよう末尾を「…」で切る。 */
export function truncateToWeight(text: string, maxWeight: number): string {
  if (plainWeight(text) <= maxWeight) return text
  const ellipsis = "…"
  const budget = maxWeight - plainWeight(ellipsis)
  if (budget <= 0) return ""
  let used = 0
  let out = ""
  for (const char of text) {
    const w = charWeight(char.codePointAt(0) ?? 0)
    if (used + w > budget) break
    used += w
    out += char
  }
  return out.trimEnd() + ellipsis
}

export interface XPostInput {
  title: string
  /** 表示用カテゴリ名(例: "経済")。 */
  categoryLabel?: string
  /** 見出しの次に置く本文。日本企業への示唆、無ければ本記事のポイントなど。 */
  body?: string
  /** 本文の前に付ける見出し(例: "▶日本企業への示唆")。本文が無ければ出さない。 */
  bodyHeading?: string
  /** 記事の絶対URL。 */
  url: string
  /** 既定は無し(文字数を示唆に回すため)。 */
  hashtags?: readonly string[]
}

export const X_INSIGHT_HEADING = "▶日本企業への示唆"
const LINK_LABEL = "▼詳細はこちら(全文無料)"

/**
 * 1件の投稿文を組み立てる。記事画像は別途添付する。
 *
 *   【経済】見出し
 *
 *   ▶日本企業への示唆
 *   示唆の本文
 *
 *   ▼詳細はこちら(全文無料)
 *   https://...
 *
 * 画像を添付した投稿ではXはリンクカードを出さないので、末尾のURLも本文に残る。
 * 文字数が足りないときは本文 → 見出しの順に短くする。URLは必ず残す。
 */
export function composeXPost(input: XPostInput): string {
  const hashtags = (input.hashtags ?? []).join(" ")
  const prefix = input.categoryLabel ? `【${input.categoryLabel}】` : ""
  const title = input.title.trim()
  const body = (input.body ?? "").trim().replace(/\s+/g, " ")
  const heading = input.bodyHeading?.trim() ?? ""
  const link = `${LINK_LABEL}\n${input.url}`

  const build = (t: string, b: string) =>
    [`${prefix}${t}`, b ? [heading, b].filter(Boolean).join("\n") : "", link, hashtags]
      .filter(Boolean)
      .join("\n\n")

  const full = build(title, body)
  if (xWeightedLength(full) <= X_MAX_WEIGHTED_LENGTH) return full

  // 本文を残り枠に合わせて切る。短くなりすぎるなら丸ごと落とす。
  const bodyBudget = X_MAX_WEIGHTED_LENGTH - (xWeightedLength(build(title, "x")) - 1)
  const MIN_BODY_WEIGHT = 40
  if (body && bodyBudget >= MIN_BODY_WEIGHT) return build(title, truncateToWeight(body, bodyBudget))
  const withoutBody = build(title, "")
  if (xWeightedLength(withoutBody) <= X_MAX_WEIGHTED_LENGTH) return withoutBody

  // 見出しだけで溢れる極端なケース。
  const titleBudget = X_MAX_WEIGHTED_LENGTH - xWeightedLength(build("", ""))
  return build(truncateToWeight(title, titleBudget), "")
}

/**
 * 本文に使える重み付き文字数(見出し・カテゴリ・示唆見出し・リンクを除いた残り)。
 * 示唆をLLMで縮めるときの上限に使う。
 */
export function xPostBodyBudget(input: Omit<XPostInput, "body" | "url">): number {
  const probe = composeXPost({ ...input, body: "x", url: "https://example.com" })
  return X_MAX_WEIGHTED_LENGTH - (xWeightedLength(probe) - 1)
}

/** 日本時間の日付(YYYY-MM-DD)。1日1投稿の判定キーに使う。 */
export function jstDateKey(date: Date): string {
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  return jst.toISOString().slice(0, 10)
}

export type PostSlot = "morning" | "noon" | "evening"

/**
 * 実行時刻(JST)から投稿枠を決める。スケジュールは 7:00 / 12:15 JST(夜の枠は現在スケジュール無し、手動実行用に残す)で、
 * Hobbyは最大15分遅れて起動するので、枠の境目は各時刻から十分離してある。
 * 手動実行(テスト投稿)も、その時刻の枠として数える。
 */
export function postSlotFor(date: Date): PostSlot {
  const jstHour = new Date(date.getTime() + 9 * 60 * 60 * 1000).getUTCHours()
  if (jstHour < 10) return "morning"
  if (jstHour < 17) return "noon"
  return "evening"
}
