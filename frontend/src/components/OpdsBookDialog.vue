<template>
  <el-dialog
    :model-value="modelValue"
    title="书目详情"
    width="560px"
    align-center
    :fullscreen="isNarrow"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="entry" class="opds-detail">
      <div class="detail-head">
        <div class="detail-cover">
          <img v-if="coverUrl" :src="coverUrl" :alt="entry.title" />
          <div v-else class="detail-cover-placeholder" :style="{ background: placeholderGradient(entry.title) }">
            <span>{{ entry.title }}</span>
          </div>
        </div>
        <dl class="detail-fields">
          <dt>书名</dt><dd class="detail-title">{{ entry.title }}</dd>
          <dt>作者</dt><dd>{{ entry.authors.join('、') || '未知作者' }}</dd>
          <dt>格式</dt><dd>{{ entry.download ? entry.download.format.toUpperCase() : '—' }}</dd>
          <dt>分类</dt><dd>{{ entry.categories.join('、') || '—' }}</dd>
        </dl>
      </div>

      <p v-if="entry.inLibrary" class="note">
        已在书库：<router-link :to="`/book/${entry.inLibrary.bookId}`">查看书库里的这本</router-link>
      </p>
      <p v-else-if="entry.unsupported" class="note note--warning">不能导入：{{ entry.unsupported }}</p>
      <p v-else-if="entry.sameName" class="note note--warning">
        书库里有同名书：<router-link :to="`/book/${entry.sameName.bookId}`">《{{ entry.sameName.title }}》</router-link>，仍可保存
      </p>

      <div class="detail-summary-title">简介</div>
      <div class="detail-summary">{{ entry.summary || '书源没有提供简介' }}</div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
      <el-button type="primary" :disabled="!entry || !selectable(entry) || busy" @click="entry && emit('save', entry)">保存到书库</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { selectable, placeholderGradient } from '@/utils/opds-browse'
import type { OpdsBookEntry } from '@/types'

defineProps<{ modelValue: boolean; entry: OpdsBookEntry | null; coverUrl?: string | null; busy?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [boolean]; save: [OpdsBookEntry] }>()

const isNarrow = useMediaQuery('(max-width: 768px)')
</script>

<style scoped>
.detail-head {
  display: flex;
  gap: 16px;
  margin-bottom: 16px;
}
.detail-cover {
  flex: none;
  width: 120px;
  aspect-ratio: 3/4;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--bg-2);
}
.detail-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.detail-cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  font-size: 13px;
  font-family: 'Noto Serif SC', serif;
  color: rgba(255, 255, 255, 0.82);
  text-align: center;
  word-break: break-all;
}
.detail-fields {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 12px;
  margin: 0;
  font-size: 13px;
  align-content: start;
}
.detail-fields dt { color: var(--text-2); }
.detail-fields dd { margin: 0; color: var(--text-0); overflow-wrap: anywhere; }
.detail-title { font-weight: 600; }
.opds-detail .note { margin: 0 0 16px; }
.opds-detail .note a { color: var(--accent); }
.detail-summary-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-0);
  margin-bottom: 6px;
}
.detail-summary {
  font-family: 'Noto Serif SC', serif;
  font-size: 14px;
  line-height: 1.8;
  color: var(--text-1);
  white-space: pre-line;
  max-height: 320px;
  overflow-y: auto;
}
</style>
