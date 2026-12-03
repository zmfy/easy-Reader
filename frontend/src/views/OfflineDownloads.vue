<template>
  <DefaultLayout>
    <div class="page page--narrow">
      <PageHeader title="离线下载" />

      <div v-if="!loaded" class="empty-state">加载中…</div>
      <div v-else-if="books.length === 0" class="empty-state">
        <IconDownload :size="48" :stroke-width="1.5" />
        <div class="empty-state-title">还没有离线的书。打开书籍详情，点「下载到本机」</div>
      </div>

      <template v-else>
        <section v-if="fullBooks.length > 0" class="section-card">
          <h2 class="section-title">已下载</h2>
          <ul class="offline-list">
            <li v-for="b in fullBooks" :key="b.bookId" class="offline-row">
              <div class="offline-info">
                <a class="offline-title" href="#" @click.prevent="openBook(b)">{{ b.title || '未命名' }}</a>
                <div class="offline-meta">{{ statusText(b) }} · {{ mb(liveBytes(b)) }}</div>
              </div>
              <el-button size="small" @click="onRemove(b)">删除</el-button>
            </li>
          </ul>
        </section>

        <section v-if="autoBooks.length > 0" class="section-card">
          <div class="offline-head">
            <h2 class="section-title">自动缓存</h2>
            <el-button size="small" @click="onClearAuto">清空自动缓存</el-button>
          </div>
          <ul class="offline-list">
            <li v-for="b in autoBooks" :key="b.bookId" class="offline-row">
              <div class="offline-info">
                <a class="offline-title" href="#" @click.prevent="openBook(b)">{{ b.title || '未命名' }}</a>
                <div class="offline-meta">已缓存 {{ b.downloadedChapters }} 章 · {{ mb(b.bytes) }}</div>
              </div>
              <el-button size="small" @click="onRemove(b)">删除</el-button>
            </li>
          </ul>
        </section>

        <p class="offline-total">本机共占用约 {{ mb(usage) }}</p>
      </template>
    </div>
  </DefaultLayout>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { IconDownload } from '@tabler/icons-vue'
import DefaultLayout from '@/layouts/DefaultLayout.vue'
import PageHeader from '@/components/PageHeader.vue'
import { listBooks, deleteBookData, type OfflineBook } from '@/offline/db'
import { useDownload } from '@/offline/download'

const router = useRouter()
const books = ref<OfflineBook[]>([])
const loaded = ref(false)
const estimate = ref<number | null>(null)

const fullBooks = computed(() => books.value.filter(b => b.mode === 'full'))
const autoBooks = computed(() => books.value.filter(b => b.mode === 'auto'))

// 整本书的实时下载状态（共享任务状态，下载进行中能看到进度）
const downloads = new Map<string, ReturnType<typeof useDownload>>()
function dl(bookId: string) {
  let d = downloads.get(bookId)
  if (!d) { d = useDownload(bookId); downloads.set(bookId, d) }
  return d
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function liveBytes(b: OfflineBook): number {
  const s = dl(b.bookId).state.value
  return s.status === 'idle' ? b.bytes : s.bytes
}

function statusText(b: OfflineBook): string {
  const s = dl(b.bookId).state.value
  const status = s.status === 'idle' ? b.fullStatus : s.status
  if (status === 'downloading') {
    const done = s.status === 'idle' ? b.downloadedChapters : s.done
    const total = s.status === 'idle' ? b.totalChapters : s.total
    return `下载中 ${done}/${total}`
  }
  if (status === 'paused') return '已暂停'
  if (status === 'outdated') return '书已更新'
  return '已完成'
}

const usage = computed(() => estimate.value ?? books.value.reduce((sum, b) => sum + b.bytes, 0))

async function refresh() {
  books.value = await listBooks().catch(() => [])
  loaded.value = true
  try {
    const u = (await navigator.storage?.estimate?.())?.usage
    estimate.value = typeof u === 'number' ? u : null
  } catch { estimate.value = null }
}

async function removeBook(b: OfflineBook) {
  if (b.mode === 'full') await dl(b.bookId).remove()
  else await deleteBookData(b.bookId)
}

async function onRemove(b: OfflineBook) {
  await removeBook(b)
  await refresh()
}

async function onClearAuto() {
  await Promise.all(autoBooks.value.map(b => deleteBookData(b.bookId)))
  await refresh()
}

function openBook(b: OfflineBook) {
  router.push(`/reader/${b.bookId}`)
}

// 下载状态变化（完成 / 暂停等）后刷新列表，占用和状态保持最新
watch(
  () => fullBooks.value.map(b => dl(b.bookId).state.value.status).join(','),
  (_n, old) => { if (old) refresh() },
)

onMounted(refresh)
</script>

<style scoped>
.offline-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 4px; }
.offline-head .section-title { margin: 0; }
.offline-list { list-style: none; margin: 8px 0 0; padding: 0; }
.offline-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--card-border); }
.offline-row:first-child { border-top: none; }
.offline-info { min-width: 0; flex: 1; }
.offline-title { display: block; color: var(--text-0); font-weight: 500; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.offline-title:hover { color: var(--accent); }
.offline-meta { margin-top: 2px; font-size: 13px; color: var(--text-2); }
.offline-total { margin: 16px 0 0; font-size: 13px; color: var(--text-2); text-align: center; }
</style>
