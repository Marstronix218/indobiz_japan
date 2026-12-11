import Anthropic from "@anthropic-ai/sdk"
import { xWeightedLength } from "./x-text"

/**
 * 記事の「日本企業への影響」(180〜220字)を、Xの親ポストに収まる長さへClaudeで縮める。
 *
 * 長すぎたら超過字数を伝えて1回だけやり直す。それでも使えなければ null を返し、
 * 呼び出し側は本記事のポイントに戻す(フェイルオープン: 投稿は止めない)。
 * 原文を機械的に切り詰めないのは、「直接の影響は確認できない」のような前置きや
 * 背景説明の1文目だけが残り、示唆として読めない投稿になるため。
 */
const INSIGHT_TIMEOUT_MS = 20_000
/** モデルは字数を多めに出しがちなので、依頼する字数は上限より少し短くする。 */
const LENGTH_MARGIN = 0.85

const SYSTEM_PROMPT = `あなたは日本企業向けインドビジネスニュースサイトの編集者です。
記事の「日本企業への影響」を、X(旧Twitter)投稿用に短く言い直します。

ルール:
- 与えられた文章にある内容だけを使う。数字・社名・制度名を足したり変えたりしない。
- 日本企業の読者が「自社に何の関係があるか」を一読で掴める書き方にする。商機とリスクの両方があれば両方残す。
- 「現時点で直接の影響は確認できない」のような前置きや、背景の説明は省き、注視点・商機・リスクから書き始める。
- 文章に具体的な注視点・商機・リスクが無く「影響は確認できない」としか言っていない場合は、「なし」とだけ出力する。
- 煽り・断定しすぎ・絵文字・ハッシュタグ・URLは使わない。
- 出力は本文のみ(前置き・引用符・見出しなし)。`

type MessagesClient = Pick<Anthropic, "messages">

export async function condenseInsightForX(
  impact: string,
  maxWeight: number,
  options: { client?: MessagesClient; model?: string } = {},
): Promise<string | null> {
  // 日本語は句読点も重み2なので、半分にすれば字数になる。
  const targetChars = Math.floor((maxWeight / 2) * LENGTH_MARGIN)
  if (targetChars < 20) return null

  let client = options.client
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) return null
    client = new Anthropic({ apiKey, maxRetries: 1 })
  }
  const model = options.model ?? process.env.LLM_MODEL_ANTHROPIC ?? "claude-sonnet-4-6"

  const messages: Array<{ role: "user" | "assistant"; content: string }> = [
    {
      role: "user",
      content: `次の文章を${targetChars}字以内(句読点込み)、1〜2文に要約してください。\n\n${impact}`,
    },
  ]

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = cleanInsight(await callOnce(client, model, messages))
      // 「なし」= 示唆として書ける中身が無い。呼び出し側で本記事のポイントに戻す。
      if (!text || text.startsWith("なし") || /https?:\/\/|#/.test(text)) break
      const weight = xWeightedLength(text)
      if (weight <= maxWeight) return text
      const overChars = Math.ceil((weight - maxWeight) / 2)
      console.warn(`[x-insight] attempt ${attempt + 1} too long by ~${overChars} chars`)
      messages.push(
        { role: "assistant", content: text },
        {
          role: "user",
          content: `長すぎます(約${overChars}字超過)。${targetChars}字以内に収まるよう、もっと短くしてください。`,
        },
      )
    }
  } catch (error) {
    console.warn("[x-insight] LLM failed:", error instanceof Error ? error.message : error)
  }
  return null
}

async function callOnce(
  client: MessagesClient,
  model: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<string> {
  const request = {
    model,
    max_tokens: 400,
    // 短い書き換えなので思考は不要(既定の adaptive thinking だと遅くなる)。
    thinking: { type: "disabled" },
    system: SYSTEM_PROMPT,
    messages,
  } as unknown as Anthropic.MessageCreateParamsNonStreaming
  const response = await client.messages.create(request, { timeout: INSIGHT_TIMEOUT_MS })
  const block = response.content.find((b) => b.type === "text")
  return block && block.type === "text" ? block.text : ""
}

function cleanInsight(raw: string): string {
  return raw
    .trim()
    .replace(/^[「『"]+|[」』"]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
}
