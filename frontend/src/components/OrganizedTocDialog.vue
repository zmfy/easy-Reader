<template>
  <el-dialog
    :model-value="modelValue"
    :title="`整理后的目录 · ${title}`"
    width="560px"
    align-center
    :fullscreen="isNarrow"
    class="organized-toc-dialog"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="summary">{{ summary }}</div>
    <div class="toc-list">
      <div v-for="(r, i) in rows" :key="i" class="toc-item" :class="[r.kind, { volume: isVolume(r) }]" :style="indent(r)">
        <span v-if="r.kind !== 'same'" class="kind">{{ KIND_LABELS[r.kind] }}</span>{{ r.organized }}
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import type { TocDiffKind, TocDiffRow } from '@/utils/toc-diff'

// 审核时只看整理后的目录：用弹出层代替新窗口（PWA 在手机上开新窗口会跳出应用）
const props = defineProps<{
  modelValue: boolean
  title: string
  chapterCount: number
  /** 整理版一侧的对齐结果（不含「去掉」行），带改名 / 合并 / 新增标记 */
  rows: TocDiffRow[]
}>()

const emit = defineEmits<{ 'update:modelValue': [boolean] }>()

const isNarrow = useMediaQuery('(max-width: 768px)')

const KIND_LABELS: Record<TocDiffKind, string> = { same: '相同', renamed: '改名', merged: '合并', removed: '去掉', added: '新增' }

const minLevel = computed(() => Math.min(...props.rows.map(r => r.level)))
const hasNested = computed(() => props.rows.some(r => r.level > minLevel.value))
// 有下级时，最上一层算卷
function isVolume(r: TocDiffRow): boolean {
  return hasNested.value && r.level === minLevel.value
}
const summary = computed(() => {
  const volumes = props.rows.filter(isVolume).length
  return volumes > 0 ? `${volumes} 卷 · ${props.chapterCount} 章` : `${props.chapterCount} 章`
})

function indent(r: TocDiffRow) {
  const depth = Math.min(Math.max(r.level - minLevel.value, 0), 3)
  return depth ? { paddingLeft: `${10 + depth * 16}px` } : undefined
}
</script>

<style scoped>
.summary { font-size: 13px; color: var(--text-2); margin-bottom: 8px; }
.toc-list {
  border: 1px solid var(--card-border);
  border-radius: var(--radius-sm);
  font-size: 14px;
}
.toc-item {
  padding: 6px 10px;
  border-bottom: 1px solid var(--card-border);
  overflow-wrap: anywhere;
  color: var(--text-0);
}
.toc-item:last-child { border-bottom: none; }
.toc-item.volume { font-weight: 600; background: var(--bg-1); }
.kind { font-size: 12px; margin-right: 6px; }
.toc-item.merged .kind { color: var(--accent); }
.toc-item.renamed .kind { color: var(--warning); }
.toc-item.added .kind { color: var(--success); }
</style>

<style>
/* 非全屏时目录在弹窗内滚动；全屏（窄屏）时整页滚动 */
.organized-toc-dialog:not(.is-fullscreen) .el-dialog__body { max-height: 70vh; overflow: auto; }
</style>
