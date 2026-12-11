import { oauth1AuthorizationHeader, type OAuth1Credentials } from "./x-oauth"

const X_TWEETS_ENDPOINT = "https://api.x.com/2/tweets"
/** v2 の単発アップロード。OAuth 1.0a(UserToken)対応。JSONなら media は base64。 */
const X_MEDIA_UPLOAD_ENDPOINT = "https://api.x.com/2/media/upload"
const X_TIMEOUT_MS = 15_000

/** X_API_KEY 等が全部そろっていれば資格情報を返す。1つでも欠けていれば null。 */
export function readXCredentialsFromEnv(): OAuth1Credentials | null {
  const consumerKey = process.env.X_API_KEY?.trim()
  const consumerSecret = process.env.X_API_SECRET?.trim()
  const accessToken = process.env.X_ACCESS_TOKEN?.trim()
  const accessTokenSecret = process.env.X_ACCESS_TOKEN_SECRET?.trim()
  if (!consumerKey || !consumerSecret || !accessToken || !accessTokenSecret) return null
  return { consumerKey, consumerSecret, accessToken, accessTokenSecret }
}

export class XApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message)
    this.name = "XApiError"
  }
}

/** OAuth 1.0a で署名した JSON POST を送り、`data.id` を返す。 */
async function postJson(
  url: string,
  payload: unknown,
  credentials: OAuth1Credentials,
  label: string,
): Promise<{ id: string }> {
  const authorization = oauth1AuthorizationHeader({ method: "POST", url, credentials })

  const response = await fetch(url, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(X_TIMEOUT_MS),
  })

  const body = await response.text()
  if (!response.ok) {
    throw new XApiError(`X ${label} ${response.status}: ${body.slice(0, 500)}`, response.status, body)
  }

  let id: unknown
  try {
    id = (JSON.parse(body) as { data?: { id?: unknown } }).data?.id
  } catch {
    // fallthrough
  }
  if (typeof id !== "string") {
    throw new XApiError(`X ${label} returned no id: ${body.slice(0, 500)}`, response.status, body)
  }
  return { id }
}

/**
 * X API v2 でテキストを投稿し、投稿IDを返す。
 * `replyToId` でその投稿へのリプライに、`mediaIds` で画像付きになる。
 */
export async function postTweet(
  text: string,
  credentials: OAuth1Credentials,
  options: { replyToId?: string; mediaIds?: readonly string[] } = {},
): Promise<{ id: string }> {
  const payload: Record<string, unknown> = { text }
  if (options.replyToId) payload.reply = { in_reply_to_tweet_id: options.replyToId }
  if (options.mediaIds && options.mediaIds.length > 0) {
    payload.media = { media_ids: [...options.mediaIds] }
  }
  return postJson(X_TWEETS_ENDPOINT, payload, credentials, "API")
}

/** Xの画像アップロード上限(tweet_image)。 */
export const X_IMAGE_MAX_BYTES = 5 * 1024 * 1024
const X_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])

/**
 * 画像URLを取得してXへアップロードし、media id を返す(投稿はしない)。
 * 形式・サイズが対象外なら throw する。
 */
export async function uploadImageFromUrl(
  imageUrl: string,
  credentials: OAuth1Credentials,
): Promise<{ id: string }> {
  const image = await fetch(imageUrl, { signal: AbortSignal.timeout(X_TIMEOUT_MS) })
  if (!image.ok) throw new Error(`image fetch ${image.status}: ${imageUrl}`)
  const contentType = (image.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()
  if (!X_IMAGE_TYPES.has(contentType)) throw new Error(`unsupported image type: ${contentType || "unknown"}`)
  const bytes = Buffer.from(await image.arrayBuffer())
  if (bytes.byteLength > X_IMAGE_MAX_BYTES) throw new Error(`image too large: ${bytes.byteLength} bytes`)

  return postJson(
    X_MEDIA_UPLOAD_ENDPOINT,
    { media: bytes.toString("base64"), media_category: "tweet_image" },
    credentials,
    "media upload",
  )
}
