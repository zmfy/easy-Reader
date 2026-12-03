<template>
  <el-button :title="labels.full" @click="onClick">
    <component :is="state.status === 'done' ? IconCircleCheck : IconDownload" :size="16" :stroke-width="1.75" />
    {{ compact ? labels.short : labels.full }}
  </el-button>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { IconDownload, IconCircleCheck } from '@tabler/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useDownload } from '@/offline/download'

// 根元素就是按钮（模板根部不放注释，免得变成片段）：放在详情页封面按钮区，class 透传，与相邻按钮共用样式

const props = defineProps<{ bookId: string; title: string; author?: string }>()

const { state, start, pause, remove, refresh } = useDownload(props.bookId, { title: props.title, author: props.author })

// 手机上与「加入书架」各占半宽，换短文案（完整文案在 title 里）
const COMPACT_QUERY = '(max-width: 640px)'
const compact = ref(false)
let mql: MediaQueryList | null = null
const onMediaChange = (e: MediaQueryListEvent) => { compact.value = e.matches }

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

const labels = computed(() => {
  const s = state.value
  switch (s.status) {
    case 'downloading':
      return { full: `已下载 ${s.done} / ${s.total} 章`, short: `${s.done}/${s.total}` }
    case 'paused': {
      const reason = s.error === 'quota' ? ' · 手机存储空间不足' : s.error === 'network' ? ' · 网络中断' : ''
      return { full: `继续下载（${s.done} / ${s.total}）${reason}`, short: '继续下载' }
    }
    case 'done':
      return { full: `已下载 · ${formatBytes(s.bytes)}`, short: '已下载' }
    case 'outdated':
      return { full: '书已更新，重新下载', short: '需重新下载' }
    default:
      return { full: '下载到本机', short: '下载' }
  }
})

async function onClick() {
  const s = state.value.status
  if (s === 'downloading') {
    pause()
    return
  }
  if (s === 'done') {
    try {
      await ElMessageBox.confirm(`删除本机已下载的《${props.title}》？删除后需联网才能阅读。`, '删除离线下载', {
        type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
      })
    } catch {
      return
    }
    await remove()
    ElMessage.success('已删除本机下载')
    return
  }
  await start()
  const err = state.value.error
  if (err === 'replaced') ElMessage.warning('这本书已被整理版取代，请到新书页面下载')
  else if (err === 'gone') ElMessage.warning('这本书已不在书库中')
}

onMounted(() => {
  refresh()
  mql = window.matchMedia?.(COMPACT_QUERY) ?? null
  if (mql) {
    compact.value = mql.matches
    mql.addEventListener?.('change', onMediaChange)
  }
})

onBeforeUnmount(() => {
  mql?.removeEventListener?.('change', onMediaChange)
})
</script>
