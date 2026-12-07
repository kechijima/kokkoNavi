<template>
  <div class="space-y-5">
    <p class="text-sm text-gray-500">LINEから送信された問い合わせを確認・管理できます。</p>

    <!-- サマリー -->
    <div class="grid grid-cols-2 lg:grid-cols-3 gap-4">
      <div class="card">
        <p class="text-2xl font-bold text-gray-800">{{ filteredInquiries.length.toLocaleString() }}</p>
        <p class="text-sm text-gray-500 mt-1">総件数</p>
      </div>
      <div class="card">
        <p class="text-2xl font-bold text-peach-500">{{ countByStatus.new }}</p>
        <p class="text-sm text-gray-500 mt-1">🆕 未対応</p>
      </div>
      <div class="card">
        <p class="text-2xl font-bold text-emerald-500">{{ countByStatus.done }}</p>
        <p class="text-sm text-gray-500 mt-1">✅ 対応済み</p>
      </div>
    </div>

    <!-- 一覧 -->
    <div class="card p-0 overflow-hidden">
      <div class="flex items-center justify-between px-5 py-4 border-b border-gray-100 gap-3 flex-wrap">
        <h2 class="section-title mb-0 flex-shrink-0">問い合わせ一覧</h2>
        <div class="flex items-center gap-2 flex-wrap">
          <select v-model="formFilter" class="input text-sm py-1.5 max-w-xs">
            <option value="">すべてのフォーム</option>
            <option v-for="f in inquiryForms" :key="f.id" :value="f.id">{{ f.title || '（タイトル未設定）' }}</option>
          </select>
          <select v-model="statusFilter" class="input text-sm py-1.5">
            <option value="">すべてのステータス</option>
            <option value="new">未対応</option>
            <option value="done">対応済み</option>
          </select>
        </div>
      </div>

      <div v-if="loading" class="p-8 text-center text-gray-400 text-sm">読み込み中...</div>
      <div v-else-if="filteredInquiries.length === 0" class="p-10 text-center text-gray-400">
        <p class="text-3xl mb-2">📮</p>
        <p class="text-sm">{{ inquiries.length === 0 ? 'まだ問い合わせがありません' : '該当する問い合わせがありません' }}</p>
      </div>

      <div v-else class="divide-y divide-gray-50">
        <button
          v-for="i in filteredInquiries"
          :key="i.id"
          class="w-full flex items-center gap-3 px-5 py-3 hover:bg-peach-50 transition-colors text-left"
          @click="selected = i"
        >
          <img v-if="i.pictureUrl" :src="i.pictureUrl" class="w-9 h-9 rounded-full object-cover flex-shrink-0" alt="" />
          <div v-else class="w-9 h-9 bg-peach-100 rounded-full flex items-center justify-center flex-shrink-0">
            <span class="text-peach-600 text-sm font-medium">{{ i.displayName?.charAt(0) ?? '?' }}</span>
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <p class="text-sm font-medium text-gray-800 truncate">{{ i.displayName || '（名称未取得）' }}</p>
              <span class="badge badge-gray text-xs flex-shrink-0 truncate max-w-[10rem]">{{ i.formTitle }}</span>
            </div>
            <p class="text-xs text-gray-400">{{ formatDate(i.createdAt) }}</p>
          </div>
          <span :class="['badge text-xs flex-shrink-0', i.status === 'done' ? 'badge-green' : 'badge-peach']">
            {{ i.status === 'done' ? '✅ 対応済み' : '🆕 未対応' }}
          </span>
        </button>
      </div>
    </div>

    <!-- 詳細モーダル -->
    <div v-if="selected" class="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4" @click.self="selected = null">
      <div class="card w-full max-w-lg max-h-[85vh] overflow-y-auto">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-center gap-3">
            <img v-if="selected.pictureUrl" :src="selected.pictureUrl" class="w-10 h-10 rounded-full object-cover" alt="" />
            <div v-else class="w-10 h-10 bg-peach-100 rounded-full flex items-center justify-center">
              <span class="text-peach-600 text-sm font-medium">{{ selected.displayName?.charAt(0) ?? '?' }}</span>
            </div>
            <div>
              <p class="text-sm font-semibold text-gray-800">{{ selected.displayName || '（名称未取得）' }}</p>
              <p class="text-xs text-gray-400">{{ formatDate(selected.createdAt) }}</p>
            </div>
          </div>
          <button @click="selected = null" class="btn-ghost px-2 py-1 text-sm">✕</button>
        </div>

        <div class="mb-4">
          <span class="badge badge-gray text-xs">{{ selected.formTitle }}</span>
        </div>

        <div class="space-y-3 mb-5">
          <div v-for="f in selected.fieldsSnapshot ?? []" :key="f.id" class="border border-gray-100 rounded-xl p-3 bg-warm-50">
            <p class="text-xs font-medium text-gray-500 mb-1">{{ f.label }}</p>
            <p class="text-sm text-gray-800 whitespace-pre-line">{{ formatAnswer(selected.answers?.[f.id]) }}</p>
          </div>
        </div>

        <div class="flex items-center gap-3 pt-3 border-t border-gray-100">
          <NuxtLink :to="`/users/${selected.userId}`" class="btn-secondary text-sm">👤 ユーザーを見る</NuxtLink>
          <button
            v-if="selected.status !== 'done'"
            @click="updateStatus(selected, 'done')"
            class="btn-primary text-sm ml-auto"
          >✅ 対応済みにする</button>
          <button
            v-else
            @click="updateStatus(selected, 'new')"
            class="btn-secondary text-sm ml-auto"
          >未対応に戻す</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { collection, query, orderBy, onSnapshot, doc, updateDoc, serverTimestamp } from 'firebase/firestore'
import dayjs from 'dayjs'
import 'dayjs/locale/ja'
dayjs.locale('ja')

const { db } = useFirebase()
const loading = ref(true)
const inquiries = ref<any[]>([])
const inquiryForms = ref<{ id: string; title: string }[]>([])
const formFilter = ref('')
const statusFilter = ref('')
const selected = ref<any>(null)

const filteredInquiries = computed(() =>
  inquiries.value.filter(i =>
    (!formFilter.value || i.formId === formFilter.value) &&
    (!statusFilter.value || (i.status ?? 'new') === statusFilter.value)
  )
)

const countByStatus = computed(() => ({
  new: inquiries.value.filter(i => (i.status ?? 'new') === 'new').length,
  done: inquiries.value.filter(i => i.status === 'done').length,
}))

const formatDate = (ts: any) => {
  if (!ts) return ''
  const date = ts.toDate ? ts.toDate() : new Date(ts)
  return dayjs(date).format('YYYY/M/D HH:mm')
}

const formatAnswer = (val: any) => {
  if (Array.isArray(val)) return val.length ? val.join('、') : '（未回答）'
  return val || '（未回答）'
}

const updateStatus = async (inquiry: any, status: 'new' | 'done') => {
  await updateDoc(doc(db, 'inquiries', inquiry.id), { status, updatedAt: serverTimestamp() })
  selected.value = { ...inquiry, status }
}

onMounted(() => {
  const q = query(collection(db, 'inquiries'), orderBy('createdAt', 'desc'))
  onSnapshot(q, (snap) => {
    inquiries.value = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    loading.value = false
  }, (err) => {
    console.error('問い合わせ一覧の取得に失敗:', err)
    loading.value = false
  })

  onSnapshot(collection(db, 'inquiry_forms'), (snap) => {
    inquiryForms.value = snap.docs
      .map(d => ({ id: d.id, title: (d.data() as any).title ?? '' }))
      .sort((a, b) => a.title.localeCompare(b.title, 'ja'))
  })
})
</script>
