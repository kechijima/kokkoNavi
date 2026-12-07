import * as functions from 'firebase-functions/v1'
import { admin, db } from './firebaseAdmin'

// 問い合わせフォームの送信内容を、管理画面のチャット欄にも表示されるよう
// conversations にユーザー発言として追加する。LIFFユーザーは未認証で
// conversations に直接書けないため、ここで変換する。
// （type:'user' として追加するだけで、LINEへのプッシュ送信は行わない。
//  プッシュ対象になるのは type:'admin' のメッセージのみ）
export const onInquiryCreated = functions
  .region('asia-northeast1')
  .firestore.document('inquiries/{inquiryId}')
  .onCreate(async (snap) => {
    const data = snap.data()
    const userId = data.userId as string | undefined
    const formTitle = data.formTitle as string | undefined
    const fieldsSnapshot = Array.isArray(data.fieldsSnapshot) ? data.fieldsSnapshot : []
    const answers = data.answers ?? {}
    if (!userId || !formTitle) return

    const lines = fieldsSnapshot.map((f: any) => {
      const val = answers?.[f.id]
      const text = Array.isArray(val) ? (val.length ? val.join('、') : '（未回答）') : (val || '（未回答）')
      return `${f.label}: ${text}`
    })

    const text = `【問い合わせ】${formTitle}\n\n${lines.join('\n')}`

    try {
      await db.collection('conversations').doc(userId)
        .collection('messages').add({
          text,
          type: 'user',
          source: 'inquiry',
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        })

      await db.collection('users').doc(userId).update({
        lastMessage: text,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      })
    } catch (err: any) {
      console.error(`Error converting inquiry for ${userId}:`, err)
    }
  })
