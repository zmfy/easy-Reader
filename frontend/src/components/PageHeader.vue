<template>
  <div class="page-header">
    <el-button v-if="backAction" class="page-header-back" text @click="goBack">
      <IconChevronLeft :size="16" :stroke-width="1.75" />返回
    </el-button>
    <h1 class="page-title">{{ title }}</h1>
    <span v-if="count !== undefined && count !== ''" class="page-header-count">{{ count }}</span>
    <div v-if="$slots.actions" class="page-header-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { IconChevronLeft } from '@tabler/icons-vue'
import { resolveBack } from '@/utils/page-back'

// back：true = 返回上一页（站内无历史时跳 backFallback，未提供则不显示）；字符串 = 跳转到该路径
// 类型须 boolean 在前：运行时类型为 [Boolean, String] 时，无值写法 `back` 才会转成 true（否则是 ''）
const props = defineProps<{
  title: string
  back?: boolean | string
  backFallback?: string
  count?: number | string
}>()

const router = useRouter()

// vue-router 在 history.state.back 记录站内上一页；直接打开 / 新标签页时为 null
const hasHistory = typeof window !== 'undefined' && !!window.history.state?.back

const backAction = computed(() => resolveBack(props.back, hasHistory, props.backFallback))

function goBack() {
  const action = backAction.value
  if (!action) return
  if (action.type === 'push') router.push(action.path)
  else router.back()
}
</script>

<style scoped>
.page-header-back {
  margin-left: -8px;
  padding: 0 8px;
  color: var(--text-1);
}
.page-header-back > :deep(span) {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.page-header-back:hover { color: var(--accent); }

.page-header-count {
  font-size: 14px;
  color: var(--text-2);
}

.page-header-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

/* 间距统一由 gap 控制：Element Plus 的 .el-button + .el-button 左外边距会让间隔不均 */
.page-header-actions :deep(.el-button) {
  margin-left: 0;
}

/* 手机上多个按钮放不进标题行时会被挤到第二行、偏右悬空：直接独占一行、铺满宽度 */
@media (max-width: 640px) {
  .page-header-actions:has(> .el-button + .el-button) {
    flex-basis: 100%;
    flex-wrap: nowrap;
  }

  .page-header-actions:has(> .el-button + .el-button) > :deep(.el-button) {
    flex: 1 1 auto;
  }
}
</style>
