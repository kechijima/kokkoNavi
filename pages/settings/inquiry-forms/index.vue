<template>
  <div class="max-w-3xl mx-auto space-y-5">
    <div class="card bg-peach-50 border border-peach-200">
      <div class="flex items-start gap-3">
        <span class="text-2xl">📮</span>
        <div>
          <p class="font-semibold text-peach-800">問い合わせフォームについて</p>
          <p class="text-sm text-peach-700 mt-1">
            LINEから入力してもらう問い合わせフォームを、項目を自由に設定して複数作成できます。
            送信された内容はチャット欄と「問い合わせ一覧」に届きます。
          </p>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between">
      <h2 class="text-lg font-semibold text-gray-800">問い合わせフォーム一覧</h2>
      <NuxtLink to="/settings/inquiry-forms/new" class="btn-primary">＋ フォームを追加</NuxtLink>
    </div>

    <div v-if="loading" class="card text-center py-16 text-gray-400">読み込み中...</div>

    <div v-else-if="forms.length === 0" class="card text-center py-16 text-gray-400">
      <p class="text-4xl mb-3">📮</p>
      <p class="text-sm">問い合わせフォームがまだありません。「＋ フォームを追加」から作成してください。</p>
    </div>

    <div v-else class="card divide-y divide-gray-100">
      <div
        v-for="(f, index) in forms"
        :key="f.id"
        class="flex items-center gap-3 py-3"
      >
        <div class="flex flex-col flex-shrink-0">
          <button
            @click="move(index, -1)"
            :disabled="index === 0 || reordering"
            class="text-xs px-1.5 py-0.5 rounded text-gray-400 hover:text-peach-600 hover:bg-peach-50 disabled:opacity-25 disabled:hover:bg-transparent"
            title="上へ"
          >▲</button>
          <button
            @click="move(index, 1)"
            :disabled="index === forms.length - 1 || reordering"
            class="text-xs px-1.5 py-0.5 rounded text-gray-400 hover:text-peach-600 hover:bg-peach-50 disabled:opacity-25 disabled:hover:bg-transparent"
            title="下へ"
          >▼</button>
        </div>

        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <p class="text-sm font-medium text-gray-800 truncate">{{ f.title || '（タイトル未設定）' }}</p>
            <span :class="['badge text-xs flex-shrink-0', f.isActive ? 'badge-green' : 'badge-gray']">
              {{ f.isActive ? '有効' : '無効' }}
            </span>
          </div>
          <p class="text-xs text-gray-400 mt-0.5 truncate">{{ f.description || '説明未設定' }}</p>
          <p class="text-xs text-gray-400 mt-0.5">項目 {{ f.fields?.length ?? 0 }}個</p>
        </div>

        <div class="flex items-center gap-2 flex-shrink-0">
          <label class="flex items-center gap-1.5 cursor-pointer">
            <div
              class="relative w-9 h-5 rounded-full transition-colors duration-200"
              :class="f.isActive ? 'bg-peach-500' : 'bg-gray-200'"
              @click="toggleActive(f)"
            >
              <div
                class="absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200"
                :class="f.isActive ? 'left-4' : 'left-0.5'"
              />
            </div>
          </label>
          <NuxtLink :to="`/settings/inquiry-forms/${f.id}`" class="btn-ghost text-xs px-2 py-1 text-gray-500 hover:text-gray-700">
            編集
          </NuxtLink>
          <button @click="deleteForm(f.id)" class="btn-ghost text-xs px-2 py-1 text-red-400 hover:text-red-500 hover:bg-red-50">
            削除
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { collection, onSnapshot, updateDoc, deleteDoc, doc, writeBatch, serverTimestamp } from 'firebase/firestore'

const { db } = useFirebase()

const forms = ref<any[]>([])
const loading = ref(true)
const reordering = ref(false)

const toggleActive = async (f: any) => {
  await updateDoc(doc(db, 'inquiry_forms', f.id), { isActive: !f.isActive, updatedAt: serverTimestamp() })
}

const deleteForm = async (id: string) => {
  if (!confirm('この問い合わせフォームを削除しますか？\n（これまでの回答履歴は残ります）')) return
  await deleteDoc(doc(db, 'inquiry_forms', id))
}

// 隣と入れ替えてorderを0,1,2...に振り直して保存
const move = async (index: number, direction: -1 | 1) => {
  const target = index + direction
  if (target < 0 || target >= forms.value.length) return
  reordering.value = true
  try {
    const reordered = [...forms.value]
    ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
    const batch = writeBatch(db)
    reordered.forEach((f, i) => {
      batch.update(doc(db, 'inquiry_forms', f.id), { order: i, updatedAt: serverTimestamp() })
    })
    await batch.commit()
  } finally {
    reordering.value = false
  }
}

onMounted(() => {
  onSnapshot(collection(db, 'inquiry_forms'), (snap) => {
    forms.value = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
    loading.value = false
  }, (err) => {
    console.error('問い合わせフォーム一覧の取得に失敗:', err)
    loading.value = false
  })
})
</script>
