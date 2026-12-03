<template>
  <div class="continue-page" aria-busy="true">
    <el-icon class="is-loading" :size="24"><IconLoader2 /></el-icon>
  </div>
</template>

<script setup lang="ts">
// 从桌面图标打开（PWA start_url）：进入上次读的书的书页（不直接进阅读器，返回才有去处）；没有或取不到时进书架
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { IconLoader2 } from '@tabler/icons-vue'
import { readerApi } from '@/api/reader'
import { listBooks, isReadableOffline } from '@/offline/db'
import { isOfflineLike } from '@/offline/errors'

const router = useRouter()

onMounted(async () => {
  try {
    const resp = await readerApi.lastRead()
    const bookId = resp.data.data?.bookId
    router.replace(bookId ? `/book/${bookId}` : '/shelf')
  } catch (err) {
    // 断网：直接进本机最近读的那本的阅读器；本机没有书则去书架
    if (isOfflineLike(err)) {
      const local = (await listBooks().catch(() => [])).find(isReadableOffline)
      if (local) { router.replace(`/reader/${local.bookId}`); return }
    }
    router.replace('/shelf')
  }
})
</script>

<style scoped>
.continue-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; color: var(--text-2); }
</style>
