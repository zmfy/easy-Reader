<template>
  <DefaultLayout>
    <div class="page page--narrow">
      <PageHeader title="问题书籍管理" back="/library" />
      <p class="page-subtitle">查看并清理乱码 / 重复 / 损坏书籍。物理删除不可恢复。</p>

      <div class="filters">
        <el-radio-group v-model="filter" @change="onFilterChange">
          <el-radio-button value="problems">全部 ({{ totals.problems }})</el-radio-button>
          <el-radio-button value="garbled">乱码 ({{ totals.garbled }})</el-radio-button>
          <el-radio-button value="duplicate">重复 ({{ totals.duplicate }})</el-radio-button>
          <el-radio-button value="damaged">损坏 ({{ totals.damaged }})</el-radio-button>
        </el-radio-group>
      </div>

      <div class="note note--warning warn-note">
        <IconAlertTriangle :size="16" :stroke-width="1.75" class="warn-note-icon" />
        <div>
          <strong>注意：物理删除会真的把磁盘上的文件删除，不可恢复。</strong>
          删除前请务必确认。仅删除"书库记录"则保留磁盘文件（下次扫描会重新发现）。
        </div>
      </div>

      <div class="section-card section-card--flush">
      <el-table v-loading="loading" class="problem-table" :data="books" empty-text="没有问题书籍">
        <el-table-column prop="status" label="状态" width="100">
          <template #default="{ row }">
            <el-tag v-if="isTocRow(row)" type="warning" size="small">目录</el-tag>
            <el-tag v-else :type="row.status === 'garbled' || row.status === 'damaged' ? 'danger' : 'warning'" size="small">
              {{ row.status === 'garbled' ? '乱码' : row.status === 'damaged' ? '损坏' : '重复' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="书名" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">
            <el-tooltip
              v-if="row.status === 'duplicate' && row.duplicate_of"
              content="跳转到保留的正本"
              placement="top"
            >
              <el-button link type="primary" class="title-link" @click="openCanonical(row)">
                {{ row.title }}
              </el-button>
            </el-tooltip>
            <el-tooltip
              v-else-if="row.status === 'garbled'"
              content="打开阅读器查看乱码内容"
              placement="top"
            >
              <el-button link type="warning" class="title-link" @click="openReader(row)">
                {{ row.title }}
              </el-button>
            </el-tooltip>
            <span v-else>{{ row.title }}</span>
            <span v-if="row.status === 'duplicate' && !row.duplicate_of" class="orphan-hint">
              （正本缺失）
            </span>
            <div v-if="row.status === 'damaged' && row.damage_reason" class="damage-reason">
              {{ row.damage_reason }}
            </div>
            <div v-if="isTocRow(row)" class="toc-suspect-reason">
              {{ row.toc_suspect }}
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="file_path" label="磁盘路径" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">
            <code class="path">{{ row.file_path }}</code>
          </template>
        </el-table-column>
        <el-table-column prop="file_size" label="大小" width="100">
          <template #default="{ row }">
            {{ formatSize(row.file_size) }}
          </template>
        </el-table-column>
        <el-table-column label="操作" width="240" fixed="right">
          <template #default="{ row }">
            <el-button v-if="isTocRow(row)" size="small" type="primary" @click="openDetail(row)">去整理</el-button>
            <el-button size="small" @click="onRemoveDbOnly(row)">仅删书库记录</el-button>
            <el-button size="small" type="danger" @click="onDeleteWithFile(row)">彻底删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      </div>

      <div v-if="pagination.totalPages > 1" class="pagination">
        <el-pagination
          v-model:current-page="pagination.page"
          :page-size="pagination.pageSize"
          :total="pagination.total"
          layout="prev, pager, next, ->, total"
          background
          @current-change="fetchBooks"
        />
      </div>
    </div>
  </DefaultLayout>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import DefaultLayout from '@/layouts/DefaultLayout.vue'
import { IconAlertTriangle } from '@tabler/icons-vue'
import PageHeader from '@/components/PageHeader.vue'
import { libraryApi } from '@/api/library'
import { deleteBookWithPrompts } from '@/composables/useBookDelete'
import type { Book } from '@/types'

const router = useRouter()

function openCanonical(book: Book): void {
  if (book.duplicate_of) router.push(`/book/${book.duplicate_of}`)
}

// 目录可疑行：状态不是 乱码/损坏/重复（正常、NULL、encoding_fixed 等）且带 toc_suspect
function isTocRow(book: Book): boolean {
  return !!book.toc_suspect && !['garbled', 'damaged', 'duplicate'].includes(book.status as string)
}

function openDetail(book: Book): void {
  router.push(`/book/${book.id}`)
}

function openReader(book: Book): void {
  router.push(`/reader/${book.id}`)
}

const books = ref<Book[]>([])
const loading = ref(false)
const filter = ref<'problems' | 'garbled' | 'duplicate' | 'damaged'>('problems')

const totals = reactive({ problems: 0, garbled: 0, duplicate: 0, damaged: 0 })

const pagination = reactive({
  page: 1,
  pageSize: 50,
  total: 0,
  totalPages: 0,
})

function formatSize(bytes?: number): string {
  if (!bytes) return '-'
  const units = ['B', 'KB', 'MB', 'GB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

async function fetchTotals(): Promise<void> {
  // Quick counts via small list calls (could be a dedicated endpoint later)
  try {
    const [p, g, d, x] = await Promise.all([
      libraryApi.list({ page: 1, pageSize: 1, status: 'problems' }),
      libraryApi.list({ page: 1, pageSize: 1, status: 'garbled' }),
      libraryApi.list({ page: 1, pageSize: 1, status: 'duplicate' }),
      libraryApi.list({ page: 1, pageSize: 1, status: 'damaged' }),
    ])
    totals.problems = p.data.pagination.total
    totals.garbled = g.data.pagination.total
    totals.duplicate = d.data.pagination.total
    totals.damaged = x.data.pagination.total
  } catch { /* ignore */ }
}

async function fetchBooks(): Promise<void> {
  loading.value = true
  try {
    const resp = await libraryApi.list({
      page: pagination.page,
      pageSize: pagination.pageSize,
      status: filter.value,
      sortBy: 'imported_at',
      sortOrder: 'desc',
    })
    books.value = resp.data.data
    Object.assign(pagination, resp.data.pagination)
  } finally {
    loading.value = false
  }
}

function onFilterChange(): void {
  pagination.page = 1
  void fetchBooks()
}

async function onRemoveDbOnly(book: Book): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `仅删除书库记录吗？\n\n磁盘文件 ${book.file_path} 不会被删除。\n下次扫描时该文件可能会被重新发现。`,
      '确认',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
    )
  } catch { return }
  const result = await deleteBookWithPrompts(book.id, { keep_file: true })
  if (!result) return
  ElMessage.success('已从书库移除，磁盘文件已保留')
  await Promise.all([fetchBooks(), fetchTotals()])
}

async function onDeleteWithFile(book: Book): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `彻底删除将物理删除磁盘文件！\n\n文件：${book.file_path}\n\n此操作不可恢复！确认继续吗？`,
      '危险操作 — 不可恢复',
      {
        type: 'error',
        confirmButtonText: '确认彻底删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
        dangerouslyUseHTMLString: false,
      },
    )
  } catch { return }
  const result = await deleteBookWithPrompts(book.id)
  if (!result) return
  const failures = result.warnings.filter(w => w.startsWith('failed to delete'))
  if (failures.length > 0) {
    ElMessage.warning(`数据库记录已删除，但磁盘文件删除失败：${failures.join('；')}`)
  } else if (result.files_deleted > 0) {
    ElMessage.success('已彻底删除（含磁盘文件）')
  } else {
    ElMessage.success('已删除记录（磁盘上未找到该文件）')
  }
  await Promise.all([fetchBooks(), fetchTotals()])
}

onMounted(async () => {
  await fetchTotals()
  await fetchBooks()
})
</script>

<style scoped>
.page-subtitle { margin: -12px 0 16px; font-size: 13px; color: var(--text-2); }
.filters { margin-bottom: 16px; }
.warn-note { display: flex; gap: 8px; margin-bottom: 16px; }
.warn-note-icon { flex: none; margin-top: 3px; color: var(--warning); }
.path { font-family: var(--font-mono); font-size: 12px; word-break: break-all; }
.pagination { display: flex; justify-content: center; margin-top: 20px; }
.title-link { padding: 0; font-weight: 500; }
.orphan-hint { font-size: 12px; color: var(--text-2); margin-left: 6px; }
.damage-reason { font-size: 12px; color: var(--danger); }
.toc-suspect-reason { font-size: 12px; color: var(--warning); }
/* 手机上固定在右侧的「操作」列（240px）会挤掉书名等列，只剩「状态」可见：取消固定，跟着横向滚动 */
@media (max-width: 640px) {
  .problem-table :deep(.el-table-fixed-column--right) { position: static !important; }
  .problem-table :deep(.el-table-fixed-column--right::before) { display: none; }
}
</style>
