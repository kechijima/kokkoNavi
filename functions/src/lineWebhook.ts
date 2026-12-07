import * as crypto from 'crypto'
import * as functions from 'firebase-functions/v1'
import { admin, db } from './firebaseAdmin'
import {
  WebhookEvent,
  TextMessage,
  FollowEvent,
  MessageEvent,
  PostbackEvent,
  messagingApi,
} from '@line/bot-sdk'
import type { Request, Response } from 'firebase-functions/v1'

const getLineClient = () => new messagingApi.MessagingApiClient({
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN ?? '',
})

// LINEからの正規のWebhookリクエストであることを検証する。
// x-line-signatureヘッダー（チャネルシークレットでのHMAC-SHA256署名）が
// 一致しない場合、リクエストボディは第三者による偽装とみなして拒否する。
// これがないと誰でも任意のuserIdになりすましたイベントを送り込める。
function isValidLineSignature(req: Request): boolean {
  const channelSecret = process.env.LINE_CHANNEL_SECRET
  const signature = req.headers['x-line-signature']
  // rawBodyはFirebase Functionsのランタイムが実行時に付与するが、
  // firebase-functions/v1 が re-export する型定義には含まれていないため明示的に取得する
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody
  if (!channelSecret || typeof signature !== 'string' || !rawBody) return false

  const expected = crypto.createHmac('sha256', channelSecret).update(rawBody).digest('base64')
  const expectedBuf = Buffer.from(expected, 'base64')
  const actualBuf = Buffer.from(signature, 'base64')
  if (expectedBuf.length !== actualBuf.length) return false
  return crypto.timingSafeEqual(expectedBuf, actualBuf)
}

// ─── オンボーディング ────────────────────────────

async function getActiveOnboardingFlow() {
  const snap = await db.collection('onboarding_flows')
    .where('isActive', '==', true).limit(1).get()
  if (snap.empty) return null
  return { id: snap.docs[0].id, ...snap.docs[0].data() } as any
}

async function sendNextOnboardingQuestion(client: messagingApi.MessagingApiClient, lineUserId: string, flow: any, stepIndex: number) {
  if (stepIndex >= flow.steps.length) {
    await db.collection('users').doc(lineUserId).update({
      onboardingStatus: 'completed',
      onboardingStep: stepIndex,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    })
    await client.pushMessage({
      to: lineUserId,
      messages: [{
        type: 'text',
        text: '✅ ご回答ありがとうございます！\nあなたに合った情報をお届けします🌸\n\nこれからもよろしくお願いします！',
      }]
    })
    return
  }

  const step = flow.steps[stepIndex]
  if (step.type === 'single' || step.type === 'multi') {
    const quickReplyItems = (step.options ?? []).map((opt: string) => ({
      type: 'action' as const,
      action: { type: 'message' as const, label: opt.length > 20 ? opt.substring(0, 20) : opt, text: opt },
    }))
    await client.pushMessage({
      to: lineUserId,
      messages: [{
        type: 'text',
        text: step.question + (step.type === 'multi' ? '\n（複数選んで送信できます）' : ''),
        quickReply: { items: quickReplyItems.slice(0, 13) },
      } as TextMessage]
    })
  } else {
    await client.pushMessage({
      to: lineUserId,
      messages: [{ type: 'text', text: step.question }]
    })
  }
}

// ─── 支援情報カテゴリ検索 ────────────────────────

async function handleCategorySearch(event: PostbackEvent, client: messagingApi.MessagingApiClient, category: string, filterByTags = true) {
  const lineUserId = event.source.userId
  const userTags = filterByTags && lineUserId
    ? ((await db.collection('users').doc(lineUserId).get()).data()?.tags ?? [])
    : []
  const userTagSet = new Set((Array.isArray(userTags) ? userTags : []).filter((tag): tag is string => typeof tag === 'string' && tag.length > 0))

  const snap = await db.collection('contents')
    .where('category', '==', category)
    .where('status', '==', 'published')
    .limit(50).get()

  const matchedDocs = snap.docs
    .filter(d => {
      if (!filterByTags || userTagSet.size === 0) return true
      const contentTags = d.data().tags
      return !Array.isArray(contentTags) || contentTags.length === 0 || contentTags.some(tag => userTagSet.has(tag))
    })
    .slice(0, 5)

  if (!matchedDocs.length) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'text',
        text: `「${category}」の情報はまだ準備中です🙇\nほかのカテゴリもぜひご覧ください！`,
      }]
    })
    return
  }

  const BASE_URL = 'https://kokkonavi.web.app'

  const bubbles: any[] = matchedDocs.map(d => buildContentBubble(d, BASE_URL))

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [{
      type: 'flex',
      altText: `${category}の支援情報`,
      contents: { type: 'carousel', contents: bubbles },
    }]
  })
}

// ─── イベント検索 ────────────────────────────────

function formatDate(ts: any): string {
  if (!ts) return '日時未定'
  const d = ts.toDate?.() ?? new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// コンテンツのLINEカード（画像・説明・ボタン文言はコンテンツ編集で設定可能）
function buildContentBubble(d: FirebaseFirestore.QueryDocumentSnapshot, baseUrl: string): any {
  const c = d.data()
  const linkUrl = `${baseUrl}/p/${d.id}`
  const summary = (c.lineSummary && String(c.lineSummary).trim())
    ? String(c.lineSummary).trim()
    : String(c.body ?? '').replace(/<[^>]*>/g, '').substring(0, 60) + '…'
  const buttonLabel = (c.lineButtonLabel && String(c.lineButtonLabel).trim())
    ? String(c.lineButtonLabel).trim()
    : '全文を読む 📖'

  const bubble: any = {
    type: 'bubble',
    size: 'kilo',
    body: {
      type: 'box', layout: 'vertical', paddingAll: 'xl',
      contents: [
        { type: 'text', text: `📂 ${c.category ?? ''}`, size: 'xs', color: '#FF8C61' },
        { type: 'text', text: c.title, weight: 'bold', size: 'sm', wrap: true, color: '#333333', margin: 'sm' },
        { type: 'text', text: summary, size: 'xs', wrap: true, color: '#666666', margin: 'sm' },
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: 'lg',
      contents: [{
        type: 'button', height: 'sm', style: 'primary', color: '#FF8C61',
        action: { type: 'uri', label: buttonLabel, uri: linkUrl },
      }],
    },
  }

  // 画像があればカード上部に表示（イベントカードと同様の見た目）
  if (c.imageUrl) {
    bubble.hero = {
      type: 'image', url: c.imageUrl, size: 'full', aspectRatio: '20:13', aspectMode: 'cover',
      action: { type: 'uri', uri: linkUrl },
    }
  }
  return bubble
}

function buildEventBubble(d: FirebaseFirestore.QueryDocumentSnapshot): any {
  const ev = d.data()
  const linkUrl = ev.linkUrl || 'https://www.coccopeer.com/'
  const bodyContents: any[] = [
    { type: 'text', text: '📅 イベント', size: 'xs', color: '#FF8C61' },
    { type: 'text', text: ev.title, weight: 'bold', size: 'sm', wrap: true, color: '#333333', margin: 'sm' },
    { type: 'text', text: `🗓 ${formatDate(ev.startAt)}`, size: 'xs', color: '#666666', margin: 'sm' },
  ]
  if (ev.location) bodyContents.push({ type: 'text', text: `📍 ${ev.location}`, size: 'xs', color: '#666666', margin: 'xs' })
  if (ev.description) bodyContents.push({ type: 'text', text: (ev.description as string).substring(0, 60) + '…', size: 'xs', wrap: true, color: '#888888', margin: 'sm' })
  return {
    type: 'bubble', size: 'kilo',
    body: { type: 'box', layout: 'vertical', paddingAll: 'xl', contents: bodyContents },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: 'lg',
      contents: [{ type: 'button', height: 'sm', style: 'primary', color: '#FF8C61', action: { type: 'uri', label: '詳しく見る 📖', uri: linkUrl } }],
    },
  }
}

async function handleEventSearch(
  event: PostbackEvent | MessageEvent,
  client: messagingApi.MessagingApiClient,
  filters: { location?: string } = {},
) {
  const now = new Date()

  // フィルター説明テキスト
  const filterDesc = [
    filters.location ? `📍 ${filters.location}` : '',
  ].filter(Boolean).join(' / ')

  let upcoming: FirebaseFirestore.QueryDocumentSnapshot[] = []
  let allPublishedDocs: FirebaseFirestore.QueryDocumentSnapshot[] = []

  try {
    // ベースクエリ（フィルターなし）
    const baseSnap = await db.collection('events')
      .where('status', '==', 'published')
      .orderBy('startAt', 'asc')
      .limit(50)
      .get()
    allPublishedDocs = baseSnap.docs

    // メモリ内でフィルタリング（複合インデックス不要・確実に動作）
    upcoming = allPublishedDocs.filter(d => {
      const ev = d.data()
      const s = ev.startAt?.toDate?.()
      if (s && s < now) return false                                          // 過去イベント除外
      if (filters.location && ev.location !== filters.location) return false  // 場所フィルター
      return true
    }).slice(0, 5)
  } catch (err) {
    console.error('event search error:', err)
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'text',
        text: 'イベント情報の取得に失敗しました🙇\nしばらく時間をおいて再度お試しください。',
      }]
    })
    return
  }

  // 0件の場合
  if (upcoming.length === 0) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'text',
        text: filterDesc
          ? `${filterDesc} に該当するイベントは現在ありません🙇\n「🔄 絞込をリセット」で全件を確認できます！`
          : '現在公開中のイベントはありません🙇\nまた後日ご確認ください！',
        quickReply: filterDesc ? {
          items: [{
            type: 'action',
            action: { type: 'postback', label: '🔄 絞込をリセット', data: 'action=event_filter', displayText: 'すべてのイベントを見る' },
          }],
        } : undefined,
      }]
    })
    return
  }

  const bubbles = upcoming.map(buildEventBubble)

  // 絞り込みクイックリプライ（最大13件）
  const filterItems: any[] = []

  // 場所で絞る — 公開イベントの場所一覧
  const locations = [...new Set(allPublishedDocs.map(d => d.data().location as string).filter(Boolean))].slice(0, 4)
  if (!filters.location && locations.length > 1) {
    locations.forEach(loc => filterItems.push({
      type: 'action',
      action: { type: 'postback', label: `📍 ${loc}`.substring(0, 20), data: `action=event_filter&loc=${encodeURIComponent(loc)}`, displayText: `📍 ${loc}` },
    }))
  }

  // フィルターリセット
  if (filters.location) {
    filterItems.push({
      type: 'action',
      action: { type: 'postback', label: '🔄 絞込をリセット', data: 'action=event_filter', displayText: 'すべてのイベントを見る' },
    })
  }

  const message: any = {
    type: 'flex',
    altText: '開催予定のイベント',
    contents: { type: 'carousel', contents: bubbles },
  }
  if (filterItems.length > 0) {
    message.quickReply = { items: filterItems.slice(0, 13) }
  }

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [message]
  })
}

// ─── FAQ ────────────────────────────────────────

async function handleFaq(event: PostbackEvent | MessageEvent, client: messagingApi.MessagingApiClient) {
  const snap = await db.collection('faqs')
    .where('isActive', '==', true)
    .orderBy('order', 'asc')
    .limit(8).get()

  if (snap.empty) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'text',
        text: 'よくある質問は準備中です。\nお気軽にメッセージでご相談ください😊',
      }]
    })
    return
  }

  const contents: any[] = snap.docs.map(d => {
    const f = d.data()
    return {
      type: 'box', layout: 'vertical', paddingAll: 'lg',
      borderWidth: '1px', borderColor: '#FFE4D6', cornerRadius: 'xl', margin: 'md',
      contents: [
        { type: 'text', text: `❓ ${f.question}`, weight: 'bold', size: 'sm', wrap: true, color: '#333333' },
        { type: 'text', text: f.answer, size: 'xs', wrap: true, color: '#555555', margin: 'sm' },
      ],
    }
  })

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [{
      type: 'flex',
      altText: 'よくある質問',
      contents: {
        type: 'bubble',
        header: {
          type: 'box', layout: 'vertical', paddingAll: 'xl', backgroundColor: '#FFF8F5',
          contents: [{ type: 'text', text: '❓ よくある質問', weight: 'bold', size: 'md', color: '#FF8C61' }],
        },
        body: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents },
      },
    }]
  })
}

// ─── キーワード検索 ──────────────────────────────

async function handleKeywordSearch(event: MessageEvent, client: messagingApi.MessagingApiClient, keyword: string) {
  const kw = keyword.trim().toLowerCase()
  const snap = await db.collection('contents')
    .where('status', '==', 'published')
    .get()

  const matched = snap.docs.filter(d => {
    const c = d.data()
    const title = String(c.title ?? '').toLowerCase()
    const body = String(c.body ?? '').replace(/<[^>]*>/g, '').toLowerCase()
    const category = String(c.category ?? '').toLowerCase()
    const tags: string[] = c.tags ?? []
    return title.includes(kw) || body.includes(kw) || category.includes(kw) ||
      tags.some(t => t.toLowerCase().includes(kw))
  })

  if (matched.length === 0) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: `「${keyword}」に一致するコンテンツは見つかりませんでした。\n別のキーワードでお試しください。` }],
    })
    return
  }

  const BASE_URL = 'https://kokkonavi.web.app'
  const bubbles = matched.slice(0, 10).map(d => buildContentBubble(d, BASE_URL))

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [
      { type: 'text', text: `「${keyword}」の検索結果：${matched.length}件見つかりました${matched.length > 10 ? '（上位10件を表示）' : ''}` },
      { type: 'flex', altText: `「${keyword}」の検索結果`, contents: { type: 'carousel', contents: bubbles } } as any,
    ],
  })
}

// ─── 子育てサポートメニュー（種別に紐づくタグで絞り込み） ─

// 地域タグ「東京都杉並区」: タグ選択肢には出さず、ユーザーの地域タグ有無で自動フィルタする
const SUGINAMI_TAG = '東京都杉並区'

// ボタンキー→種別リンクのラベル（案内メッセージ用）
const KOSODATE_BUTTON_LABELS: Record<string, string> = {
  child_general: '子育て全般',
  single_parent: 'ひとり親',
  medical: '医療',
  pre_single_parent: 'プレひとり親',
  divorce: '離婚について',
}

// 管理画面で種別が未紐づけの場合に、名前が近い種別を自動的に採用するためのキーワード候補
// （管理画面「リッチメニュー管理」で明示的に紐づけた場合はそちらが優先される）
const KOSODATE_CATEGORY_FALLBACK_KEYWORDS: Record<string, string[]> = {
  child_general: ['子育て全般', '子育て支援', '子育て'],
  single_parent: ['ひとり親'],
  medical: ['医療'],
  pre_single_parent: ['プレひとり親'],
  divorce: ['離婚', '法律・権利', '法律'],
}

// 子育てサポートメニューのボタン押下 → 紐づく種別のタグ（＋種別に属さない独立タグ）を選択させる
async function handleKosodateTagMenu(event: PostbackEvent, client: messagingApi.MessagingApiClient, key: string) {
  const label = KOSODATE_BUTTON_LABELS[key] ?? 'この項目'

  const settingsSnap = await db.collection('settings').doc('richmenu').get()
  let categoryId = settingsSnap.exists ? (settingsSnap.data()?.kosodateCategoryLinks?.[key] as string | undefined) : undefined
  let categoryTags: string[] = []

  if (categoryId) {
    const catSnap = await db.collection('categories').doc(categoryId).get()
    categoryTags = catSnap.exists ? (catSnap.data()?.tags ?? []) : []
  } else {
    // 未紐づけ: 種別名にキーワードを含む種別を自動採用（見つからなければ準備中）
    const keywords = KOSODATE_CATEGORY_FALLBACK_KEYWORDS[key] ?? []
    if (keywords.length > 0) {
      const allCatsForFallback = await db.collection('categories').get()
      for (const kw of keywords) {
        const match = allCatsForFallback.docs.find(d => (d.data().name as string ?? '').includes(kw))
        if (match) {
          categoryId = match.id
          categoryTags = (match.data().tags as string[]) ?? []
          break
        }
      }
    }
  }

  if (!categoryId) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: `「${label}」は準備中です🌱\nもう少しお待ちください。気になることがあれば「質問・相談」からお気軽にどうぞ😊` }],
    })
    return
  }

  if (categoryTags.length === 0) {
    // 種別自体にタグが紐づいていない場合、無関係な独立タグの羅列を出さず案内する
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: `「${label}」にはまだタグが紐づいていません。種別管理で「${label}」に近い種別にタグを設定してください。` }],
    })
    return
  }

  // 種別に紐づいていない独立タグ（例: 杉並区など地域タグ）は、種別のタグがある場合のみ
  // 追加の絞り込み候補として提示する（📍で区別）。
  // 「東京都杉並区」はタグ選択肢には出さず、ユーザーの地域タグに応じて自動で絞り込む
  const [allCatsSnap, allTagsSnap] = await Promise.all([
    db.collection('categories').get(),
    db.collection('tags').get(),
  ])
  const linkedTagSet = new Set<string>()
  allCatsSnap.docs.forEach(d => {
    const tags: string[] = d.data().tags ?? []
    tags.forEach(t => linkedTagSet.add(t))
  })
  const independentTags = allTagsSnap.docs
    .map(d => d.data().name as string)
    .filter(name => name && name !== SUGINAMI_TAG && !linkedTagSet.has(name) && !categoryTags.includes(name))

  // 種別のタグを優先し、残りの枠に独立タグ（地域など）を補う（「東京都杉並区」は除外）
  const uniqueCategoryTags = [...new Set(categoryTags)].filter(t => t !== SUGINAMI_TAG)
  const remainingSlots = Math.max(0, 12 - uniqueCategoryTags.length)
  const tagItems = [
    ...uniqueCategoryTags.map(tag => ({ tag, isIndependent: false })),
    ...independentTags.slice(0, remainingSlots).map(tag => ({ tag, isIndependent: true })),
  ]

  const BASE_URL = 'https://kokkonavi.web.app'
  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [{
      type: 'text',
      text: `🌸 「${label}」に関連するタグから絞り込めます。\n気になるものを選んでください👇\n（📍は地域などの絞り込みタグです。「すべて見る」はキーワードや種別で全コンテンツから探せます）`,
      quickReply: {
        items: [
          ...tagItems.map(({ tag, isIndependent }) => {
            const displayLabel = isIndependent ? `📍${tag}` : tag
            return {
              type: 'action' as const,
              action: { type: 'postback' as const, label: displayLabel.length > 20 ? displayLabel.substring(0, 20) : displayLabel, data: `action=search_by_tag&tag=${encodeURIComponent(tag)}`, displayText: tag },
            }
          }),
          {
            type: 'action' as const,
            action: { type: 'uri' as const, label: '🔍 すべて見る', uri: `${BASE_URL}/search` },
          },
        ],
      },
    } as TextMessage]
  })
}

// タグ選択確定 → そのタグを持つ公開コンテンツを表示
// あわせて、ユーザーの「東京都杉並区」タグの有無でコンテンツを自動絞り込みする
//   ユーザーが杉並区タグを持つ → 杉並区タグ付きコンテンツのみ
//   ユーザーが杉並区タグを持たない → 杉並区タグが付いていないコンテンツのみ
async function handleTagContentSearch(event: PostbackEvent, client: messagingApi.MessagingApiClient, tag: string) {
  const lineUserId = event.source.userId
  const userTags: string[] = lineUserId
    ? ((await db.collection('users').doc(lineUserId).get()).data()?.tags ?? [])
    : []
  const userHasSuginami = Array.isArray(userTags) && userTags.includes(SUGINAMI_TAG)

  const snap = await db.collection('contents').where('status', '==', 'published').get()
  const matched = snap.docs.filter(d => {
    const tags: string[] = d.data().tags ?? []
    if (!Array.isArray(tags) || !tags.includes(tag)) return false
    const contentHasSuginami = tags.includes(SUGINAMI_TAG)
    return userHasSuginami ? contentHasSuginami : !contentHasSuginami
  })

  if (matched.length === 0) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: `「${tag}」に該当するコンテンツは見つかりませんでした。` }],
    })
    return
  }

  const BASE_URL = 'https://kokkonavi.web.app'
  const bubbles = matched.slice(0, 10).map(d => buildContentBubble(d, BASE_URL))

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [
      { type: 'text', text: `「${tag}」の該当コンテンツ：${matched.length}件${matched.length > 10 ? '（上位10件を表示）' : ''}` },
      { type: 'flex', altText: `「${tag}」の該当コンテンツ`, contents: { type: 'carousel', contents: bubbles } } as any,
    ],
  })
}

// 指定した診断(flowId)のLIFF URLを取得（settings/richmenuの専用LIFF ID優先、なければ既定ID）
async function getDiagnosisUrl(flowId: string): Promise<string> {
  // 診断専用LIFFのデフォルトID（管理画面で上書き可能）
  const DEFAULT_DIAGNOSIS_LIFF_ID = '2005378903-AQ6v2XZx'
  let liffId = DEFAULT_DIAGNOSIS_LIFF_ID
  try {
    const snap = await db.collection('settings').doc('richmenu').get()
    const configured = snap.exists ? (snap.data()?.liffDiagnosisId as string) : ''
    if (configured) liffId = configured
  } catch (e) {
    console.warn('診断LIFF ID取得失敗:', e)
  }
  return `https://liff.line.me/${liffId}?flowId=${flowId}`
}

// 「診断」メニュー → 有効な診断の一覧を提示する（0件:準備中、1件:直接開く、複数件:選択肢を提示）
async function handleDiagnosisMenu(event: PostbackEvent | MessageEvent, client: messagingApi.MessagingApiClient) {
  const snap = await db.collection('diagnosis_flows').where('isActive', '==', true).get()
  const flows = snap.docs
    .map(d => ({ id: d.id, ...d.data() } as any))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))

  if (flows.length === 0) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: '🧭 現在ご案内できる診断がありません🙇\nまた後日ご確認ください！' }],
    })
    return
  }

  if (flows.length === 1) {
    const diagnosisUrl = await getDiagnosisUrl(flows[0].id)
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'template',
        altText: flows[0].title ?? 'おすすめ診断',
        template: {
          type: 'buttons',
          text: flows[0].description || '🧭 かんたんな質問に答えるだけで、あなたに合った支援の受け方をご案内します！',
          actions: [
            { type: 'uri', label: `🧭 ${(flows[0].title ?? '診断をはじめる').substring(0, 18)}`, uri: diagnosisUrl },
          ],
        },
      }]
    })
    return
  }

  // 複数の診断がある場合は一覧から選んでもらう
  const bubbles = await Promise.all(flows.slice(0, 10).map(async (f) => {
    const diagnosisUrl = await getDiagnosisUrl(f.id)
    return {
      type: 'bubble', size: 'kilo',
      body: {
        type: 'box', layout: 'vertical', paddingAll: 'xl',
        contents: [
          { type: 'text', text: '🧭 診断', size: 'xs', color: '#FF8C61' },
          { type: 'text', text: f.title || '診断', weight: 'bold', size: 'sm', wrap: true, color: '#333333', margin: 'sm' },
          { type: 'text', text: f.description || `${f.questions?.length ?? 0}問のかんたんな質問です`, size: 'xs', wrap: true, color: '#666666', margin: 'sm' },
        ],
      },
      footer: {
        type: 'box', layout: 'vertical', paddingAll: 'lg',
        contents: [{ type: 'button', height: 'sm', style: 'primary', color: '#FF8C61', action: { type: 'uri', label: '診断をはじめる', uri: diagnosisUrl } }],
      },
    }
  }))

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [
      { type: 'text', text: '🧭 どの診断を受けますか？\n気になるものを選んでください👇' },
      { type: 'flex', altText: 'おすすめ診断', contents: { type: 'carousel', contents: bubbles } } as any,
    ],
  })
}

// 指定した問い合わせフォーム(formId)のLIFF URLを取得（settings/richmenuの専用LIFF ID）
async function getInquiryUrl(formId: string): Promise<string> {
  let liffId = ''
  try {
    const snap = await db.collection('settings').doc('richmenu').get()
    liffId = snap.exists ? ((snap.data()?.liffInquiryId as string) ?? '') : ''
  } catch (e) {
    console.warn('問い合わせLIFF ID取得失敗:', e)
  }
  return liffId ? `https://liff.line.me/${liffId}?formId=${formId}` : ''
}

// 「問い合わせ」メニュー → 有効なフォームの一覧を提示する（0件:準備中、1件:直接開く、複数件:選択肢を提示）
async function handleInquiryMenu(event: PostbackEvent | MessageEvent, client: messagingApi.MessagingApiClient) {
  const snap = await db.collection('inquiry_forms').where('isActive', '==', true).get()
  const forms = snap.docs
    .map(d => ({ id: d.id, ...d.data() } as any))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))

  if (forms.length === 0) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: '📮 現在お問い合わせフォームをご用意できていません🙇\nまた後日ご確認ください！' }],
    })
    return
  }

  const firstUrl = await getInquiryUrl(forms[0].id)
  if (!firstUrl) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{ type: 'text', text: '📮 お問い合わせフォームの準備中です🙇\nまた後日ご確認ください！' }],
    })
    return
  }

  if (forms.length === 1) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'template',
        altText: forms[0].title ?? 'お問い合わせ',
        template: {
          type: 'buttons',
          text: forms[0].description || '📮 お問い合わせはこちらのフォームからお願いします！',
          actions: [
            { type: 'uri', label: `📮 ${(forms[0].title ?? 'お問い合わせ').substring(0, 18)}`, uri: firstUrl },
          ],
        },
      }]
    })
    return
  }

  // 複数のフォームがある場合は一覧から選んでもらう
  const bubbles = await Promise.all(forms.slice(0, 10).map(async (f) => {
    const inquiryUrl = await getInquiryUrl(f.id)
    return {
      type: 'bubble', size: 'kilo',
      body: {
        type: 'box', layout: 'vertical', paddingAll: 'xl',
        contents: [
          { type: 'text', text: '📮 お問い合わせ', size: 'xs', color: '#FF8C61' },
          { type: 'text', text: f.title || 'お問い合わせ', weight: 'bold', size: 'sm', wrap: true, color: '#333333', margin: 'sm' },
          { type: 'text', text: f.description || 'こちらからお問い合わせください', size: 'xs', wrap: true, color: '#666666', margin: 'sm' },
        ],
      },
      footer: {
        type: 'box', layout: 'vertical', paddingAll: 'lg',
        contents: [{ type: 'button', height: 'sm', style: 'primary', color: '#FF8C61', action: { type: 'uri', label: '入力する', uri: inquiryUrl } }],
      },
    }
  }))

  await client.replyMessage({
    replyToken: event.replyToken,
    messages: [
      { type: 'text', text: '📮 どちらのお問い合わせですか？\n気になるものを選んでください👇' },
      { type: 'flex', altText: 'お問い合わせ', contents: { type: 'carousel', contents: bubbles } } as any,
    ],
  })
}

// ─── Postback（リッチメニューボタン） ───────────

async function handlePostback(event: PostbackEvent, client: messagingApi.MessagingApiClient) {
  const lineUserId = event.source.userId!
  const params = new URLSearchParams(event.postback.data)
  const action = params.get('action')

  switch (action) {
    // 支援情報を探す → カテゴリ選択
    case 'search': {
      const catSnap = await db.collection('categories').orderBy('order', 'asc').get()
      const catNames: string[] = catSnap.empty
        ? ['子育て支援', '住居支援', '就労支援', '経済支援', '法律・権利', 'その他']
        : catSnap.docs.map(d => d.data().name as string)
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'text',
          text: '🔍 どのカテゴリの情報をお探しですか？\n以下から選んでください👇\n（「すべて見る」はあなたの設定に関係なく全コンテンツから探せます）',
          quickReply: {
            items: [
              ...catNames.slice(0, 12).map(cat => ({
                type: 'action' as const,
                action: { type: 'postback' as const, label: cat.length > 20 ? cat.substring(0, 20) : cat, data: `action=search_cat&cat=${cat}`, displayText: cat },
              })),
              {
                type: 'action' as const,
                action: { type: 'postback' as const, label: '🔍 すべて見る', data: 'action=search_more', displayText: 'すべて見る' },
              },
            ],
          },
        } as TextMessage]
      })
      break
    }

    // カテゴリ確定 → 記事一覧（イベントは専用コレクション）
    case 'search_cat': {
      const cat = params.get('cat') ?? ''
      if (cat === 'イベント') {
        await handleEventSearch(event, client)
      } else {
        await handleCategorySearch(event, client, cat)
      }
      break
    }

    // すべて見る → 検索ウェブページを開く
    case 'search_more': {
      const BASE_URL = 'https://kokkonavi.web.app'
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'template',
          altText: '支援情報を検索する',
          template: {
            type: 'buttons',
            text: '🔍 支援情報を検索します。\nキーワード・種別・タグで絞り込めます！',
            actions: [
              { type: 'uri', label: '🔍 検索ページを開く', uri: `${BASE_URL}/search` },
            ],
          },
        }]
      })
      break
    }

    // その他からの種別確定 → タグ絞り込みなしで記事一覧
    case 'search_all': {
      const cat = params.get('cat') ?? ''
      if (cat === 'イベント') {
        await handleEventSearch(event, client)
      } else {
        await handleCategorySearch(event, client, cat, false)
      }
      break
    }

    // イベント絞り込み
    case 'event_filter':
      await handleEventSearch(event, client, {
        location: params.get('loc') ? decodeURIComponent(params.get('loc')!) : undefined,
      })
      break

    // 公式Webサイト（旧postbackとの互換対応）
    case 'website':
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'template',
          altText: '公式Webサイトはこちら',
          template: {
            type: 'buttons',
            text: '🌐 こっこピアの公式Webサイトはこちらからどうぞ！',
            actions: [
              { type: 'uri', label: 'Webサイトを開く', uri: 'https://www.coccopeer.com/' },
            ],
          },
        }]
      })
      break

    // 質問・相談 → まず種別を選んでもらう
    case 'consult':
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'text',
          text: '💬 どのようなことについてのご相談ですか？\n下から選んでください👇',
          quickReply: {
            items: [
              { type: 'action', action: { type: 'postback', label: '📮 お問い合わせフォーム', data: 'action=inquiry', displayText: 'お問い合わせフォーム' } },
              { type: 'action', action: { type: 'postback', label: 'アプリの使い方', data: 'action=consult_topic&t=usage', displayText: 'アプリの使い方について' } },
              { type: 'action', action: { type: 'postback', label: 'チャット/オンライン相談', data: 'action=consult_topic&t=consult', displayText: 'チャット相談やオンライン相談について' } },
              { type: 'action', action: { type: 'postback', label: '配信コンテンツ', data: 'action=consult_topic&t=content', displayText: '配信されるコンテンツについて' } },
              { type: 'action', action: { type: 'postback', label: 'その他', data: 'action=consult_topic&t=other', displayText: 'その他' } },
            ],
          },
        } as TextMessage]
      })
      break

    // 質問・相談の種別選択 → 具体的な内容を送ってもらうよう促す
    case 'consult_topic': {
      const topic = params.get('t') ?? 'other'
      const topicLabel: Record<string, string> = {
        usage: 'アプリの使い方について',
        consult: 'チャット相談やオンライン相談について',
        content: '配信されるコンテンツについて',
        other: 'その他',
      }
      const label = topicLabel[topic] ?? 'その他'
      // 相談種別を記録（管理者が把握できるようチャットに残す）
      await db.collection('conversations').doc(lineUserId)
        .collection('messages').add({
          text: `【ご相談】${label}`,
          type: 'user',
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        })
      await db.collection('users').doc(lineUserId).update({
        lastMessage: `【ご相談】${label}`,
        hasPendingConsultation: true,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      })
      const usageHint = topic === 'usage'
        ? '\n\n※アプリ・LINEの使い方は「よくある質問」にもまとめています。あわせてご覧ください😊'
        : ''
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'text',
          text: `「${label}」についてですね。\n\n具体的にどのようなことが知りたいか、メッセージで送ってください✍️\n担当者が確認してご回答いたします😊${usageHint}`,
        }]
      })
      break
    }

    // よくある質問
    case 'faq':
      await handleFaq(event, client)
      break

    // イベント
    case 'events':
      await handleEventSearch(event, client, {})
      break

    // おすすめ診断 → 有効な診断の一覧（または単一診断）を案内
    case 'diagnosis':
      await handleDiagnosisMenu(event, client)
      break

    // 問い合わせ → 有効なフォームの一覧（または単一フォーム）を案内
    case 'inquiry':
      await handleInquiryMenu(event, client)
      break

    // 準備中の機能（子育てサポートメニューの一部ボタン）
    case 'coming_soon':
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'text',
          text: 'この機能は準備中です🌱\nもう少しお待ちください。\n気になることがあれば「質問・相談」からお気軽にどうぞ😊',
        }]
      })
      break

    // 子育てサポートメニュー: ボタン押下 → 紐づく種別のタグ選択を表示
    case 'kosodate_tag_menu': {
      const key = params.get('key') ?? ''
      await handleKosodateTagMenu(event, client, key)
      break
    }

    // 子育てサポートメニュー: タグ選択確定 → 該当コンテンツを表示
    case 'search_by_tag': {
      const tag = decodeURIComponent(params.get('tag') ?? '')
      await handleTagContentSearch(event, client, tag)
      break
    }
  }
}

// ─── フォロー ────────────────────────────────────

async function handleFollow(event: FollowEvent, client: messagingApi.MessagingApiClient) {
  const lineUserId = event.source.userId!
  const profile = await client.getProfile(lineUserId)

  await db.collection('users').doc(lineUserId).set({
    displayName: profile.displayName,
    pictureUrl: profile.pictureUrl ?? '',
    tags: [],
    attributes: {},
    onboardingStatus: 'in_progress',
    onboardingStep: 0,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true })

  const liffId = process.env.LIFF_ID ?? ''
  const liffUrl = liffId ? `https://liff.line.me/${liffId}` : ''

  if (liffUrl) {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [
        {
          type: 'text',
          text: `こんにちは、${profile.displayName}さん！🌸\nこっこナビへようこそ！\n\nひとりで頑張らなくていいよ。\nあなたに寄り添う情報をお届けします💕\n\n📖 このアプリ・LINEの使い方は、メニューの「よくある質問」にまとめています。まずはそちらをご覧ください😊`,
        },
        {
          type: 'flex',
          altText: 'プロフィールを設定してください',
          contents: {
            type: 'bubble',
            body: {
              type: 'box', layout: 'vertical',
              contents: [
                { type: 'text', text: '🐣 プロフィール設定', weight: 'bold', size: 'md', color: '#FF8C61' },
                { type: 'text', text: 'あなたに合った情報をお届けするために、いくつか教えてください（1分で完了）', size: 'sm', color: '#666666', wrap: true, margin: 'md' },
              ],
            },
            footer: {
              type: 'box', layout: 'vertical',
              contents: [{
                type: 'button',
                action: { type: 'uri', label: 'プロフィールを設定する →', uri: liffUrl },
                style: 'primary', color: '#FF8C61',
              }],
            },
          },
        },
      ]
    })
  } else {
    await client.replyMessage({
      replyToken: event.replyToken,
      messages: [{
        type: 'text',
        text: `こんにちは、${profile.displayName}さん！🌸\nこっこナビへようこそ！\n\n📖 このアプリ・LINEの使い方は、メニューの「よくある質問」にまとめています。まずはそちらをご覧ください😊`,
      }]
    })
  }
}

// ─── メッセージ ──────────────────────────────────

async function handleMessage(event: MessageEvent, client: messagingApi.MessagingApiClient) {
  if (event.message.type !== 'text') return
  const lineUserId = event.source.userId!
  const text = event.message.text

  await db.collection('conversations').doc(lineUserId)
    .collection('messages').add({
      text,
      type: 'user',
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    })

  await db.collection('users').doc(lineUserId).update({
    lastMessage: text,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  })

  // LIFF等から送られるシステムメッセージ（【診断結果】【ご相談】など）は
  // 自動応答・オンボーディング処理の対象外とし、チャットに残すだけにする
  if (text.startsWith('【')) return

  const userSnap = await db.collection('users').doc(lineUserId).get()
  if (!userSnap.exists) return
  const userData = userSnap.data()!

  // キーワード検索待ち状態のチェック（オンボーディングより優先）
  if (userData.pendingAction === 'keyword_search') {
    await db.collection('users').doc(lineUserId).update({ pendingAction: admin.firestore.FieldValue.delete() })
    await handleKeywordSearch(event, client, text)
    return
  }

  // オンボーディング中
  if (userData.onboardingStatus === 'in_progress') {
    const flow = await getActiveOnboardingFlow()
    if (!flow) return
    const stepIndex = userData.onboardingStep ?? 0
    if (stepIndex >= flow.steps.length) return

    const step = flow.steps[stepIndex]
    const updates: Record<string, any> = { updatedAt: admin.firestore.FieldValue.serverTimestamp() }

    if (step.attributeKey) {
      if (step.type === 'multi') {
        const current = userData.attributes?.[step.attributeKey] ?? []
        updates[`attributes.${step.attributeKey}`] = [...new Set([...current, text])]
      } else {
        updates[`attributes.${step.attributeKey}`] = text
      }
    }
    if (step.tagMapping?.[text]) {
      updates.tags = admin.firestore.FieldValue.arrayUnion(step.tagMapping[text])
    }
    updates.onboardingStep = stepIndex + 1

    await db.collection('users').doc(lineUserId).update(updates)
    await sendNextOnboardingQuestion(client, lineUserId, flow, stepIndex + 1)
    return
  }

  // キーワード対応
  const keywords: Record<string, () => Promise<void>> = {
    'よくある質問': () => handleFaq(event, client),
    'イベント': () => handleEventSearch(event, client, {}),
    '診断': () => handleDiagnosisMenu(event, client),
    '問い合わせ': () => handleInquiryMenu(event, client),
    'お問い合わせ': () => handleInquiryMenu(event, client),
    '公式Webサイト': async () => {
      await client.replyMessage({
        replyToken: event.replyToken,
        messages: [{
          type: 'template',
          altText: '公式Webサイトはこちら',
          template: {
            type: 'buttons',
            text: '🌐 こっこピアの公式Webサイトはこちらからどうぞ！',
            actions: [
              { type: 'uri', label: 'Webサイトを開く', uri: 'https://www.coccopeer.com/' },
            ],
          },
        }]
      })
    },
  }
  for (const [kw, handler] of Object.entries(keywords)) {
    if (text.includes(kw)) { await handler(); return }
  }

  // その他は管理者への転送として無視（管理画面から返信）
}

// ─── Webhook エントリーポイント ──────────────────

export const lineWebhook = functions
  .region('asia-northeast1')
  .https.onRequest(async (req: Request, res: Response) => {
    if (req.method !== 'POST') { res.status(405).send('Method Not Allowed'); return }

    if (!isValidLineSignature(req)) {
      console.error('Webhook error: invalid x-line-signature')
      res.status(401).send('Invalid signature')
      return
    }

    const client = getLineClient()
    const events: WebhookEvent[] = req.body.events ?? []

    try {
      await Promise.all(events.map(async (event) => {
        switch (event.type) {
          case 'follow':
            await handleFollow(event, client); break
          case 'message':
            await handleMessage(event as MessageEvent, client); break
          case 'postback':
            await handlePostback(event as PostbackEvent, client); break
          case 'unfollow':
            await db.collection('users').doc(event.source.userId!).update({
              blocked: true,
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }); break
        }
      }))
      res.status(200).send('OK')
    } catch (err) {
      console.error('Webhook error:', err)
      res.status(500).send('Internal Server Error')
    }
  })
