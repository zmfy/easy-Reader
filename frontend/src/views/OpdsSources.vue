<template>
  <DefaultLayout>
    <div class="page page--narrow opds-sources-page">
      <PageHeader title="外部书源">
        <template v-if="sources.length" #actions>
          <el-select v-model="sourceId" class="source-select" placeholder="选择书源" @change="openSource">
            <el-option v-for="s in sources" :key="s.id" :label="s.name" :value="s.id" />
          </el-select>
          <!-- 搜索在书源支持时才出现；回车搜索 -->
          <el-input
            v-if="currentSource && searchable"
            v-model="searchText"
            class="browse-search"
            placeholder="搜索这个书源"
            clearable
            @keyup.enter="onSearch"
          >
            <template #prefix><IconSearch :size="16" :stroke-width="1.75" /></template>
          </el-input>
          <!-- 编辑 / 删除 / 添加书源收进「⋯」，工具栏只留一行 -->
          <el-dropdown trigger="click" @command="onSourceCommand">
            <el-button class="more-btn" aria-label="书源操作">
              <IconDots :size="16" :stroke-width="1.75" />
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="edit" :disabled="!currentSource">
                  <IconPencil :size="16" :stroke-width="1.75" />编辑书源
                </el-dropdown-item>
                <el-dropdown-item command="delete" :disabled="!currentSource">
                  <IconTrash :size="16" :stroke-width="1.75" />删除书源
                </el-dropdown-item>
                <el-dropdown-item command="add" divided>
                  <IconPlus :size="16" :stroke-width="1.75" />添加书源
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </template>
      </PageHeader>

      <!-- 没有书源：说明不内置书源的理由 + 指南 -->
      <section v-if="sourcesLoaded && !sources.length" class="section-card">
        <div class="empty-state">
          <IconWorldDownload :size="40" :stroke-width="1.5" />
          <div class="empty-state-title">还没有外部书源</div>
          <div class="empty-state-desc">{{ OPDS_SOURCE_NOTICE }}</div>
          <GuideLink :guide="GUIDES.opdsSources" label="怎么添加，可以看" />
          <el-button type="primary" class="empty-add" @click="openSourceDialog(null)">
            <IconPlus :size="16" :stroke-width="1.75" />添加书源
          </el-button>
        </div>
      </section>

      <template v-else-if="currentSource">
        <!-- 导入进度与结果 -->
        <section v-if="job" class="section-card import-job">
          <div class="import-job-head">
            <h2 class="section-title">保存到书库</h2>
            <span class="import-job-progress">
              <IconLoader2 v-if="job.status === 'running'" class="spin" :size="16" :stroke-width="1.75" />
              已完成 {{ job.done }} / {{ job.total }}
            </span>
            <el-button v-if="job.status === 'finished'" text size="small" class="import-job-close" @click="job = null; jobNotice = ''">关闭</el-button>
          </div>
          <ul v-if="job.results.length" class="import-results">
            <li v-for="(r, i) in job.results" :key="i" :class="`is-${r.status}`">
              <template v-if="r.status === 'imported'">
                <IconCircleCheck :size="16" :stroke-width="1.75" />
                <router-link :to="`/book/${r.bookId}`">{{ r.title }}</router-link><span class="result-label">已入库</span>
              </template>
              <template v-else-if="r.status === 'exists'">
                <IconBooks :size="16" :stroke-width="1.75" />
                <router-link :to="`/book/${r.bookId}`">{{ r.title }}</router-link><span class="result-label">已在书库</span>
              </template>
              <template v-else>
                <IconAlertTriangle :size="16" :stroke-width="1.75" />
                <span>{{ r.title }}</span><span class="result-label">失败：{{ r.reason }}</span>
              </template>
            </li>
          </ul>
          <p v-if="jobNotice" class="note note--warning import-job-notice">{{ jobNotice }}</p>
        </section>

        <!-- 路径：进了下一层才显示 -->
        <div v-if="crumbs.length > 1" class="browse-toolbar">
          <nav class="crumbs" aria-label="路径">
            <template v-for="(c, i) in crumbs" :key="i">
              <IconChevronRight v-if="i > 0" class="crumb-sep" :size="14" :stroke-width="1.75" />
              <button v-if="i < crumbs.length - 1" type="button" class="crumb" @click="goCrumb(i)">{{ c.title }}</button>
              <span v-else class="crumb is-current">{{ c.title }}</span>
            </template>
          </nav>
        </div>

        <div v-if="feedLoading" class="browse-status">
          <IconLoader2 class="spin" :size="20" :stroke-width="1.75" />正在读取书源…
        </div>
        <div v-else-if="feedError" class="browse-status">
          <span>{{ feedError }}</span>
          <el-button size="small" @click="loadCurrent">重试</el-button>
        </div>
        <template v-else-if="feed">
          <div v-if="!feed.entries.length" class="browse-status">这一页没有内容</div>

          <section v-if="navEntries.length" class="section-card section-card--flush nav-list">
            <button v-for="(n, i) in navEntries" :key="i" type="button" class="nav-row" @click="openNav(n)">
              <IconFolder class="nav-row-icon" :size="18" :stroke-width="1.75" />
              <span class="nav-row-text">
                <span class="nav-row-title">{{ n.title }}</span>
                <span v-if="n.summary" class="nav-row-summary">{{ n.summary }}</span>
              </span>
              <IconChevronRight class="nav-row-arrow" :size="16" :stroke-width="1.75" />
            </button>
          </section>

          <div v-if="bookEntries.length" class="opds-grid">
            <div
              v-for="e in bookEntries"
              :key="e.id"
              class="opds-book"
              :class="{ 'is-selected': selected.has(e.id) }"
              @click="openDetail(e)"
            >
              <div class="book-cover">
                <img v-if="covers[e.id]" :src="covers[e.id]!" :alt="e.title" />
                <div v-else class="cover-placeholder" :style="{ background: placeholderGradient(e.title) }">
                  <span class="cover-title">{{ e.title }}</span>
                </div>
                <span class="pick" @click.stop>
                  <el-checkbox
                    :model-value="selected.has(e.id)"
                    :disabled="!selectable(e)"
                    :aria-label="`选择《${e.title}》`"
                    @change="toggle(e, !!$event)"
                  />
                </span>
                <el-tag v-if="e.inLibrary" size="small" type="success" class="status-badge">已在书库</el-tag>
                <el-tag v-else-if="e.unsupported" size="small" type="info" class="status-badge">不能导入</el-tag>
                <el-tag v-else-if="e.sameName" size="small" type="warning" class="status-badge">书库里有同名书</el-tag>
              </div>
              <div class="book-info">
                <div class="book-title" :title="e.title">{{ e.title }}</div>
                <div class="book-author">{{ e.authors.join('、') || '未知作者' }}</div>
                <div v-if="e.unsupported" class="book-reason" :title="e.unsupported">{{ e.unsupported }}</div>
                <div v-else-if="e.download" class="book-meta"><span class="tag format">{{ e.download.format.toUpperCase() }}</span></div>
              </div>
            </div>
          </div>

          <div v-if="feed.prev || feed.next" class="pager">
            <el-button :disabled="!feed.prev" @click="goPage(feed.prev!)">
              <IconChevronLeft :size="16" :stroke-width="1.75" />上一页
            </el-button>
            <el-button :disabled="!feed.next" @click="goPage(feed.next!)">
              下一页<IconChevronRight :size="16" :stroke-width="1.75" />
            </el-button>
          </div>
        </template>

        <!-- 底部浮动条：sticky，滚到底时停在内容之后，不遮挡最后一行 -->
        <div v-if="selected.size" class="selection-bar">
          <span>已选 {{ selected.size }} 本</span>
          <el-button text size="small" @click="selected.clear()">清空</el-button>
          <el-button type="primary" :disabled="jobRunning" :loading="submitting" @click="saveSelected">保存到书库</el-button>
        </div>
      </template>

      <OpdsSourceDialog v-model="sourceDialogOpen" :source="editingSource" @saved="onSourceSaved" />
      <OpdsBookDialog
        v-model="detailOpen"
        :entry="detail"
        :cover-url="detail ? covers[detail.id] : null"
        :busy="jobRunning || submitting"
        @save="saveOne"
      />
    </div>
  </DefaultLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  IconAlertTriangle, IconBooks, IconChevronLeft, IconChevronRight, IconCircleCheck, IconFolder,
  IconDots, IconLoader2, IconPencil, IconPlus, IconSearch, IconTrash, IconWorldDownload,
} from '@tabler/icons-vue'
import DefaultLayout from '@/layouts/DefaultLayout.vue'
import PageHeader from '@/components/PageHeader.vue'
import GuideLink from '@/components/GuideLink.vue'
import OpdsSourceDialog from '@/components/OpdsSourceDialog.vue'
import OpdsBookDialog from '@/components/OpdsBookDialog.vue'
import { opdsSourcesApi } from '@/api/opds-sources'
import {
  OPDS_SOURCE_NOTICE, createCoverLoader, imageProxyUrl, placeholderGradient, popTo, pushCrumb, selectable, toImportItem,
  type Crumb,
} from '@/utils/opds-browse'
import { GUIDES } from '@/utils/links'
import { errorMessage } from '@/composables/useReader'
import type { OpdsBookEntry, OpdsFeed, OpdsImportJob, OpdsNavEntry, OpdsSource } from '@/types'

const POLL_MS = 2000

const sources = ref<OpdsSource[]>([])
const sourcesLoaded = ref(false)
const sourceId = ref('')
const currentSource = computed(() => sources.value.find(s => s.id === sourceId.value) ?? null)

const crumbs = ref<Crumb[]>([])
const feed = ref<OpdsFeed | null>(null)
const feedLoading = ref(false)
const feedError = ref('')
// 书源只在首页声明搜索：见过一次就一直显示搜索框（换书源时重置）
const searchable = ref(false)
const searchText = ref('')
let loadSeq = 0

const navEntries = computed(() => (feed.value?.entries.filter(e => e.kind === 'nav') ?? []) as OpdsNavEntry[])
const bookEntries = computed(() => (feed.value?.entries.filter(e => e.kind === 'book') ?? []) as OpdsBookEntry[])

// 勾选跨页保留（同一书源内），换书源清空
const selected = reactive(new Map<string, OpdsBookEntry>())

// 封面：图片代理要带登录令牌，经 api 层取 Blob 转 object URL；换页 / 离开时释放
const covers = reactive<Record<string, string | null>>({})
const coverLoader = createCoverLoader(path => opdsSourcesApi.image(path).then(r => r.data))

const job = ref<OpdsImportJob | null>(null)
const jobRunning = computed(() => job.value?.status === 'running')
const submitting = ref(false)
const jobNotice = ref('')
let pollTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false

const detail = ref<OpdsBookEntry | null>(null)
const detailOpen = ref(false)
const sourceDialogOpen = ref(false)
const editingSource = ref<OpdsSource | null>(null)

async function loadSources(preferId?: string) {
  try {
    const resp = await opdsSourcesApi.list()
    sources.value = resp.data.data ?? []
  } catch (err) {
    ElMessage.error(errorMessage(err, '读取书源失败'))
    return
  } finally {
    sourcesLoaded.value = true
  }
  const keep = sources.value.find(s => s.id === (preferId || sourceId.value))
  const next = keep ?? sources.value[0]
  if (!next) { sourceId.value = ''; resetBrowse(); return }
  // 编辑当前书源（地址可能变了）或换了书源：回到首页重新读
  if (next.id !== sourceId.value || preferId) {
    sourceId.value = next.id
    openSource()
  }
}

function resetBrowse() {
  coverLoader.clear()
  for (const k of Object.keys(covers)) delete covers[k]
  feed.value = null
  feedError.value = ''
  crumbs.value = []
  selected.clear()
  searchable.value = false
  searchText.value = ''
}

function openSource() {
  resetBrowse()
  const s = currentSource.value
  if (!s) return
  crumbs.value = [{ title: '首页', url: s.url }]
  loadCurrent()
}

async function loadCurrent() {
  const s = currentSource.value
  const crumb = crumbs.value[crumbs.value.length - 1]
  if (!s || !crumb) return
  const seq = ++loadSeq
  feedLoading.value = true
  feedError.value = ''
  try {
    const resp = crumb.query !== undefined
      ? await opdsSourcesApi.search(s.id, crumb.query)
      : await opdsSourcesApi.feed(s.id, crumb.url)
    if (seq !== loadSeq) return
    feed.value = resp.data.data!
    if (feed.value.searchable) searchable.value = true
    loadCovers(s.id)
  } catch (err) {
    if (seq !== loadSeq) return
    feed.value = null
    feedError.value = errorMessage(err, '读取书源失败')
  } finally {
    if (seq === loadSeq) feedLoading.value = false
  }
}

function loadCovers(sid: string) {
  coverLoader.clear()
  for (const k of Object.keys(covers)) delete covers[k]
  for (const e of bookEntries.value) {
    const path = imageProxyUrl(sid, e.thumbnail || e.cover)
    if (!path) continue
    coverLoader.load(path).then(u => { if (u) covers[e.id] = u })
  }
}

function openNav(n: OpdsNavEntry) {
  crumbs.value = pushCrumb(crumbs.value, { title: n.title, url: n.href })
  loadCurrent()
}

function goCrumb(i: number) {
  crumbs.value = popTo(crumbs.value, i)
  loadCurrent()
}

// 翻页：同一层换地址，不加路径
function goPage(url: string) {
  const last = crumbs.value[crumbs.value.length - 1]
  crumbs.value = [...crumbs.value.slice(0, -1), { title: last.title, url }]
  loadCurrent()
  window.scrollTo?.({ top: 0 })
}

function onSearch() {
  const q = searchText.value.trim()
  if (!q) return
  crumbs.value = pushCrumb(crumbs.value.slice(0, 1), { title: `搜索「${q}」`, query: q })
  loadCurrent()
}

function toggle(e: OpdsBookEntry, checked: boolean) {
  if (checked && selectable(e)) selected.set(e.id, e)
  else selected.delete(e.id)
}

function openDetail(e: OpdsBookEntry) {
  detail.value = e
  detailOpen.value = true
}

function saveSelected() {
  startImport([...selected.values()])
}

function saveOne(e: OpdsBookEntry) {
  detailOpen.value = false
  startImport([e])
}

async function startImport(entries: OpdsBookEntry[]) {
  const s = currentSource.value
  if (!s || !entries.length) return
  submitting.value = true
  try {
    const resp = await opdsSourcesApi.startImport(s.id, entries.map(toImportItem))
    entries.forEach(e => selected.delete(e.id))
    jobNotice.value = ''
    job.value = resp.data.data!
    pollJob(job.value.id)
  } catch (err) {
    const data = (err as { response?: { status?: number; data?: { data?: { jobId?: string } } } })?.response
    // 已有导入任务：直接显示它的进度
    if (data?.status === 409 && data.data?.data?.jobId) {
      ElMessage.warning(errorMessage(err, '已有导入任务在运行'))
      pollJob(data.data.data.jobId, 0)
    } else {
      ElMessage.error(errorMessage(err, '保存到书库失败'))
    }
  } finally {
    submitting.value = false
  }
}

const POLL_MAX_FAILURES = 3

// 读进度出错：临时错误重试，连续 3 次失败或任务已不存在（404，服务重启）就不再等，让页面能继续用
function pollJob(jobId: string, delay = POLL_MS, failures = 0) {
  clearTimeout(pollTimer)
  pollTimer = setTimeout(async () => {
    try {
      const resp = await opdsSourcesApi.importJob(jobId)
      if (disposed) return
      job.value = resp.data.data!
      jobNotice.value = ''
    } catch (err) {
      if (disposed) return
      const status = (err as { response?: { status?: number } })?.response?.status
      if (status !== 404 && failures + 1 < POLL_MAX_FAILURES) { pollJob(jobId, POLL_MS, failures + 1); return }
      jobNotice.value = '无法获取导入进度，请到书库查看结果'
      ElMessage.warning(jobNotice.value)
      if (job.value) job.value = { ...job.value, status: 'finished' }
      loadCurrent()
      return
    }
    if (job.value.status === 'running') pollJob(jobId)
    else if (job.value.sourceId === sourceId.value) loadCurrent() // 刷新「已在书库」标记
  }, delay)
}

function openSourceDialog(s: OpdsSource | null) {
  editingSource.value = s
  sourceDialogOpen.value = true
}

function onSourceSaved(s: OpdsSource) {
  loadSources(s.id)
}

function onSourceCommand(cmd: string) {
  if (cmd === 'edit') openSourceDialog(currentSource.value)
  else if (cmd === 'delete') onDeleteSource()
  else if (cmd === 'add') openSourceDialog(null)
}

async function onDeleteSource() {
  const s = currentSource.value
  if (!s) return
  try {
    await ElMessageBox.confirm(`删除书源「${s.name}」？已导入书库的书不受影响。`, '删除书源', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
    })
  } catch { return }
  try {
    await opdsSourcesApi.remove(s.id)
    ElMessage.success('书源已删除')
    sourceId.value = ''
    await loadSources()
  } catch (err) {
    ElMessage.error(errorMessage(err, '删除失败'))
  }
}

onMounted(() => loadSources())
onUnmounted(() => {
  disposed = true
  clearTimeout(pollTimer)
  loadSeq++
  coverLoader.clear()
})
</script>

<style scoped>
.source-select { width: 180px; }
.browse-search { width: 240px; }
.more-btn { padding: 8px 10px; }
:deep(.el-dropdown-menu__item) { gap: 6px; }
.page-header-actions .el-button svg { margin-right: 4px; }
.empty-state svg { color: var(--text-2); }
.empty-state-desc { max-width: 520px; }
.empty-add { margin-top: 12px; }
.empty-add svg { margin-right: 4px; }

/* 导入进度 */
.import-job { margin-bottom: 16px; }
.import-job-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.import-job-head .section-title { margin: 0; }
.import-job-progress {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-1);
}
.import-job-close { margin-left: auto; }
.import-job-notice { margin: 12px 0 0; }
.import-results {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
  font-size: 13px;
}
.import-results li {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-1);
  overflow-wrap: anywhere;
}
.import-results li svg { flex: none; }
.import-results li.is-imported svg { color: var(--success); }
.import-results li.is-exists svg { color: var(--text-2); }
.import-results li.is-failed svg { color: var(--danger); }
.import-results a { color: var(--accent); text-decoration: none; }
.import-results a:hover { text-decoration: underline; }
.result-label { color: var(--text-2); }
.import-results li.is-failed .result-label { color: var(--danger); }

/* 路径与搜索 */
.browse-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}
.crumbs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
  flex: 1;
  font-size: 13px;
}
.crumb {
  padding: 2px 4px;
  border: none;
  background: none;
  font: inherit;
  color: var(--accent);
  cursor: pointer;
  border-radius: 4px;
}
.crumb:hover { background: var(--accent-soft); }
.crumb.is-current { color: var(--text-0); font-weight: 500; cursor: default; }
.crumb.is-current:hover { background: none; }
.crumb-sep { color: var(--text-2); }

.browse-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 16px;
  font-size: 13px;
  color: var(--text-2);
  text-align: center;
}
.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* 导航条目：列表行 */
.nav-list { margin-bottom: 20px; }
.nav-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12px 20px;
  border: none;
  border-bottom: 1px solid var(--card-border);
  background: none;
  font: inherit;
  text-align: left;
  color: var(--text-0);
  cursor: pointer;
}
.nav-row:last-child { border-bottom: none; }
.nav-row:hover { background: var(--accent-soft); }
.nav-row-icon { flex: none; color: var(--accent); }
.nav-row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.nav-row-title { font-size: 14px; }
.nav-row-summary {
  font-size: 12px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nav-row-arrow { flex: none; color: var(--text-2); }

/* 书目：封面网格（同书库卡片） */
.opds-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(172px, 1fr));
  gap: 22px;
}
.opds-book {
  background: var(--bg-1);
  border: 1px solid var(--card-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
}
.opds-book:hover {
  transform: translateY(-2px);
  border-color: var(--accent-line);
  box-shadow: 0 6px 20px color-mix(in srgb, var(--accent) 14%, transparent);
}
.opds-book.is-selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.book-cover {
  position: relative;
  aspect-ratio: 3/4;
  overflow: hidden;
  background: var(--bg-2);
}
.book-cover img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}
.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px 12px;
}
.cover-title {
  font-size: 15px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.82);
  text-align: center;
  line-height: 1.5;
  word-break: break-all;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-family: 'Noto Serif SC', serif;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
}
/* 左上角勾选：底板保证在任何封面上都看得清 */
.pick {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 3;
  display: inline-flex;
  padding: 0 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--card-bg) 88%, transparent);
}
.pick .el-checkbox { height: 24px; }
.status-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  max-width: calc(100% - 52px);
}
.book-info { padding: 10px 12px 12px; }
.book-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-bottom: 3px;
  line-height: 1.4;
}
.book-author {
  font-size: 11px;
  color: var(--text-2);
  margin-bottom: 7px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-meta { display: flex; gap: 4px; }
.tag {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 500;
  line-height: 1.5;
}
.tag.format { background: var(--bg-2); color: var(--text-1); }
.book-reason {
  font-size: 11px;
  line-height: 1.5;
  color: var(--warning);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pager {
  display: flex;
  justify-content: center;
  gap: 12px;
  margin-top: 24px;
}
.pager svg { margin: 0 2px; }

/* 底部浮动条：sticky，不脱离文档流，滚到底时停在内容之后 */
.selection-bar {
  position: sticky;
  bottom: 16px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 12px;
  width: fit-content;
  max-width: 100%;
  margin: 24px auto 0;
  padding: 10px 12px 10px 20px;
  border: 1px solid var(--card-border);
  border-radius: 999px;
  background: var(--card-bg);
  box-shadow: 0 6px 24px color-mix(in srgb, var(--accent) 18%, transparent);
  font-size: 14px;
  color: var(--text-0);
}

@media (max-width: 768px) {
  .opds-sources-page :deep(.page-header-actions) { width: 100%; flex-wrap: nowrap; }
  .source-select { width: 34%; min-width: 0; flex: none; }
  .browse-search { width: auto; flex: 1; min-width: 0; }
  .nav-row { padding: 12px 16px; }
}
@media (max-width: 480px) {
  .opds-grid {
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 12px;
  }
}
</style>
