<template>
  <div class="max-w-3xl mx-auto space-y-5">
    <div class="flex items-center gap-3">
      <NuxtLink to="/settings/inquiry-forms" class="btn-ghost px-3 py-2">← 戻る</NuxtLink>
      <h2 class="text-lg font-semibold text-gray-800">{{ isNew ? '問い合わせフォームを追加' : '問い合わせフォームを編集' }}</h2>
    </div>

    <div v-if="loading" class="card text-center py-16 text-gray-400">読み込み中...</div>

    <template v-else>
      <!-- 基本設定 -->
      <div class="card">
        <div class="flex items-center justify-between mb-5">
          <h2 class="section-title mb-0">基本設定</h2>
          <div class="flex items-center gap-3">
            <label class="flex items-center gap-2 cursor-pointer">
              <div
                class="relative w-10 h-6 rounded-full transition-colors duration-200"
                :class="form.isActive ? 'bg-peach-500' : 'bg-gray-200'"
                @click="form.isActive = !form.isActive"
              >
                <div
                  class="absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200"
                  :class="form.isActive ? 'left-5' : 'left-1'"
                />
              </div>
              <span class="text-sm text-gray-600">{{ form.isActive ? '有効' : '無効' }}</span>
            </label>
            <button @click="saveForm" class="btn-primary" :disabled="saving">
              {{ saving ? '保存中...' : '保存する' }}
            </button>
          </div>
        </div>

        <div class="mb-5">
          <label class="block text-sm font-medium text-gray-700 mb-1.5">フォームタイトル</label>
          <input v-model="form.title" type="text" class="input" placeholder="例: お問い合わせ" />
        </div>

        <div class="mb-5">
          <label class="block text-sm font-medium text-gray-700 mb-1.5">説明文（複数フォームがある場合の選択画面・フォーム冒頭に表示）</label>
          <textarea v-model="form.description" class="input text-sm resize-none" rows="2" placeholder="例: ご質問・ご要望などお気軽にお送りください" />
        </div>

        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">送信後に表示するメッセージ</label>
          <textarea v-model="form.thanksMessage" class="input text-sm resize-none" rows="2" placeholder="例: お問い合わせありがとうございました。内容を確認のうえ、担当者よりご連絡いたします。" />
        </div>
      </div>

      <!-- 項目リスト -->
      <div class="card">
        <h2 class="section-title">入力項目</h2>

        <div class="space-y-4">
          <div
            v-for="(f, index) in form.fields"
            :key="f.id"
            class="border border-gray-200 rounded-xl p-4 bg-warm-50"
          >
            <div class="flex items-center gap-2 mb-3">
              <div class="flex flex-col flex-shrink-0">
                <button @click="moveField(index, -1)" :disabled="index === 0" class="text-[10px] leading-none px-1 py-0.5 rounded text-gray-400 hover:text-peach-600 hover:bg-peach-50 disabled:opacity-25" title="上へ">▲</button>
                <button @click="moveField(index, 1)" :disabled="index === form.fields.length - 1" class="text-[10px] leading-none px-1 py-0.5 rounded text-gray-400 hover:text-peach-600 hover:bg-peach-50 disabled:opacity-25" title="下へ">▼</button>
              </div>
              <span class="w-6 h-6 bg-peach-100 text-peach-600 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0">{{ index + 1 }}</span>
              <select v-model="f.type" class="input text-xs py-1 w-32">
                <option value="text">テキスト（短文）</option>
                <option value="textarea">テキスト（長文）</option>
                <option value="single">単一選択</option>
                <option value="multi">複数選択</option>
              </select>
              <label class="flex items-center gap-1.5 text-xs text-gray-500 ml-2">
                <input v-model="f.required" type="checkbox" class="rounded" />
                必須
              </label>
              <button @click="removeField(index)" class="text-gray-400 hover:text-red-400 transition-colors ml-auto">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <input v-model="f.label" type="text" class="input mb-3" placeholder="項目名（質問文）を入力..." />

            <!-- 選択肢設定 -->
            <div v-if="f.type === 'single' || f.type === 'multi'">
              <p class="text-xs font-medium text-gray-500 mb-2">選択肢</p>
              <div class="space-y-2">
                <div v-for="(opt, oi) in f.options ?? []" :key="oi" class="flex items-center gap-2">
                  <input
                    :value="opt"
                    type="text"
                    class="input text-sm py-1.5 flex-1"
                    placeholder="選択肢テキスト..."
                    @input="f.options![oi] = ($event.target as HTMLInputElement).value"
                  />
                  <button @click="f.options!.splice(oi, 1)" class="text-gray-400 hover:text-red-400 flex-shrink-0">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </div>
                <button @click="addOption(f)" class="btn-ghost text-xs px-3 py-1.5">+ 選択肢を追加</button>
              </div>
            </div>
          </div>

          <div class="flex gap-2 flex-wrap">
            <button @click="addField('text')" class="btn-secondary text-sm">＋ テキスト項目を追加</button>
            <button @click="addField('single')" class="btn-secondary text-sm">＋ 選択肢項目を追加</button>
          </div>
        </div>
      </div>

      <!-- 公開URL -->
      <div v-if="!isNew" class="card bg-blue-50 border border-blue-100">
        <p class="text-sm font-medium text-blue-800 mb-1">📱 このフォームのLIFF URL</p>
        <p class="text-xs text-blue-600 break-all">{{ liffUrl }}</p>
        <p class="text-xs text-blue-500 mt-1">LINEの「問い合わせ」メニュー・キーワードから、有効なフォームの一覧が表示され、このフォームもそこに含まれます。</p>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { doc, getDoc, addDoc, updateDoc, collection, getDocs, serverTimestamp } from 'firebase/firestore'

const route = useRoute()
const router = useRouter()
const { db } = useFirebase()

const id = route.params.id as string
const isNew = id === 'new'
const saving = ref(false)
const loading = ref(!isNew)

type FieldType = 'text' | 'textarea' | 'single' | 'multi'
interface Field { id: string; label: string; type: FieldType; required: boolean; options?: string[] }

const form = ref<{
  isActive: boolean
  title: string
  description: string
  thanksMessage: string
  order: number
  fields: Field[]
}>({
  isActive: true,
  title: '',
  description: '',
  thanksMessage: 'お問い合わせありがとうございました。内容を確認のうえ、担当者よりご連絡いたします。',
  order: 0,
  fields: isNew ? [
    { id: crypto.randomUUID(), label: 'お問い合わせ内容', type: 'textarea', required: true },
  ] : [],
})

const liffInquiryId = ref('')
const liffUrl = computed(() => liffInquiryId.value
  ? `https://liff.line.me/${liffInquiryId.value}?formId=${id}`
  : `https://liff.line.me/<問い合わせLIFF ID>?formId=${id}`)

const addField = (type: FieldType) => {
  form.value.fields.push({
    id: crypto.randomUUID(),
    label: '',
    type,
    required: false,
    options: type === 'single' || type === 'multi' ? ['', ''] : undefined,
  })
}
const removeField = (index: number) => form.value.fields.splice(index, 1)
const moveField = (index: number, dir: -1 | 1) => {
  const t = index + dir
  if (t < 0 || t >= form.value.fields.length) return
  const fields = form.value.fields
  ;[fields[index], fields[t]] = [fields[t], fields[index]]
}
const addOption = (f: Field) => {
  if (!f.options) f.options = []
  f.options.push('')
}

const saveForm = async () => {
  if (!form.value.title.trim()) {
    alert('フォームタイトルを入力してください')
    return
  }
  if (form.value.fields.some(f => !f.label.trim())) {
    alert('すべての項目に項目名を入力してください')
    return
  }
  saving.value = true
  try {
    const data = {
      isActive: form.value.isActive,
      title: form.value.title.trim(),
      description: form.value.description.trim(),
      thanksMessage: form.value.thanksMessage.trim(),
      order: form.value.order,
      fields: form.value.fields.map(f => {
        const field: Field = { id: f.id, label: f.label.trim(), type: f.type, required: f.required }
        // text/textareaにはoptionsを持たせない（undefinedはFirestoreが受け付けないため）
        if (f.type === 'single' || f.type === 'multi') {
          field.options = (f.options ?? []).map(o => o.trim()).filter(o => o)
        }
        return field
      }),
      updatedAt: serverTimestamp(),
    }
    if (isNew) {
      await addDoc(collection(db, 'inquiry_forms'), { ...data, createdAt: serverTimestamp() })
    } else {
      await updateDoc(doc(db, 'inquiry_forms', id), data)
    }
    router.push('/settings/inquiry-forms')
  } catch (e: any) {
    alert('保存に失敗しました: ' + (e?.message ?? String(e)))
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  const richmenuSnap = await getDoc(doc(db, 'settings', 'richmenu'))
  if (richmenuSnap.exists()) liffInquiryId.value = (richmenuSnap.data() as any)?.liffInquiryId ?? ''

  if (isNew) {
    // 新規作成時は既存のフォーム数を取得してorderを末尾に
    const snap = await getDocs(collection(db, 'inquiry_forms'))
    form.value.order = snap.size
    return
  }
  const snap = await getDoc(doc(db, 'inquiry_forms', id))
  if (snap.exists()) {
    const data = snap.data() as any
    form.value.isActive = data.isActive ?? true
    form.value.title = data.title ?? ''
    form.value.description = data.description ?? ''
    form.value.thanksMessage = data.thanksMessage ?? form.value.thanksMessage
    form.value.order = data.order ?? 0
    if (data.fields?.length) form.value.fields = data.fields
  }
  loading.value = false
})
</script>
