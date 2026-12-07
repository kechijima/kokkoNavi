<template>
  <div class="min-h-screen bg-gradient-to-br from-peach-50 to-warm-100">
    <!-- ローディング -->
    <div v-if="status === 'loading'" class="flex items-center justify-center min-h-screen">
      <div class="text-center">
        <div class="w-12 h-12 border-4 border-peach-300 border-t-peach-500 rounded-full animate-spin mx-auto mb-4" />
        <p class="text-peach-600 font-medium">読み込み中...</p>
      </div>
    </div>

    <!-- エラー -->
    <div v-else-if="status === 'error'" class="flex items-center justify-center min-h-screen p-6">
      <div class="text-center">
        <p class="text-4xl mb-4">😕</p>
        <p class="text-gray-600">{{ errorMessage }}</p>
      </div>
    </div>

    <!-- フォーム選択（複数のフォームが有効な場合） -->
    <div v-else-if="status === 'select'" class="flex flex-col min-h-screen">
      <div class="bg-white border-b border-gray-100 px-5 py-4 flex-shrink-0">
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 bg-gradient-to-br from-peach-400 to-peach-600 rounded-lg flex items-center justify-center">
            <span class="text-white text-sm font-bold">こ</span>
          </div>
          <div>
            <p class="font-bold text-gray-800 text-sm">こっこナビ</p>
            <p class="text-xs text-gray-400">お問い合わせ</p>
          </div>
        </div>
      </div>

      <div class="flex-1 px-5 py-6 overflow-y-auto">
        <div class="max-w-sm mx-auto">
          <div class="flex items-start gap-3 mb-6">
            <div class="w-10 h-10 bg-peach-100 rounded-full flex items-center justify-center flex-shrink-0">
              <span class="text-xl">🐣</span>
            </div>
            <div class="bg-white rounded-2xl rounded-tl-none p-4 shadow-soft flex-1">
              <p class="text-gray-800 text-sm leading-relaxed">どちらのお問い合わせですか？気になるものを選んでください🌸</p>
            </div>
          </div>

          <div class="space-y-3">
            <button
              v-for="f in availableForms"
              :key="f.id"
              @click="selectForm(f)"
              class="w-full bg-white rounded-xl border-2 border-gray-200 hover:border-peach-300 hover:bg-peach-50 px-4 py-4 text-left transition-all"
            >
              <p class="text-sm font-bold text-gray-800">{{ f.title || '（タイトル未設定）' }}</p>
              <p v-if="f.description" class="text-xs text-gray-500 mt-1 leading-relaxed">{{ f.description }}</p>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 入力フォーム -->
    <div v-else-if="status === 'form'" class="flex flex-col min-h-screen">
      <div class="bg-white border-b border-gray-100 px-5 py-4 flex-shrink-0">
        <button type="button" class="flex items-center gap-3 w-full text-left" :disabled="!canBackToList" @click="backToList">
          <div class="w-8 h-8 bg-gradient-to-br from-peach-400 to-peach-600 rounded-lg flex items-center justify-center flex-shrink-0">
            <span class="text-white text-sm font-bold">こ</span>
          </div>
          <div>
            <p class="font-bold text-gray-800 text-sm">こっこナビ</p>
            <p class="text-xs text-gray-400">{{ canBackToList ? 'フォーム一覧に戻る' : 'お問い合わせ' }}</p>
          </div>
        </button>
      </div>

      <div class="flex-1 px-5 py-6 overflow-y-auto">
        <div class="max-w-sm mx-auto">
          <h1 class="text-lg font-bold text-gray-800 mb-2">{{ form.title }}</h1>
          <p v-if="form.description" class="text-sm text-gray-500 mb-6 leading-relaxed">{{ form.description }}</p>

          <div class="space-y-5">
            <div v-for="f in form.fields" :key="f.id">
              <label class="block text-sm font-medium text-gray-700 mb-1.5">
                {{ f.label }}
                <span v-if="f.required" class="text-red-400">*</span>
              </label>

              <input
                v-if="f.type === 'text'"
                v-model="(answers[f.id] as string)"
                type="text"
                class="input"
              />
              <textarea
                v-else-if="f.type === 'textarea'"
                v-model="(answers[f.id] as string)"
                class="input text-sm resize-none"
                rows="4"
              />
              <div v-else-if="f.type === 'single'" class="space-y-2">
                <label
                  v-for="opt in f.options"
                  :key="opt"
                  class="flex items-center gap-2 px-3 py-2.5 rounded-xl border-2 cursor-pointer transition-colors"
                  :class="answers[f.id] === opt ? 'border-peach-400 bg-peach-50' : 'border-gray-200 bg-white'"
                >
                  <input type="radio" :name="f.id" :value="opt" v-model="(answers[f.id] as string)" class="accent-peach-500" />
                  <span class="text-sm text-gray-700">{{ opt }}</span>
                </label>
              </div>
              <div v-else-if="f.type === 'multi'" class="space-y-2">
                <label
                  v-for="opt in f.options"
                  :key="opt"
                  class="flex items-center gap-2 px-3 py-2.5 rounded-xl border-2 cursor-pointer transition-colors"
                  :class="(answers[f.id] as string[]).includes(opt) ? 'border-peach-400 bg-peach-50' : 'border-gray-200 bg-white'"
                >
                  <input type="checkbox" :value="opt" v-model="(answers[f.id] as string[])" class="accent-peach-500" />
                  <span class="text-sm text-gray-700">{{ opt }}</span>
                </label>
              </div>
            </div>
          </div>

          <p v-if="validationError" class="text-sm text-red-500 bg-red-50 px-4 py-2.5 rounded-xl mt-5">{{ validationError }}</p>

          <button @click="submit" class="btn-primary w-full mt-6" :disabled="sending">
            {{ sending ? '送信中...' : '送信する' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 送信完了 -->
    <div v-else-if="status === 'complete'" class="flex items-center justify-center min-h-screen p-6">
      <div class="text-center max-w-sm w-full">
        <div class="w-24 h-24 bg-gradient-to-br from-emerald-400 to-emerald-500 rounded-full flex items-center justify-center mx-auto mb-6 shadow-peach">
          <span class="text-4xl">✅</span>
        </div>
        <h1 class="text-xl font-bold text-gray-800 mb-3">送信しました</h1>
        <p class="text-gray-600 text-sm leading-relaxed mb-6 whitespace-pre-line">{{ form.thanksMessage }}</p>
        <button @click="closeLiff" class="btn-secondary w-full">LINEに戻る</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { collection, query, where, getDocs, doc, getDoc, addDoc, serverTimestamp } from 'firebase/firestore'

definePageMeta({ layout: false, middleware: [] })

const { db } = useFirebase()
const config = useRuntimeConfig()
const route = useRoute()

type FieldType = 'text' | 'textarea' | 'single' | 'multi'
interface FormField { id: string; label: string; type: FieldType; required: boolean; options?: string[] }

const status = ref<'loading' | 'select' | 'form' | 'complete' | 'error'>('loading')
const errorMessage = ref('')
const sending = ref(false)
const validationError = ref('')
const lineUserId = ref('')
const displayName = ref('')
const pictureUrl = ref('')
const formId = ref('')
const availableForms = ref<any[]>([])
const hasMultipleForms = ref(false)

const form = ref<{ title: string; description: string; thanksMessage: string; fields: FormField[] }>({
  title: '', description: '', thanksMessage: '', fields: [],
})

const answers = reactive<Record<string, string | string[]>>({})

// フォーム一覧に戻れるのは、有効なフォームが複数ある場合のみ
const canBackToList = computed(() => hasMultipleForms.value)

const initAnswers = () => {
  Object.keys(answers).forEach(k => delete answers[k])
  form.value.fields.forEach(f => {
    answers[f.id] = f.type === 'multi' ? [] : ''
  })
}

const applyForm = (id: string, data: any) => {
  formId.value = id
  form.value.title = data.title ?? 'お問い合わせ'
  form.value.description = data.description ?? ''
  form.value.thanksMessage = data.thanksMessage || 'お問い合わせありがとうございました。内容を確認のうえ、担当者よりご連絡いたします。'
  form.value.fields = data.fields ?? []
  initAnswers()
}

const selectForm = (f: any) => {
  applyForm(f.id, f)
  if (form.value.fields.length === 0) {
    errorMessage.value = 'フォームの項目が設定されていません'
    status.value = 'error'
    return
  }
  status.value = 'form'
}

// フォーム一覧に戻る（LIFFにはブラウザバックがないため）
const backToList = async () => {
  if (availableForms.value.length === 0) {
    try {
      const snap = await getDocs(query(collection(db, 'inquiry_forms'), where('isActive', '==', true)))
      availableForms.value = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as any))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    } catch (e) {
      console.warn('フォーム一覧の再取得に失敗:', e)
    }
  }
  status.value = 'select'
}

const validate = (): boolean => {
  for (const f of form.value.fields) {
    if (!f.required) continue
    const val = answers[f.id]
    if (Array.isArray(val) ? val.length === 0 : !val?.trim()) {
      validationError.value = `「${f.label}」を入力してください`
      return false
    }
  }
  validationError.value = ''
  return true
}

const submit = async () => {
  if (!validate()) return
  sending.value = true
  try {
    await addDoc(collection(db, 'inquiries'), {
      formId: formId.value,
      formTitle: form.value.title,
      userId: lineUserId.value,
      displayName: displayName.value,
      pictureUrl: pictureUrl.value,
      answers: { ...answers },
      fieldsSnapshot: form.value.fields.map(f => ({ id: f.id, label: f.label, type: f.type })),
      status: 'new',
      createdAt: serverTimestamp(),
    })
    status.value = 'complete'
  } catch (e: any) {
    validationError.value = '送信に失敗しました。時間を置いて再度お試しください'
  } finally {
    sending.value = false
  }
}

const closeLiff = () => {
  const liff = (window as any).liff
  if (liff?.closeWindow) liff.closeWindow()
}

// 有効なフォームを読み込み、0件/1件/複数件に応じて画面を決める
const loadForms = async (): Promise<boolean> => {
  const queryFormId = route.query.formId as string | undefined

  if (queryFormId) {
    const snap = await getDoc(doc(db, 'inquiry_forms', queryFormId))
    if (!snap.exists() || (snap.data() as any)?.isActive === false) {
      errorMessage.value = '指定されたフォームが見つかりませんでした'
      status.value = 'error'
      return false
    }
    applyForm(queryFormId, snap.data())
    try {
      const activeSnap = await getDocs(query(collection(db, 'inquiry_forms'), where('isActive', '==', true)))
      hasMultipleForms.value = activeSnap.docs.length > 1
    } catch {}
  } else {
    const formSnap = await getDocs(query(collection(db, 'inquiry_forms'), where('isActive', '==', true)))
    if (formSnap.empty) {
      errorMessage.value = '現在お問い合わせフォームが設定されていません'
      status.value = 'error'
      return false
    }
    hasMultipleForms.value = formSnap.docs.length > 1
    if (formSnap.docs.length > 1) {
      availableForms.value = formSnap.docs
        .map(d => ({ id: d.id, ...d.data() } as any))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      status.value = 'select'
      return true
    }
    applyForm(formSnap.docs[0].id, formSnap.docs[0].data())
  }

  if (form.value.fields.length === 0) {
    errorMessage.value = 'フォームの項目が設定されていません'
    status.value = 'error'
    return false
  }
  return true
}

onMounted(async () => {
  try {
    // 問い合わせLIFF IDはビルド時の環境変数(LIFF_INQUIRY_ID)ではなく、
    // 管理画面「リッチメニュー」設定（Firestore）の値を優先する。
    // 環境変数はGitHub Secretsの設定・再デプロイが必要になり、管理画面で
    // 保存しただけでは反映されないため、設定漏れによる事故を避ける。
    let liffId = ''
    try {
      const richmenuSnap = await getDoc(doc(db, 'settings', 'richmenu'))
      liffId = (richmenuSnap.data() as any)?.liffInquiryId ?? ''
    } catch (e) {
      console.warn('リッチメニュー設定の取得に失敗:', e)
    }
    if (!liffId) liffId = (config.public.liffInquiryId as string) || ''
    if (!liffId) {
      errorMessage.value = 'LIFF IDが設定されていません'
      status.value = 'error'
      return
    }

    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js'
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('LIFF SDK load failed'))
      document.head.appendChild(script)
    })

    const liff = (window as any).liff
    await liff.init({ liffId })
    if (!liff.isLoggedIn()) {
      liff.login()
      return
    }

    const profile = await liff.getProfile()
    lineUserId.value = profile.userId
    displayName.value = profile.displayName
    pictureUrl.value = profile.pictureImageUrl ?? ''

    const ok = await loadForms()
    if (ok && status.value !== 'select') status.value = 'form'
  } catch (e: any) {
    console.error(e)
    errorMessage.value = '初期化に失敗しました: ' + e.message
    status.value = 'error'
  }
})
</script>
