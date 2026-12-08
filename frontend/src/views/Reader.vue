<template>
  <div ref="pageRef" class="reader-page" :class="{ 'reader--eink': eink, 'dock-on': toolbarVisible, 'reader--stealth': stealth.active.value }" :style="readerStyle">

    <!-- ── PDF 原生渲染模式 ── -->
    <template v-if="isPdf">
      <div class="pdf-topbar">
        <el-button circle title="返回" @click="goBack"><IconChevronLeft :size="18" :stroke-width="1.75" /></el-button>
        <span class="pdf-topbar-title">PDF 阅读</span>
        <el-tooltip content="当前 PDF 打开方式不支持划线，可在设置中开启 PDF 插件" placement="bottom">
          <span class="pdf-topbar-note"><el-button text disabled aria-label="笔记（当前 PDF 打开方式不支持划线）"><IconHighlight :size="18" :stroke-width="1.75" /></el-button></span>
        </el-tooltip>
        <el-button class="pdf-topbar-map" text @click="openBookMap"><IconSitemap :size="18" :stroke-width="1.75" />&nbsp;学习导图</el-button>
      </div>
      <div class="pdf-viewer-area">
        <div v-if="pdfLoading" class="pdf-loading">
          <el-icon class="is-loading"><IconLoader2 /></el-icon>
          <span>正在加载 PDF…</span>
        </div>
        <iframe
          v-else-if="pdfBlobUrl"
          :src="pdfBlobUrl"
          class="pdf-frame"
          allowfullscreen
        />
        <div v-else class="pdf-error">PDF 加载失败，请检查文件是否完整</div>
      </div>
    </template>

    <!-- ── 章节阅读模式 ── -->
    <template v-else>
    <!-- 浅灰底 + 居中白色卡片「纸张」；顶栏吸顶，下滑隐藏、上滑显示 -->
    <div
      class="reader-content"
      ref="contentRef"
      @click="onContentClick"
      @scroll="handleScroll"
    >
      <header class="reader-nav" :class="{ hidden: !toolbarVisible }" @click.stop>
        <div class="nav-inner">
          <button class="nav-btn" title="返回" @click="goBack"><IconChevronLeft :size="22" :stroke-width="1.75" /></button>
          <span class="nav-title">{{ bookTitle }}</span>
          <span v-if="!reader.chaptersLoading.value" class="nav-progress">
            {{ reader.currentChapterIndex.value + 1 }} / {{ reader.chapters.value.length }}{{ readerStore.settings.pageMode === 'waterfall' ? ` ${unitLabel} · 瀑布流` : '' }}
          </span>
        </div>
        <!-- 全书进度：读到第几章 -->
        <div class="nav-bar"><i :style="{ width: bookProgress }" /></div>
      </header>

      <!-- 窄屏底栏：顶栏只留书名，功能按钮放这里；与顶栏一起显隐（点屏幕中间） -->
      <nav class="reader-dock" :class="{ hidden: !toolbarVisible, compact: dockCompact }" aria-label="阅读工具" @click.stop>
        <button class="dock-btn" aria-label="目录" @click="openToc('toc')"><IconList :size="22" :stroke-width="1.75" /><span>目录</span></button>
        <button class="dock-btn" aria-label="书签" @click="openToc('bookmark')"><IconBookmark :size="22" :stroke-width="1.75" /><span>书签</span></button>
        <button v-if="highlightable" class="dock-btn" :class="{ unsupported: pdfNoText }" :aria-label="noteTip" @click="openToc('note')"><IconHighlight :size="22" :stroke-width="1.75" /><span>笔记</span></button>
        <button class="dock-btn" aria-label="学习导图" @click="openBookMap"><IconSitemap :size="22" :stroke-width="1.75" /><span>导图</span></button>
        <button v-if="listenAvailable" class="dock-btn" :class="{ on: listenActive }" :aria-label="ttsReady ? '听书（MiniMax AI 语音）' : '听书（浏览器语音）'" @click="toggleListen"><IconHeadphones :size="22" :stroke-width="1.75" /><span>听书</span><i v-if="ttsReady" class="ai-badge">AI</i></button>
        <button v-if="aiReady" class="dock-btn" aria-label="问书（AI）" @click="openAsk"><IconSparkles :size="22" :stroke-width="1.75" /><span>问书</span></button>
        <button class="dock-btn" :aria-label="nightMode ? '切换到日间' : '切换到夜间'" @click="toggleNight"><component :is="nightMode ? IconSun : IconMoon" :size="22" :stroke-width="1.75" /><span>{{ nightMode ? '日间' : '夜间' }}</span></button>
        <button class="dock-btn" aria-label="阅读设置" @click="settingsPanelVisible = true"><IconSettings :size="22" :stroke-width="1.75" /><span>设置</span></button>
      </nav>

      <div class="paper" :class="{ 'pdf-wrapper': isPdfRender, listening: listenActive }" :style="paperStyle">
        <!-- 右侧悬浮工具栏：纸张右外侧的竖向胶囊，图标按钮 + 悬停提示（宽屏） -->
        <aside class="side-tools" @click.stop>
          <el-tooltip content="目录" placement="left" :show-after="300">
            <button class="side-tool" aria-label="目录" :class="{ on: tocVisible && tocTab === 'toc' }" @click="openToc('toc')"><IconList :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip content="书签（B 添加当前位置）" placement="left" :show-after="300">
            <button class="side-tool" aria-label="书签（B 添加当前位置）" :class="{ on: tocVisible && tocTab === 'bookmark' }" @click="openToc('bookmark')"><IconBookmark :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip v-if="highlightable" :content="noteTip" placement="left" :show-after="300">
            <button class="side-tool" :aria-label="noteTip" :class="{ on: tocVisible && tocTab === 'note', unsupported: pdfNoText }" @click="openToc('note')"><IconHighlight :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip content="学习导图" placement="left" :show-after="300">
            <button class="side-tool" aria-label="学习导图" @click="openBookMap"><IconSitemap :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip content="书籍详情" placement="left" :show-after="300">
            <button class="side-tool" aria-label="书籍详情" @click="router.push(`/book/${bookId}`)"><IconBook2 :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip :content="shelfLabel" placement="left" :show-after="300">
            <button class="side-tool" :aria-label="shelfLabel" :aria-pressed="onShelf" :class="{ on: onShelf }" @click="toggleShelf"><IconBooks :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip v-if="listenAvailable" :content="listenActive ? '关闭听书' : (ttsReady ? '听书（MiniMax AI 语音）' : '听书（浏览器语音）')" placement="left" :show-after="300">
            <button class="side-tool" :aria-label="listenActive ? '关闭听书' : (ttsReady ? '听书（MiniMax AI 语音）' : '听书（浏览器语音）')" :class="{ on: listenActive }" @click="toggleListen"><IconHeadphones :size="20" :stroke-width="1.75" /><span v-if="ttsReady" class="ai-badge">AI</span></button>
          </el-tooltip>
          <template v-if="aiReady">
            <span class="side-sep" />
            <el-tooltip content="前情提要（AI）" placement="left" :show-after="300">
              <button class="side-tool" aria-label="前情提要（AI）" :class="{ on: recapVisible }" @click="toggleRecap"><IconHistory :size="20" :stroke-width="1.75" /></button>
            </el-tooltip>
            <el-tooltip content="问书（AI）" placement="left" :show-after="300">
              <button class="side-tool" aria-label="问书（AI）" :class="{ on: askVisible }" @click="openAsk"><IconSparkles :size="20" :stroke-width="1.75" /></button>
            </el-tooltip>
          </template>
          <span class="side-sep" />
          <el-tooltip :content="nightMode ? '切换到日间' : '切换到夜间'" placement="left" :show-after="300">
            <button class="side-tool" :aria-label="nightMode ? '切换到日间' : '切换到夜间'" @click="toggleNight"><component :is="nightMode ? IconSun : IconMoon" :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <!-- 进入后按钮随正文搬走、收不到 mouseleave：用 disabled 收起提示，免得浮在原页面上 -->
          <el-tooltip content="摸鱼模式（`）" placement="left" :show-after="300" :disabled="stealth.active.value">
            <button class="side-tool" aria-label="摸鱼模式（`）" @click="toggleStealth"><IconEyeOff :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
          <el-tooltip content="阅读设置" placement="left" :show-after="300">
            <button class="side-tool" aria-label="阅读设置" @click="settingsPanelVisible = true"><IconSettings :size="20" :stroke-width="1.75" /></button>
          </el-tooltip>
        </aside>

        <!-- ── 离线提示：被整理版取代 / 已不在书库 / 已下载的书有更新 / 本章未缓存 ── -->
        <div v-if="offlineNoticeText" class="note note--warning offline-notice" role="status" @click.stop>
          <span>{{ offlineNoticeText }}</span>
          <el-button v-if="reader.offlineNotice.value?.kind === 'replaced' && reader.offlineNotice.value.replacedBy" link type="primary" @click="router.push(`/reader/${reader.offlineNotice.value.replacedBy}`)">打开新版</el-button>
          <el-button v-else-if="reader.offlineNotice.value?.kind === 'chapter-missing'" link type="primary" @click="openToc('toc')">目录</el-button>
        </div>

        <!-- ── 读取失败（如文件损坏）：显示后端给出的原因 ── -->
        <div v-if="reader.loadError.value" class="reader-load-error">
          <IconAlertTriangle :size="28" :stroke-width="1.75" />
          <p>{{ reader.loadError.value }}</p>
        </div>

        <!-- ── 打开时读取目录：大文件第一次打开要整本扫一遍，显示正在读取，免得以为没反应 ── -->
        <div v-else-if="reader.chaptersLoading.value" class="reader-opening" role="status">
          <el-icon class="is-loading"><IconLoader2 /></el-icon>
          <p>正在读取文件…</p>
          <p v-if="openingSlow" class="reader-opening-hint">文件较大，第一次打开需要多等一会儿</p>
        </div>

        <!-- ── 章节模式 ── -->
        <template v-else-if="readerStore.settings.pageMode === 'scroll'">
          <div v-if="loading" class="content-loading">
            <el-skeleton :rows="20" animated />
          </div>
          <template v-else>
            <div v-if="!isPdfRender && !(isImagePage(reader.currentContent.value) && !reader.chapters.value[reader.currentChapterIndex.value]?.title)" class="chapter-head">
              <div class="chapter-eyebrow">第 {{ reader.currentChapterIndex.value + 1 }} {{ unitLabel }}</div>
              <h1 class="chapter-heading">{{ chapterTitle }}</h1>
              <div class="chapter-meta">{{ chapterMeta(reader.currentContent.value) }}</div>
            </div>
            <div v-if="isPdfRender" class="chapter-content pdf-chapter" @click.capture="handleContentClick" @pointerup="onContentPointerUp">
              <PdfPage v-if="pdfDoc" :doc="pdfDoc" :page-number="reader.currentChapterIndex.value + 1" :fit-height="readerStore.settings.imageFit !== 'width'" @text-ready="onPdfTextReady" />
              <div v-else-if="pdfDocFailed" class="pdf-error">PDF 加载失败，请检查文件是否完整</div>
              <el-skeleton v-else :rows="20" animated />
            </div>
            <div
              v-else
              class="chapter-content"
              :class="{ 'image-page': isImagePage(reader.currentContent.value), 'fit-width': readerStore.settings.imageFit === 'width' }"
              v-html="hideLeadingTitle(reader.currentContent.value, chapterTitle)"
              :style="contentStyle"
              @click.capture="handleContentClick"
              @pointerup="onContentPointerUp"
            />
            <!-- 章末导航：上一章 · 目录 · 下一章 -->
            <nav class="chapter-end" @click.stop>
              <button class="end-btn" :disabled="reader.currentChapterIndex.value === 0" @click="goToPrevChapter"><IconChevronLeft :size="18" :stroke-width="1.75" />上一{{ unitLabel }}</button>
              <button class="end-btn" @click="openToc('toc')"><IconList :size="18" :stroke-width="1.75" />目录</button>
              <button class="end-btn primary" :disabled="reader.currentChapterIndex.value >= reader.chapters.value.length - 1" @click="goToNextChapter">下一{{ unitLabel }}<IconChevronRight :size="18" :stroke-width="1.75" /></button>
            </nav>
          </template>
        </template>

        <!-- ── 瀑布流模式：章节之间用分隔线 ── -->
        <template v-else>
          <section
            v-for="ch in waterfallChapters"
            :key="ch.index"
            :data-chapter-index="ch.index"
            class="waterfall-chapter"
          >
            <div v-if="!isPdfRender && !(isImagePage(ch.content) && !reader.chapters.value[ch.index]?.title)" class="chapter-head">
              <div class="chapter-eyebrow">第 {{ ch.index + 1 }} {{ unitLabel }}</div>
              <h1 class="chapter-heading">{{ ch.title }}</h1>
              <div class="chapter-meta">{{ chapterMeta(ch.content) }}</div>
            </div>
            <div v-if="isPdfRender" class="chapter-content pdf-chapter" @click.capture="handleContentClick" @pointerup="onContentPointerUp">
              <PdfPage v-if="pdfDoc" :doc="pdfDoc" :page-number="ch.index + 1" :fit-height="readerStore.settings.imageFit !== 'width'" @text-ready="onPdfTextReady" />
            </div>
            <div v-else class="chapter-content" :class="{ 'image-page': isImagePage(ch.content), 'fit-width': readerStore.settings.imageFit === 'width' }" v-html="hideLeadingTitle(ch.content, ch.title)" :style="contentStyle" @click.capture="handleContentClick" @pointerup="onContentPointerUp" />
          </section>
          <div v-if="waterfallLoading" class="waterfall-loading">
            <el-icon class="is-loading"><IconLoader2 /></el-icon> 加载中…
          </div>
          <div v-else-if="waterfallError" class="waterfall-end waterfall-error">
            <span>{{ waterfallError }}</span>
            <button class="end-btn" @click="retryWaterfall"><IconRefresh :size="16" :stroke-width="1.75" />重试</button>
          </div>
          <div v-else-if="!hasMoreChapters && waterfallChapters.length > 0" class="waterfall-end">
            — 本书完 —
          </div>
        </template>
      </div>
    </div>

    <!-- 划线 / 批注浮层 -->
    <HighlightMenu
      v-if="hlMenu"
      :x="hlMenu.x"
      :y="hlMenu.y"
      :mode="hlMenu.mode"
      :has-note="hlMenu.hasNote"
      :placement="hlMenu.placement"
      :ai-enabled="aiReady"
      @highlight="onHlHighlight"
      @note="onHlNote"
      @delete="onHlDelete"
      @expand="onHlExpand"
      @close="hlMenu = null"
    />

    <!-- AI 展开知识点（划线被删除时随之卸载） -->
    <MindExpandPanel
      v-if="mindHighlight"
      v-model="mindVisible"
      :book-id="bookId"
      :highlight="mindHighlight"
      :chapters="reader.chapters.value"
      @jump="onMindJump"
    />

    <!-- Settings Panel -->
    <el-drawer
      v-model="settingsPanelVisible"
      title="阅读设置"
      direction="rtl"
      size="340px"
      :modal-class="'reader-drawer'"
    >
      <div class="settings-panel">
        <!-- 窄屏：底栏放不下的「书架」「书籍详情」放在这里 -->
        <div class="setting-group narrow-only">
          <div class="setting-label">本书</div>
          <div class="mode-options">
            <button class="mode-btn" :class="{ active: onShelf }" :aria-pressed="onShelf" @click="toggleShelf">{{ onShelf ? '已在书架（点击移出）' : '加入书架' }}</button>
            <button class="mode-btn" @click="router.push(`/book/${bookId}`)">书籍详情</button>
          </div>
        </div>

        <!-- 阅读模式 -->
        <div class="setting-group">
          <div class="setting-label">阅读模式</div>
          <div class="mode-options">
            <button
              class="mode-btn"
              :class="{ active: readerStore.settings.pageMode === 'scroll' }"
              @click="setPageMode('scroll')"
            >章节翻页</button>
            <button
              class="mode-btn"
              :class="{ active: readerStore.settings.pageMode === 'waterfall' }"
              @click="setPageMode('waterfall')"
            >瀑布流</button>
          </div>
        </div>

        <!-- 点击屏幕：所有主题通用（原为墨水屏专属） -->
        <div class="setting-group">
          <div class="setting-label">点击屏幕</div>
          <div class="mode-options">
            <button
              class="mode-btn"
              :class="{ active: readerStore.settings.tapPaging }"
              @click="readerStore.updateSettings({ tapPaging: true })"
            >左右翻页</button>
            <button
              class="mode-btn"
              :class="{ active: !readerStore.settings.tapPaging }"
              @click="readerStore.updateSettings({ tapPaging: false })"
            >只呼出菜单</button>
          </div>
          <div class="tap-hint">{{ readerStore.settings.tapPaging ? '点屏幕左侧 / 右侧翻页，点中间呼出菜单' : '点屏幕任意位置呼出 / 收起菜单' }}；键盘方向键、设备的翻页键同样可用</div>
        </div>

        <!-- 漫画图片 / PDF 页面：只在当前内容有纯图片页、或是 PDF 时显示（共用 imageFit） -->
        <div v-if="hasImagePages || isPdfRender" class="setting-group">
          <div class="setting-label">{{ isPdfRender ? 'PDF 页面' : '漫画图片' }}</div>
          <div class="mode-options">
            <button
              class="mode-btn"
              :class="{ active: readerStore.settings.imageFit !== 'width' }"
              @click="readerStore.updateSettings({ imageFit: 'height' })"
            >适合高度</button>
            <button
              class="mode-btn"
              :class="{ active: readerStore.settings.imageFit === 'width' }"
              @click="readerStore.updateSettings({ imageFit: 'width' })"
            >适合宽度</button>
          </div>
        </div>

        <!-- 主题 -->
        <div class="setting-group">
          <div class="setting-label">主题</div>
          <div class="theme-options">
            <button
              v-for="(val, key) in readerStore.themes"
              :key="key"
              class="theme-btn"
              :class="{ active: readerStore.settings.theme === key }"
              :style="{ background: val.backgroundColor, color: val.fontColor, border: '2px solid ' + (readerStore.settings.theme === key ? 'var(--accent)' : 'color-mix(in srgb, var(--reader-text) 20%, transparent)') }"
              @click="readerStore.applyTheme(key as ReaderTheme)"
            >{{ val.label }}</button>
          </div>
        </div>

        <!-- 字号 -->
        <div class="setting-group">
          <div class="setting-label">字号 {{ readerStore.settings.fontSize }}px</div>
          <el-slider v-model="readerStore.settings.fontSize" :min="14" :max="48" @change="saveSettings" />
        </div>

        <!-- 行高 -->
        <div class="setting-group">
          <div class="setting-label">行高 {{ readerStore.settings.lineHeight }}</div>
          <el-slider v-model="readerStore.settings.lineHeight" :min="1.4" :max="2.5" :step="0.1" @change="saveSettings" />
        </div>

        <!-- 字间距 -->
        <div class="setting-group">
          <div class="setting-label">字间距 {{ readerStore.settings.letterSpacing }}px</div>
          <el-slider v-model="readerStore.settings.letterSpacing" :min="0" :max="5" :step="0.5" @change="saveSettings" />
        </div>

        <!-- 页面宽度 -->
        <div class="setting-group">
          <div class="setting-label">{{ isPdfRender ? '页面缩放' : '页面宽度' }} {{ readerStore.settings.pageWidth }}%</div>
          <el-slider v-model="readerStore.settings.pageWidth" :min="20" :max="MAX_PAGE_WIDTH" :step="2" @change="saveSettings" />
        </div>

        <!-- 字体 -->
        <div class="setting-group">
          <div class="setting-label">字体</div>
          <el-select v-model="readerStore.settings.fontFamily" @change="saveSettings" style="width:100%">
            <el-option
              v-for="f in readerStore.fontOptions"
              :key="f.value"
              :label="f.label"
              :value="f.value"
            />
          </el-select>
        </div>

        <!-- 摸鱼模式：按 ` 切换；Chrome / Edge 进入右下角小窗，其他浏览器在本页换成伪装样式 -->
        <div class="setting-group">
          <div class="setting-label">摸鱼模式配色</div>
          <div class="mode-options">
            <button
              v-for="opt in STEALTH_PALETTE_OPTIONS"
              :key="opt.value"
              class="mode-btn"
              :class="{ active: (readerStore.settings.stealthPalette ?? 'auto') === opt.value }"
              @click="readerStore.updateSettings({ stealthPalette: opt.value })"
            >{{ opt.label }}</button>
          </div>
        </div>
        <div class="setting-group">
          <div class="setting-label">摸鱼模式字号 {{ readerStore.settings.stealthFontSize ?? 14 }}px</div>
          <el-slider :model-value="readerStore.settings.stealthFontSize ?? 14" :min="12" :max="20" @change="(v: number | number[]) => readerStore.updateSettings({ stealthFontSize: Number(v) })" />
        </div>

        <!-- 重置 -->
        <el-button size="small" plain class="reset-btn" @click="readerStore.resetSettings()">恢复默认</el-button>

        <div class="shortcut-hint">快捷键：← → 翻章 · ↑ ↓ / 空格 翻屏 · B 加书签 · ` 摸鱼模式（焦点需在本页或小窗）</div>
      </div>
    </el-drawer>

    <!-- 听书播放条：底部悬浮；锁屏 / 后台继续播放 -->
    <Transition name="player">
      <div v-if="listenActive" class="listen-bar" @click.stop>
        <div class="listen-info">
          <IconHeadphones :size="18" :stroke-width="1.75" class="listen-icon" />
          <div class="listen-text">
            <div class="listen-title">{{ chapterTitle }}</div>
            <div class="listen-status" :class="{ error: !!listenError }">{{ listenStatus }}</div>
            <div v-if="listenMode === 'browser'" class="listen-hint">想要更自然的声音？可在「AI 设置 → MiniMax」开启听书</div>
          </div>
        </div>
        <div class="listen-controls">
          <button class="listen-btn" title="上一段" @click="listen.prev()"><IconPlayerSkipBack :size="20" :stroke-width="1.75" /></button>
          <button class="listen-btn main" :title="listenPlaying ? '暂停' : '播放'" @click="listen.toggle()">
            <el-icon v-if="listenLoading" class="is-loading"><IconLoader2 /></el-icon>
            <IconPlayerPauseFilled v-else-if="listenPlaying" :size="20" />
            <IconPlayerPlayFilled v-else :size="20" />
          </button>
          <button class="listen-btn" title="下一段" @click="listen.next()"><IconPlayerSkipForward :size="20" :stroke-width="1.75" /></button>
        </div>
        <div class="listen-extra">
          <el-dropdown trigger="click" placement="top" @command="(r: number) => listen.setRate(r)">
            <button class="listen-chip" title="语速">{{ listenRate }}x</button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="r in LISTEN_RATES" :key="r" :command="r">{{ r }}x</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-dropdown trigger="click" placement="top" @command="(m: SleepMode) => listen.setSleep(m)">
            <button class="listen-chip" :class="{ on: !!listenSleepMode }" title="定时停止"><IconClock :size="15" :stroke-width="1.75" />{{ sleepLabel }}</button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :command="0">不定时</el-dropdown-item>
                <el-dropdown-item :command="15">15 分钟后停止</el-dropdown-item>
                <el-dropdown-item :command="30">30 分钟后停止</el-dropdown-item>
                <el-dropdown-item :command="60">60 分钟后停止</el-dropdown-item>
                <el-dropdown-item command="chapter">本章结束后停止</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <button class="listen-btn" title="关闭听书" @click="listen.stop()"><IconX :size="18" :stroke-width="1.75" /></button>
        </div>
      </div>
    </Transition>

    <!-- 查看模式提示条：从学习导图打开时显示，浏览不改变阅读进度 -->
    <div v-if="viewOnly" class="view-only-bar" :class="{ raised: !toolbarVisible }" role="status" @click.stop>
      <span class="view-only-text">从学习笔记打开：浏览不会改变阅读进度</span>
      <span class="view-only-actions">
        <button class="view-only-btn primary" @click="leaveViewOnly('continue-here')">从这里继续读</button>
        <button class="view-only-btn" @click="leaveViewOnly('back-to-saved')">回到上次进度</button>
      </span>
    </div>

    <!-- 前情提要卡片：隔几天再打开时自动出现，工具栏随时调出；点按钮才调用 AI -->
    <Transition name="recap">
      <div v-if="recapVisible" class="recap-card" :class="{ 'below-bar': viewOnly }" @click.stop>
        <div class="recap-head">
          <IconHistory :size="18" :stroke-width="1.75" class="recap-icon" />
          <div class="recap-heading">
            <div class="recap-title">{{ recapAwayDays !== null ? `上次阅读是 ${awayLabel(recapAwayDays)}` : '前情提要' }}</div>
            <div class="recap-sub">读到：{{ chapterTitle }}</div>
          </div>
          <button class="toc-icon-btn" title="关闭" @click="recapVisible = false"><IconX :size="18" :stroke-width="1.75" /></button>
        </div>
        <p v-if="recapText" class="recap-text">{{ recapText }}</p>
        <p v-else-if="recapError" class="recap-text recap-error">{{ recapError }}</p>
        <div v-if="!recapText" class="recap-actions">
          <button class="end-btn primary" :disabled="recapLoading" @click="loadRecap">
            <el-icon v-if="recapLoading" class="is-loading"><IconLoader2 /></el-icon>
            <IconSparkles v-else :size="16" :stroke-width="1.75" />
            {{ recapLoading ? 'AI 正在回顾…' : 'AI 回顾前情' }}
          </button>
          <span class="recap-hint">概括最近 3 章到当前位置，不剧透</span>
        </div>
        <div v-else-if="recapRange" class="recap-hint">回顾范围：{{ recapRange }}</div>
      </div>
    </Transition>

    <!-- 问书：右侧对话面板，只根据已读内容回答 -->
    <Transition name="ask">
      <div v-if="askVisible" class="toc-layer" @click.self="askVisible = false">
        <aside class="toc-panel ask-panel">
          <div class="ask-head">
            <div>
              <div class="ask-title"><IconSparkles :size="18" :stroke-width="1.75" />问书</div>
              <div class="ask-sub">只根据你已读的内容回答，不会剧透</div>
            </div>
            <button class="toc-icon-btn" title="关闭（Esc）" @click="askVisible = false"><IconX :size="18" :stroke-width="1.75" /></button>
          </div>
          <div class="ask-body" ref="askBodyRef">
            <div v-if="askMessages.length === 0" class="ask-empty">
              <p>可以问人物、事件、伏笔……</p>
              <div class="ask-chips">
                <button v-for="q in ASK_SUGGESTIONS" :key="q" @click="q === '前情提要' ? askRecap() : sendAsk(q)">{{ q }}</button>
              </div>
            </div>
            <div v-for="(m, i) in askMessages" :key="i" class="ask-msg" :class="[m.role, { error: m.error }]">
              <div class="ask-bubble">
                <template v-if="m.pending"><el-icon class="is-loading"><IconLoader2 /></el-icon> 正在翻书…</template>
                <template v-else>{{ m.text }}</template>
              </div>
              <div v-if="m.sources?.length" class="ask-sources">参考：{{ m.sources.map(s => s.title).join('、') }}</div>
            </div>
          </div>
          <form class="ask-input" @submit.prevent="sendAsk()">
            <textarea
              v-model="askDraft"
              rows="2"
              maxlength="500"
              placeholder="问点什么，比如「这个人是谁？」"
              @keydown.enter="onAskEnter"
            />
            <button type="submit" class="ask-send" title="发送（Enter）" :disabled="!askDraft.trim() || askBusy"><IconSend :size="18" :stroke-width="1.75" /></button>
          </form>
        </aside>
      </div>
    </Transition>

    <!-- 目录抽屉：从左侧滑出，浅色遮罩；点遮罩 / Esc / 选章关闭 -->
    <Transition name="toc">
      <div v-if="tocVisible" class="toc-layer" @click.self="tocVisible = false">
        <aside class="toc-panel">
          <div class="toc-head">
            <div class="toc-seg">
              <button :class="{ active: tocTab === 'toc' }" @click="switchTocTab('toc')">目录</button>
              <button :class="{ active: tocTab === 'bookmark' }" @click="switchTocTab('bookmark')">书签</button>
              <button v-if="highlightable" :class="{ active: tocTab === 'note' }" @click="switchTocTab('note')">笔记</button>
            </div>
            <button class="toc-icon-btn" title="关闭（Esc）" @click="tocVisible = false"><IconX :size="18" :stroke-width="1.75" /></button>
          </div>
          <div class="toc-sub">
            <span class="toc-status">{{ tocTab === 'toc' ? tocStatus : tocTab === 'note' ? `${reader.highlights.value.length} 条笔记` : `${reader.bookmarks.value.length} 个书签` }}</span>
            <template v-if="tocTab === 'toc'">
              <button v-if="tocTree.hasNesting" class="toc-action" @click="toggleChaptersOnly">
                <component :is="tocChaptersOnly ? IconListDetails : IconList" :size="15" :stroke-width="1.75" />{{ tocChaptersOnly ? '按卷' : '只看章节' }}
              </button>
              <button class="toc-action" @click="tocReversed = !tocReversed">
                <IconArrowsSort :size="15" :stroke-width="1.75" />{{ tocReversed ? '正序' : '倒序' }}
              </button>
            </template>
            <button v-else-if="tocTab === 'bookmark'" class="toc-action" @click="handleAddBookmark">
              <IconBookmarkPlus :size="15" :stroke-width="1.75" />添加当前位置
            </button>
          </div>
          <div class="toc-body" ref="tocBodyRef">
            <ul v-if="tocTab === 'toc'" class="toc-list">
              <li v-for="row in tocRows" :key="row.index">
                <a
                  class="toc-link"
                  :class="{ current: row.index === reader.currentChapterIndex.value, read: row.index >= 0 && row.index < reader.currentChapterIndex.value, nested: tocTree.hasNesting && !tocChaptersOnly, group: row.index < 0 }"
                  :style="tocTree.hasNesting && !tocChaptersOnly ? { paddingLeft: `${4 + row.depth * 18}px` } : undefined"
                  :title="row.title ?? tocTitle(row.index)"
                  @click="row.index < 0 ? toggleTocNode(row.index) : jumpToChapter(row.index)"
                >
                  <!-- 多层目录：有下级的显示箭头，点箭头展开 / 收起，点标题跳转 -->
                  <button
                    v-if="tocTree.hasNesting && !tocChaptersOnly"
                    class="toc-caret"
                    :class="{ open: row.expanded, leaf: !row.hasChildren }"
                    :tabindex="row.hasChildren ? 0 : -1"
                    :aria-label="row.hasChildren ? (row.expanded ? '收起' : '展开') : undefined"
                    :aria-hidden="!row.hasChildren"
                    @click.stop="row.hasChildren && toggleTocNode(row.index)"
                  ><IconChevronRight :size="14" :stroke-width="2" /></button>
                  <span class="toc-title">{{ row.title ?? tocTitle(row.index) }}</span>
                </a>
              </li>
            </ul>
            <template v-else-if="tocTab === 'note'">
              <div v-if="highlightGroups.length === 0" class="toc-empty">还没有划线。选中正文文字即可划线或写批注</div>
              <section v-for="g in highlightGroups" :key="g.chapterIndex" class="note-group">
                <div class="note-group-title">{{ g.chapterTitle }}</div>
                <a v-for="h in g.items" :key="h.id" class="note-item" @click="jumpToHighlight(h)">
                  <span class="note-text">{{ h.text }}</span>
                  <span v-if="h.note" class="note-note">{{ h.note }}</span>
                </a>
              </section>
            </template>
            <template v-else>
              <div v-if="reader.bookmarks.value.length === 0" class="toc-empty">还没有书签<br>阅读时按 B 或点上方「添加当前位置」</div>
              <ul v-else class="toc-list">
                <li v-for="bm in reader.bookmarks.value" :key="bm.id">
                  <a class="toc-link bookmark" @click="jumpToBookmark(bm.chapter_index, bm.scroll_top)">
                    <span class="toc-title">
                      {{ reader.chapters.value[bm.chapter_index]?.title || `第 ${bm.chapter_index + 1} ${unitLabel}` }}
                      <small class="toc-extra">{{ formatServerTime(bm.created_at) }}<template v-if="bm.note"> · {{ bm.note }}</template></small>
                    </span>
                    <button class="toc-del" title="删除书签" @click.stop="reader.deleteBookmark(bm.id)"><IconTrash :size="16" :stroke-width="1.75" /></button>
                  </a>
                </li>
              </ul>
            </template>
          </div>
          <!-- TXT 目录不准：请 AI 重新整理（管理员审核后生效） -->
          <div v-if="tocTab === 'toc' && organize?.available" class="toc-organize">
            <template v-if="organizeJob && (organizeJob.status === 'pending' || organizeJob.status === 'running')">
              <span class="toc-organize-status">
                <el-icon class="is-loading"><IconLoader2 /></el-icon>
                正在整理…<template v-if="organizeJob.batches_total > 0">（第 {{ Math.min(organizeJob.batches_done + 1, organizeJob.batches_total) }} / {{ organizeJob.batches_total }} 批）</template>
              </span>
            </template>
            <span v-else-if="organizeJob?.status === 'review'" class="toc-organize-status">已提交，等待管理员审核</span>
            <template v-else>
              <span v-if="organizeJob?.status === 'failed'" class="toc-organize-status error">整理失败：{{ organizeJob.error || '未知原因' }}</span>
              <span v-else-if="organize.lastRejectedAt" class="toc-organize-status">上次的整理结果未被采用</span>
              <button class="toc-action" :disabled="organizeRequesting" @click="handleRequestOrganize">
                <IconSparkles :size="15" :stroke-width="1.75" />{{ organizeJob?.status === 'failed' ? '重试' : '目录不对？让 AI 整理' }}
              </button>
            </template>
          </div>
        </aside>
      </div>
    </Transition>

    </template><!-- end 章节模式 -->
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, onUnmounted, nextTick } from 'vue'
import { formatServerTime } from '@/utils/time'
import { resolveBack } from '@/utils/page-back'
import { buildTocTree, visibleTocRows, flatTocRows, tocAncestors } from '@/utils/toc-tree'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useReader, errorMessage } from '@/composables/useReader'
import { serverUnreachable } from '@/utils/network-status'
import { useReaderStore } from '@/stores/reader'
import { readerApi } from '@/api/reader'
import type { PDFDocumentProxy } from '@/utils/pdf'
import PdfPage from '@/components/PdfPage.vue'
import HighlightMenu from '@/components/HighlightMenu.vue'
import MindExpandPanel from '@/components/MindExpandPanel.vue'
import { pollUntil } from '@/utils/poll'
import { rangeToAnchor, applyHighlights, pickChapterHighlights, chapterContentOf, checkNewHighlight, flashText, unwrapMarks, HL_CONTENT_SELECTOR, type TextAnchor } from '@/utils/highlight-anchor'
import type { Highlight, ReaderTheme, ReadingAnchor, OrganizeStatus } from '@/types'
import { groupHighlightsByChapter } from '@/utils/highlight-list'
import { readerKeyAction, pageScrollDistance, alignedPageDistance, contentTapAction } from '@/utils/reader-keys'
import { readerPalette, stealthPalette, viewOf, type StealthPalette, hideLeadingTitle, countChapterChars, isDarkReaderTheme, isEinkTheme, nightToggleTheme, isImagePage } from '@/utils/reader-style'
import { libraryApi } from '@/api/library'
import { settingsApi } from '@/api/settings'
import { historyApi } from '@/api/history'
import { useShelfToggle } from '@/composables/useShelfToggle'
import { shouldOfferRecap, daysSince, awayLabel, askHistory, type AskMessage } from '@/utils/reader-ai'
import { openingProgressMode, exitViewOnly, type ViewOnlyExit } from '@/utils/reader-view-mode'
import { useListen, LISTEN_RATES, type SleepMode } from '@/composables/useListen'
import { useStealthMode } from '@/composables/useStealthMode'
import { usePreferredDark } from '@vueuse/core'
import { IconAlertTriangle, IconArrowsSort, IconBook2, IconBookmark, IconBookmarkPlus, IconBooks, IconChevronLeft, IconChevronRight, IconClock, IconEyeOff, IconHeadphones, IconHighlight, IconHistory, IconList, IconListDetails, IconLoader2, IconMoon, IconPlayerPauseFilled, IconPlayerPlayFilled, IconPlayerSkipBack, IconPlayerSkipForward, IconRefresh, IconSend, IconSettings, IconSitemap, IconSparkles, IconSun, IconTrash, IconX } from '@tabler/icons-vue'

const route = useRoute()
const router = useRouter()
const readerStore = useReaderStore()
const bookId = route.params.bookId as string
// 书架：工具栏按钮加入 / 移出当前书
const { onShelf, toggle: toggleShelf, refresh: refreshShelf } = useShelfToggle(() => bookId)
const shelfLabel = computed(() => onShelf.value ? '已在书架（点击移出）' : '加入书架')

// 返回：有站内历史则回退；从桌面图标、链接或新标签页直接打开时回到这本书的书页
function goBack() {
  const action = resolveBack(true, !!window.history.state?.back, `/book/${bookId}`)
  if (action?.type === 'push') router.push(action.path)
  else if (action) router.back()
}

const reader = useReader(bookId)
const loading = computed(() => reader.loading.value)

// 离线：连不上服务器，或本次是用本机目录打开的
const offline = computed(() => serverUnreachable.value || reader.isOfflineMode.value)
/** 需要服务器的功能（听书、问书、前情提要、加书签、目录整理）：离线时提示并返回 true */
function blockedOffline(): boolean {
  if (!offline.value) return false
  ElMessage.warning('需要联网')
  return true
}
const offlineNoticeText = computed(() => {
  switch (reader.offlineNotice.value?.kind) {
    case 'replaced': return '这本书已整理成新版本（新版需要重新下载）'
    case 'gone': return '这本书已不在书库，本机缓存已删除'
    case 'outdated': return '书已更新，可在书籍详情重新下载'
    case 'chapter-missing': return '可以打开目录，选已缓存的章节阅读'
    default: return ''
  }
})
// 读取目录超过 3 秒：补一句说明，告诉读者是文件大、不是卡住了
const openingSlow = ref(false)
let openingSlowTimer: ReturnType<typeof setTimeout> | undefined
watch(() => reader.chaptersLoading.value, on => {
  clearTimeout(openingSlowTimer)
  openingSlow.value = false
  if (on) openingSlowTimer = setTimeout(() => { openingSlow.value = true }, 3000)
}, { immediate: true })
onUnmounted(() => { clearTimeout(openingSlowTimer); reader.dispose() })
const contentRef = ref<HTMLElement | null>(null)
const toolbarVisible = ref(true)
// 墨水屏：纯黑白、关闭动画，点屏幕两侧瞬间翻页。设置 / 目录抽屉 teleport 到 body，所以也给 <html> 加 class
const eink = computed(() => isEinkTheme(readerStore.settings.theme))
watch(eink, (on) => { document.documentElement.classList.toggle('eink', on) }, { immediate: true })
onBeforeUnmount(() => document.documentElement.classList.remove('eink'))
const settingsPanelVisible = ref(false)

// ── 目录面板 ─────────────────────────────────────────────────
const tocVisible = ref(false)
const tocTab = ref<'toc' | 'bookmark' | 'note'>('toc')
const tocReversed = ref(false)
const tocBodyRef = ref<HTMLElement | null>(null)

// ── PDF native rendering ─────────────────────────────────────
// isPdf: true 表示使用浏览器原生 iframe 打开（插件未启用时的默认行为）
const isPdf = computed(() => reader.bookFormat.value === 'pdf' && !reader.pdfUsePlugin.value)
const pdfBlobUrl = ref('')
const pdfLoading = ref(false)

async function loadPdfBlob() {
  pdfLoading.value = true
  try {
    const resp = await readerApi.getRaw(bookId)
    const blob = new Blob([resp.data as ArrayBuffer], { type: 'application/pdf' })
    pdfBlobUrl.value = URL.createObjectURL(blob)
  } finally {
    pdfLoading.value = false
  }
}

// ── PDF 逐页渲染（插件模式）────────────────────────────────
// 每页作为一章，沿用章节翻页 / 瀑布流 / 进度 / 书签；正文用 pdf.js 按原版画出，保留图片与版式
const isPdfRender = computed(() => reader.bookFormat.value === 'pdf' && reader.pdfUsePlugin.value)
const unitLabel = computed(() => isPdfRender.value ? '页' : '章')

// 标题区：章节标题 + 元信息（书名 · 作者 · 本章字数）
const bookTitle = ref('')
const bookAuthor = ref('')
const bookFinished = ref(false)
const bookCover = ref('')
const chapterTitle = computed(() => {
  const ch = reader.currentChapter.value
  return ch ? (ch.title || `第 ${ch.index + 1} ${unitLabel.value}`) : ''
})
function chapterMeta(html: string): string {
  return [bookTitle.value, bookAuthor.value, `本章 ${countChapterChars(html)} 字`].filter(Boolean).join(' · ')
}
async function loadBookInfo() {
  try {
    const b = (await libraryApi.get(bookId)).data.data
    bookTitle.value = b?.display_title || b?.title || ''
    bookAuthor.value = b?.author || ''
    bookCover.value = b?.cover_url ? new URL(b.cover_url, location.origin).href : ''
    bookFinished.value = !!b?.is_finished
    if (bookTitle.value) reader.setBookMeta({ title: bookTitle.value, author: bookAuthor.value || undefined })
  } catch {
    // 标题区仅作展示，失败不影响阅读；离线时用本机记录的书名
    const meta = await reader.localBookMeta()
    if (meta && !bookTitle.value) {
      bookTitle.value = meta.title
      bookAuthor.value = meta.author || ''
    }
  }
}
const pdfDoc = shallowRef<PDFDocumentProxy | null>(null)
const pdfDocFailed = ref(false)

async function loadPdfDocument() {
  try {
    // pdf.js 体积较大，只在打开 PDF 时按需加载，不影响其他格式的阅读页
    // 分段读取：只下载正在看的页需要的部分，几百 MB 的 PDF 也不必等整本下载完
    const { openPdfDocumentRanged } = await import('@/utils/pdf')
    pdfDoc.value = await openPdfDocumentRanged(async (start, end) => {
      const resp = await readerApi.getRawRange(bookId, start, end)
      return { status: resp.status, data: resp.data, contentRange: resp.headers['content-range'] as string | undefined }
    })
  } catch (err) {
    console.error('[pdf] load document failed', err)
    pdfDocFailed.value = true
  }
}

// ── Computed styles ──────────────────────────────────────────
// 阅读配色以 CSS 变量提供（--reader-page-bg / --reader-paper-bg / --reader-text …），便于切换阅读主题
// 站点 --accent 的实际色值，用来算阅读器 accent 底上的文字色；站点主题切换时（data-theme 变化）更新
const siteAccent = ref('')
const readSiteAccent = () => { siteAccent.value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }
readSiteAccent()
let themeObserver: MutationObserver | null = null
onMounted(() => {
  readSiteAccent()
  themeObserver = new MutationObserver(readSiteAccent)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
})
onBeforeUnmount(() => themeObserver?.disconnect())

// 页面宽度上限：再宽右侧工具栏就放不下了
const MAX_PAGE_WIDTH = 90

const readerStyle = computed(() => ({
  // 纸张宽度：「页面宽度」占屏幕宽度的百分比（最大 90%），并给右侧工具栏留出位置；顶栏与工具栏定位共用
  '--paper-w': `min(${Math.min(readerStore.settings.pageWidth, MAX_PAGE_WIDTH)}%, calc(100% - 152px))`,
  ...(stealth.active.value
    ? stealthPalette(readerStore.settings.stealthPalette ?? 'auto', systemDark.value)
    : readerPalette(readerStore.settings.theme, readerStore.settings.backgroundColor, readerStore.settings.fontColor, siteAccent.value, readerStore.themes[readerStore.settings.theme]?.pageBg)),
  // 划线底色：日间浅黄，夜间半透明暖色；摸鱼模式不显示底色，免得一眼看出在看书
  '--reader-hl-bg': stealth.active.value ? 'transparent' : (isDarkReaderTheme(readerStore.settings.theme) ? 'rgba(255, 190, 90, 0.26)' : '#fff1a8'),
  color: 'var(--reader-text)',
}))

const paperStyle = computed(() => ({
  width: 'var(--paper-w)',
  '--reader-font': readerStore.settings.fontFamily,
}))

const contentStyle = computed(() => ({
  fontFamily: readerStore.settings.fontFamily,
  fontSize: `${stealth.active.value ? (readerStore.settings.stealthFontSize ?? 14) : readerStore.settings.fontSize}px`,
  lineHeight: readerStore.settings.lineHeight,
  letterSpacing: `${readerStore.settings.letterSpacing}px`,
}))

// ── Waterfall state ──────────────────────────────────────────
interface WaterfallChapter { index: number; title: string; content: string }
const waterfallChapters = ref<WaterfallChapter[]>([])
// 当前内容里有纯图片页（漫画）时，阅读设置里才显示「漫画图片」适合高度 / 宽度
const hasImagePages = computed(() => readerStore.settings.pageMode === 'waterfall'
  ? waterfallChapters.value.some(ch => isImagePage(ch.content))
  : isImagePage(reader.currentContent.value))
const waterfallLoading = ref(false)
// 后续章节读取失败的原因：显示在末尾并给「重试」，期间暂停自动续载，避免滚动时反复请求（跳章 / 跳书签会重置）
const waterfallError = ref('')
const hasMoreChapters = computed(() => {
  if (!waterfallChapters.value.length) return false
  return waterfallChapters.value[waterfallChapters.value.length - 1].index < reader.chapters.value.length - 1
})

// 瀑布流最多保留的章节数：超出后移除当前阅读位置之前的章节，避免 DOM 无限增长
const WATERFALL_MAX_CHAPTERS = 8

async function trimWaterfallTop() {
  const container = contentRef.value
  if (!container) return
  const excess = waterfallChapters.value.length - WATERFALL_MAX_CHAPTERS
  if (excess <= 0) return
  // 章节按顺序排列，只移除位于当前阅读章节之前的部分
  const removable = waterfallChapters.value
    .slice(0, excess)
    .filter(ch => ch.index < reader.currentChapterIndex.value).length
  if (removable === 0) return

  // 以保留下来的第一章为锚点，比较移除前后它在视口中的位置并修正滚动，
  // 无论浏览器是否已做滚动锚定（overflow-anchor）都不会重复补偿
  const anchorIndex = waterfallChapters.value[removable].index
  const anchorEl = container.querySelector<HTMLElement>(`[data-chapter-index="${anchorIndex}"]`)
  const before = anchorEl?.getBoundingClientRect().top ?? 0
  waterfallChapters.value.splice(0, removable)
  await nextTick()
  const after = anchorEl?.getBoundingClientRect().top ?? 0
  container.scrollTop += after - before
}

// 瀑布流「代数」：每次重置（初始化 / 跳章 / 跳书签）递增，进行中的旧请求返回后据此丢弃，
// 避免后台预加载的旧章节被插进刚清空的列表、导致跳到错误章节
let waterfallGeneration = 0

function resetWaterfall() {
  waterfallGeneration++
  waterfallChapters.value = []
  waterfallError.value = ''
  waterfallLoading.value = false  // 释放旧请求持有的加载锁，让新的加载立即开始
}

async function loadWaterfallChapter(index: number) {
  if (waterfallLoading.value) return
  if (index >= reader.chapters.value.length) return
  const generation = waterfallGeneration
  waterfallLoading.value = true
  try {
    const content = await reader.fetchChapterContent(index)
    if (generation !== waterfallGeneration) return
    waterfallChapters.value.push({
      index,
      title: reader.chapters.value[index]?.title || `第 ${index + 1} 章`,
      content,
    })
    reader.loadError.value = ''
  } catch (err) {
    if (generation !== waterfallGeneration) return
    // 第一章就读不出：整页显示原因；后续章节失败只提示，已读出的内容保留
    const msg = errorMessage(err, '无法读取章节内容')
    if (waterfallChapters.value.length === 0) reader.loadError.value = msg
    else waterfallError.value = msg
  } finally {
    if (generation === waterfallGeneration) waterfallLoading.value = false
  }
}

async function retryWaterfall() {
  if (!waterfallChapters.value.length) return
  waterfallError.value = ''
  await loadWaterfallChapter(waterfallChapters.value[waterfallChapters.value.length - 1].index + 1)
  await fillWaterfallIfNeeded()
}

// If chapter content is shorter than the viewport, the scroll event never fires
// and the next chapter never auto-loads. Keep appending chapters until the
// container is tall enough to be scrollable (with a 300px trigger margin).
async function fillWaterfallIfNeeded() {
  await nextTick()
  await new Promise<void>(r => viewOf(contentRef.value).requestAnimationFrame(() => r()))
  const container = contentRef.value
  if (!container) return
  while (hasMoreChapters.value && !waterfallLoading.value && !waterfallError.value) {
    if (container.scrollHeight > container.clientHeight + 300) break
    const nextIndex = waterfallChapters.value[waterfallChapters.value.length - 1].index + 1
    await loadWaterfallChapter(nextIndex)
    await nextTick()
    await new Promise<void>(r => viewOf(contentRef.value).requestAnimationFrame(() => r()))
  }
}

async function initWaterfall() {
  resetWaterfall()
  const startIndex = reader.currentChapterIndex.value
  await loadWaterfallChapter(startIndex)
  await nextTick()
  if (contentRef.value) contentRef.value.scrollTop = 0
  viewOf(contentRef.value).requestAnimationFrame(() => {
    if (contentRef.value) contentRef.value.scrollTop = 0
  })
  await fillWaterfallIfNeeded()
}

// ── 顶部导航显隐：下滑隐藏、上滑显示，回到顶部时总是显示；点击正文切换 ──
function toggleToolbar() {
  toolbarVisible.value = !toolbarVisible.value
}

// 点在这些元素上是在操作它们，不翻页
const INTERACTIVE_SELECTOR = 'a, button, input, textarea, select, label, img, video, audio, mark, [role="button"], [data-no-page-turn]'

/** 正文点击：开启「点击翻页」时按点的位置翻页（左侧上翻、右侧下翻、中间呼出菜单），关闭时只切换菜单；所有主题通用 */
function onContentClick(e: MouseEvent) {
  if (!readerStore.settings.tapPaging) { toggleToolbar(); return }
  if (window.getSelection()?.toString()) return  // 正在选字（划线）
  if ((e.target as Element | null)?.closest?.(INTERACTIVE_SELECTOR)) return
  const el = contentRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const action = contentTapAction(e.clientX - rect.left, rect.width, true)
  if (action === 'toggle') toggleToolbar()
  else pageBy(action)
}

let lastScrollTop = 0
let keyPagingUntil = 0  // 方向键翻屏期间不弹出导航，避免盖住衔接的行
function updateToolbarOnScroll(scrollTop: number) {
  const delta = scrollTop - lastScrollTop
  lastScrollTop = scrollTop
  if (Date.now() < keyPagingUntil) return
  if (eink.value) return  // 墨水屏不随滚动自动显隐（每次显隐都会刷新屏幕），由点屏幕中间切换
  if (scrollTop < 64) toolbarVisible.value = true
  else if (delta > 6) toolbarVisible.value = false
  else if (delta < -6) toolbarVisible.value = true
}

// ── Scroll handler ───────────────────────────────────────────
let saveTimer: ReturnType<typeof setTimeout>
let scrollRaf = 0
// 正文所在窗口：摸鱼模式下是画中画小窗，取消动画帧时要用同一个窗口
let scrollRafView: Window = window

// ── 章节模式：章内阅读位置 ──────────────────────────────────
// 以「屏幕顶部所在段落的序号 + 该段落已读过的比例」记录位置，与字号、页面宽度、
// 设备无关，也不受网页字体晚加载导致的重排影响（像素 scrollTop 做不到这点）
const ANCHOR_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, img, figure, table'
const SAVE_DELAY_MS = 1000
const RESTORE_WINDOW_MS = 3000
let restoringPosition = false
let stopRestore: (() => void) | null = null

function getAnchorBlocks(content = contentRef.value?.querySelector<HTMLElement>('.chapter-content')): HTMLElement[] {
  if (!content) return []
  const blocks = Array.from(content.querySelectorAll<HTMLElement>(ANCHOR_SELECTOR))
  return blocks.length > 0 ? blocks : [content]
}

function getCurrentAnchor(content?: HTMLElement): ReadingAnchor {
  const container = contentRef.value
  const blocks = getAnchorBlocks(content)
  if (!container || blocks.length === 0) return { paragraphIndex: 0, paragraphOffset: 0 }
  const viewTop = container.getBoundingClientRect().top
  for (let i = 0; i < blocks.length; i++) {
    const rect = blocks[i].getBoundingClientRect()
    if (rect.bottom > viewTop) {
      const offset = rect.height > 0 ? (viewTop - rect.top) / rect.height : 0
      return { paragraphIndex: i, paragraphOffset: Math.min(1, Math.max(0, offset)) }
    }
  }
  return { paragraphIndex: blocks.length - 1, paragraphOffset: 1 }
}

function scrollToAnchor(anchor: ReadingAnchor, content?: HTMLElement) {
  const container = contentRef.value
  const blocks = getAnchorBlocks(content)
  if (!container || blocks.length === 0) return
  const block = blocks[Math.min(anchor.paragraphIndex, blocks.length - 1)]
  const rect = block.getBoundingClientRect()
  container.scrollTop += rect.top + rect.height * anchor.paragraphOffset - container.getBoundingClientRect().top
}

async function restoreChapterPosition(anchor: ReadingAnchor) {
  stopRestore?.()
  const container = contentRef.value
  if (!container) return
  container.scrollTop = 0
  if (anchor.paragraphIndex <= 0 && anchor.paragraphOffset <= 0) return

  // 恢复期间忽略滚动事件，避免把恢复过程中的中间位置保存下来
  restoringPosition = true
  const observer = new ResizeObserver(() => scrollToAnchor(anchor))
  const userEvents = ['wheel', 'touchstart', 'mousedown', 'keydown'] as const
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    observer.disconnect()
    clearTimeout(timer)
    userEvents.forEach(e => window.removeEventListener(e, stop))
    restoringPosition = false
    if (stopRestore === stop) stopRestore = null
  }
  stopRestore = stop
  // 用户一旦主动操作就停止自动定位
  userEvents.forEach(e => window.addEventListener(e, stop, { passive: true }))

  await nextTick()
  await document.fonts.ready  // 网页字体加载完成后再定位，否则重排会使位置偏移
  if (stopRestore !== stop) return
  scrollToAnchor(anchor)
  // 图片等内容晚加载会改变布局：一段时间内随正文尺寸变化重新定位
  const content = contentRef.value?.querySelector('.chapter-content')
  if (content) observer.observe(content)
  timer = setTimeout(stop, RESTORE_WINDOW_MS)
}

function saveChapterPosition(onHide = false) {
  if (!contentRef.value || reader.loading.value || restoringPosition) return
  const anchor = getCurrentAnchor()
  if (onHide) reader.saveProgressOnHide(contentRef.value.scrollTop, anchor)
  else reader.saveProgress(contentRef.value.scrollTop, anchor)
}

// 切换章节前调用：取消尚未执行的保存与正在进行的位置恢复
function resetChapterPositionTracking() {
  clearTimeout(saveTimer)
  stopRestore?.()
}

function handleVisibilityChange() {
  if (document.visibilityState !== 'hidden') return
  if (isPdf.value || readerStore.settings.pageMode !== 'scroll') return
  clearTimeout(saveTimer)
  saveChapterPosition(true)
}

function handleScroll() {
  if (!contentRef.value) return
  if (!restoringPosition) updateToolbarOnScroll(contentRef.value.scrollTop)

  if (readerStore.settings.pageMode === 'waterfall') {
    // 每帧最多处理一次，避免每个 scroll 事件都遍历章节 DOM
    if (scrollRaf) return
    scrollRafView = viewOf(contentRef.value)
    scrollRaf = scrollRafView.requestAnimationFrame(() => {
      scrollRaf = 0
      if (contentRef.value) handleWaterfallScroll(contentRef.value.scrollTop)
    })
  } else {
    if (restoringPosition || reader.loading.value) return
    // 延迟保存，并绑定滚动时所在的章节：期间若已切换章节则放弃，避免把旧位置记到新章节上
    const chapterAtScroll = reader.currentChapterIndex.value
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (chapterAtScroll === reader.currentChapterIndex.value) saveChapterPosition()
    }, SAVE_DELAY_MS)
  }
}

function handleWaterfallScroll(scrollTop: number) {
  const container = contentRef.value!
  const chapterEls = container.querySelectorAll<HTMLElement>('[data-chapter-index]')
  const viewportMid = scrollTop + container.clientHeight / 2
  let visibleIdx = reader.currentChapterIndex.value
  for (const el of chapterEls) {
    if (el.offsetTop <= viewportMid) {
      visibleIdx = parseInt(el.getAttribute('data-chapter-index') || '0')
    }
  }

  // When entering a new chapter, immediately save (chapterIdx, scrollTop=0).
  // This ensures exit-right-after-chapter-entry always restores to chapter beginning.
  if (visibleIdx !== reader.currentChapterIndex.value) {
    reader.currentChapterIndex.value = visibleIdx
    reader.saveProgress(0)  // fire-and-forget
  }

  // Auto-load next chapter when near bottom
  const nearBottom = scrollTop + container.clientHeight >= container.scrollHeight - 300
  if (nearBottom && hasMoreChapters.value && !waterfallLoading.value && !waterfallError.value) {
    const nextIndex = waterfallChapters.value[waterfallChapters.value.length - 1].index + 1
    loadWaterfallChapter(nextIndex).then(trimWaterfallTop).then(() => fillWaterfallIfNeeded())
  }
}

// ── EPUB internal link interception ─────────────────────────
// Build a map from href basename to chapter index for EPUB link navigation.
// EPUB internal links look like "part0004.html" or "text/part0004.html".
// We normalise to just the filename to handle both forms.
function buildHrefIndexMap(): Map<string, number> {
  const map = new Map<string, number>()
  for (const ch of reader.chapters.value) {
    if (ch.href) {
      map.set(ch.href, ch.index)
      // Also index by basename only (strip directory prefix)
      const base = ch.href.split('/').pop()
      if (base && base !== ch.href) map.set(base, ch.index)
    }
  }
  return map
}

function handleContentClick(e: MouseEvent) {
  if (openExistingHighlightMenu(e)) return
  const target = (e.target as HTMLElement).closest('a')
  if (!target) return
  const href = target.getAttribute('href')
  if (!href) return
  // Allow external links to open normally
  if (/^https?:\/\//i.test(href)) return
  // Strip anchor to get the file path
  const hrefBase = href.split('#')[0]
  if (!hrefBase) return
  e.preventDefault()
  e.stopPropagation()
  const hrefMap = buildHrefIndexMap()
  // Try full path first, then basename
  const base = hrefBase.split('/').pop() || hrefBase
  const idx = hrefMap.get(hrefBase) ?? hrefMap.get(base)
  if (idx !== undefined) {
    jumpToChapter(idx)
  }
}

// ── 划线 / 批注（PDF 仅按页渲染方式、且本页有文字时可用）────────
interface HlMenuState {
  x: number; y: number; mode: 'new' | 'existing'; hasNote: boolean; placement: 'above' | 'below'
  content: HTMLElement; chapterIndex: number; anchor?: TextAnchor; text?: string; id?: string
}
// 持有 DOM 元素，用 shallowRef 避免被深层代理
const hlMenu = shallowRef<HlMenuState | null>(null)
// PDF 只在按页渲染方式下可划线（浏览器原生打开拿不到选中的文字）
const highlightable = computed(() => !!reader.bookFormat.value && !isPdf.value)

// PDF 各页（章节号 = 页码 - 1）是否有可选中的文字：文字层每次渲染完成时更新；无文字页（扫描 / 图片）不能划线
const pdfPageText = ref<Record<number, boolean>>({})
const pdfNoText = computed(() => isPdfRender.value && pdfPageText.value[reader.currentChapterIndex.value] === false)
const noteTip = computed(() => (pdfNoText.value ? 'PDF 格式不支持' : '笔记'))

function onPdfTextReady(pageNumber: number, hasText: boolean) {
  pdfPageText.value = { ...pdfPageText.value, [pageNumber - 1]: hasText }
  // 文字层重建后旧的划线已随之消失，按「未绘制」重画
  refreshHighlights()
}

// 正文所属章节：翻页模式为当前章，瀑布流取所在 section
function chapterIndexOf(content: HTMLElement): number {
  if (readerStore.settings.pageMode === 'scroll') return reader.currentChapterIndex.value
  const attr = content.closest('section[data-chapter-index]')?.getAttribute('data-chapter-index')
  return attr == null ? -1 : Number(attr)
}

// 本章划线在当前正文中的位置（与屏幕上渲染的一致）
function locatedHighlights(content: HTMLElement, chapterIndex: number) {
  return pickChapterHighlights(content.textContent || '', reader.highlights.value.filter(h => h.chapter_index === chapterIndex))
}

// 每个正文容器上次绘制的划线签名：只重绘新渲染的、或划线有变化的章节，
// 避免瀑布流预加载时把所有章节 normalize 一遍、打断用户正在进行的选区
const paintedHighlights = new WeakMap<HTMLElement, string>()

function refreshHighlights() {
  if (!highlightable.value) return
  contentRef.value?.querySelectorAll<HTMLElement>(HL_CONTENT_SELECTOR).forEach(content => {
    const idx = chapterIndexOf(content)
    if (idx < 0) return
    const items = locatedHighlights(content, idx)
    const sig = items.map(i => `${i.id}:${i.anchor.start}-${i.anchor.end}:${i.hasNote ? 1 : 0}`).join('|')
    // 正文被整体替换时 mark 已不在，按「未绘制」处理
    const prev = content.querySelector('mark.hl') ? paintedHighlights.get(content) : ''
    if (prev === sig) return
    applyHighlights(content, items)
    paintedHighlights.set(content, sig)
  })
}

// 正文重新渲染（换章、加载完成、瀑布流增删章节）或划线变化后重绘；flush: 'post' 即在 DOM 更新之后
watch(
  [() => reader.currentContent.value, loading, () => waterfallChapters.value.length, () => reader.highlights.value],
  () => {
    // 菜单所在的正文已被移除（换章等）才关闭；其他章节的加载不影响
    if (hlMenu.value && !hlMenu.value.content.isConnected) hlMenu.value = null
    refreshHighlights()
  },
  { flush: 'post' },
)

// 浮层位置：目标顶部中点（触屏放在选区下方，避开系统的复制菜单），避开顶栏与屏幕边缘
function menuPoint(rect: DOMRect, placement: 'above' | 'below'): { x: number; y: number } {
  return {
    x: Math.min(Math.max(rect.left + rect.width / 2, 100), window.innerWidth - 100),
    y: placement === 'above' ? Math.max(rect.top, 64) : Math.min(rect.bottom, window.innerHeight - 64),
  }
}

// 同一个已稳定的选区只提示一次（pointerup 与 selectionchange 都会走到这里）
let warnedSelection = ''

// 根据当前选区打开 / 更新 / 关闭「划线 · 批注」菜单。
// 锚点与原文在此立即算出并保存，之后重绘划线会使 Range 失效
function syncSelectionMenu() {
  if (!highlightable.value) return
  const closeNewMenu = () => { if (hlMenu.value?.mode === 'new') hlMenu.value = null }
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    warnedSelection = ''
    closeNewMenu()  // 点击划线打开的菜单此时选区本就是折叠的，不关
    return
  }
  const range = sel.getRangeAt(0)
  const content = chapterContentOf(range.commonAncestorContainer, contentRef.value)
  const picked = content && rangeToAnchor(content, range)
  const chapterIndex = content ? chapterIndexOf(content) : -1
  if (!content || !picked || chapterIndex < 0) return closeNewMenu()
  const check = checkNewHighlight(picked.anchor, picked.text, locatedHighlights(content, chapterIndex))
  if (check !== 'ok') {
    closeNewMenu()
    const key = `${chapterIndex}:${picked.anchor.start}-${picked.anchor.end}`
    if (key !== warnedSelection) {
      warnedSelection = key
      ElMessage.warning(check === 'overlap' ? '与已有划线重叠' : '一次最多划 1000 字')
    }
    return
  }
  const placement = window.matchMedia('(pointer: coarse)').matches ? 'below' : 'above'
  hlMenu.value = {
    ...menuPoint(range.getBoundingClientRect(), placement), placement,
    mode: 'new', hasNote: false, content, chapterIndex, ...picked,
  }
}

// 桌面：松开鼠标立即出菜单
function onContentPointerUp() {
  clearTimeout(selectionTimer)
  syncSelectionMenu()
}

// 触屏长按选字（iOS 以 touchcancel 结束、拖动选区手柄不派发指针事件）与拖到正文外松开：
// 等选区稳定后再同步，手柄拖动过程中菜单随之更新
let selectionTimer: ReturnType<typeof setTimeout> | undefined
function onSelectionChange() {
  clearTimeout(selectionTimer)
  selectionTimer = setTimeout(syncSelectionMenu, 280)
}
document.addEventListener('selectionchange', onSelectionChange)
onUnmounted(() => {
  document.removeEventListener('selectionchange', onSelectionChange)
  clearTimeout(selectionTimer)
})

// 点击已有划线：打开「写批注 / 删除划线」菜单；正在选字时不处理
function openExistingHighlightMenu(e: MouseEvent): boolean {
  if (!highlightable.value || window.getSelection()?.isCollapsed === false) return false
  // 划线里的链接（脚注/内链/外链）照常跳转，不弹菜单
  if ((e.target as HTMLElement).closest('a')) return false
  const mark = (e.target as HTMLElement).closest<HTMLElement>('mark.hl')
  const h = mark && reader.highlights.value.find(x => x.id === mark.dataset.hlId)
  if (!mark || !h) return false
  e.preventDefault()
  e.stopPropagation()
  // 跨行的划线取被点中的那一行
  const rects = [...mark.getClientRects()]
  const rect = rects.find(r => e.clientY >= r.top && e.clientY <= r.bottom) || mark.getBoundingClientRect()
  const content = mark.closest<HTMLElement>('.chapter-content')!
  hlMenu.value = { ...menuPoint(rect, 'above'), placement: 'above', mode: 'existing', hasNote: !!h.note, content, chapterIndex: h.chapter_index, id: h.id }
  return true
}

function promptNote(title: string, initial = ''): Promise<string | null> {
  return ElMessageBox.prompt('', title, {
    inputType: 'textarea',
    inputValue: initial,
    confirmButtonText: '保存批注',
    cancelButtonText: '取消',
    inputValidator: (v: string) => (v ?? '').length <= 2000 || '批注最多 2000 字',
  }).then(r => (r as { value: string }).value ?? '', () => null)
}

async function onHlHighlight() {
  const m = hlMenu.value
  hlMenu.value = null
  if (!m?.anchor || !m.text) return
  window.getSelection()?.removeAllRanges()
  try { await reader.addHighlight(m.chapterIndex, m.anchor, m.text) } catch { ElMessage.error('划线保存失败') }
}

// ── AI 展开 ──────────────────────────────────────────────────
// 存 id 而非对象：批注更新后取到最新的划线；划线被删除则面板随之卸载
const mindHighlightId = ref<string | null>(null)
const mindVisible = ref(false)
const mindHighlight = computed(() => reader.highlights.value.find(h => h.id === mindHighlightId.value) ?? null)

// 换书时关闭面板（App 按 route.path 重建页面，这里只是防御：组件被复用时不残留上一本书的划线）
watch(() => route.params.bookId, () => {
  mindVisible.value = false
  mindHighlightId.value = null
})

function openMindPanel(id: string) {
  mindHighlightId.value = id
  mindVisible.value = true
}

// 新选区：先按「划线」同样的流程保存，再打开面板；已有划线：直接打开
async function onHlExpand() {
  const m = hlMenu.value
  hlMenu.value = null
  if (!m) return
  if (m.mode === 'existing') {
    if (m.id) openMindPanel(m.id)
    return
  }
  if (!m.anchor || !m.text) return
  window.getSelection()?.removeAllRanges()
  let created: Highlight
  try { created = await reader.addHighlight(m.chapterIndex, m.anchor, m.text) } catch { ElMessage.error('划线保存失败'); return }
  openMindPanel(created.id)
}

// 跳原文：切到出处所在章，在正文里找知识点首次出现处，滚到视口中央并闪一下
async function onMindJump({ chapterIndex, label }: { chapterIndex: number; label: string }) {
  let ok = false
  try { ok = await jumpToChapter(chapterIndex) } catch { return }
  if (!ok) return
  const content = await waitChapterContent(chapterIndex)
  const marks = content ? flashText(content, label) : []
  if (!content || marks.length === 0) {
    ElMessage.warning(`原文中没有找到「${label.trim()}」`)
    return
  }
  await document.fonts.ready
  const range = document.createRange()
  range.setStartBefore(marks[0])
  range.setEndAfter(marks[marks.length - 1])
  const rect = range.getBoundingClientRect()
  const scroller = contentRef.value
  if (scroller) {
    const box = scroller.getBoundingClientRect()
    scroller.scrollTop += rect.top + rect.height / 2 - (box.top + box.height / 2)
  }
  setTimeout(() => {
    unwrapMarks(content, marks)
    // 拆分 / 合并文本节点后让该章划线按「未绘制」重绘一次，避免签名缓存认为没有变化
    paintedHighlights.delete(content)
    refreshHighlights()
  }, 1500)
}

// 跳章后正文可能异步渲染：等该章的正文容器出现
// 跳转后等正文 / 划线出现的轮询：PDF 页要等画面与文字层渲染完（较慢），给更长的等待；
// PDF 文件还在下载时不计时（大文件、慢网络下不能因超时误报「找不到」）
const contentWait = () => ({
  tries: isPdfRender.value ? 60 : 15,
  interval: 100,
  hold: () => isPdfRender.value && !pdfDoc.value && !pdfDocFailed.value,
})

async function waitChapterContent(chapterIndex: number): Promise<HTMLElement | null> {
  return pollUntil(async () => {
    await nextTick()
    if (loading.value) return null
    const content = readerStore.settings.pageMode === 'scroll'
      ? (reader.currentChapterIndex.value === chapterIndex ? contentRef.value?.querySelector<HTMLElement>(HL_CONTENT_SELECTOR) : null)
      : contentRef.value?.querySelector<HTMLElement>(`[data-chapter-index="${chapterIndex}"] :is(${HL_CONTENT_SELECTOR})`)
    // PDF 文字层元素先于文字出现（重新挂载、重渲染时为空）：渲染完成（data-ready）前不算就绪
    if (!content || (content.classList.contains('pdf-text-layer') && !content.dataset.ready)) return null
    refreshHighlights()  // 先画好划线，闪烁包裹在划线之后插入
    return content
  }, contentWait())
}

async function onHlNote() {
  const m = hlMenu.value
  hlMenu.value = null
  if (!m) return
  if (m.mode === 'new') {
    if (!m.anchor || !m.text) return
    const note = await promptNote('写批注')
    if (note === null) return
    window.getSelection()?.removeAllRanges()
    try { await reader.addHighlight(m.chapterIndex, m.anchor, m.text, note.trim() ? note : undefined) } catch { ElMessage.error('划线保存失败') }
    return
  }
  const h = reader.highlights.value.find(x => x.id === m.id)
  if (!h) return
  const note = await promptNote(h.note ? '编辑批注' : '写批注', h.note || '')
  if (note === null) return
  try { await reader.setHighlightNote(h.id, note.trim() ? note : null) } catch { ElMessage.error('批注保存失败') }
}

async function onHlDelete() {
  const m = hlMenu.value
  hlMenu.value = null
  const h = m && reader.highlights.value.find(x => x.id === m.id)
  if (!h) return
  // 有批注或有导图节点才确认；查询失败按「有」处理
  let needConfirm = !!h.note
  if (!needConfirm) {
    try { needConfirm = ((await readerApi.getMindNodes(bookId, h.id)).data.data ?? []).length > 0 } catch { needConfirm = true }
  }
  if (needConfirm) {
    try {
      await ElMessageBox.confirm('删除后批注和导图节点也会一起删除，确定删除这条划线吗？', '删除划线', { confirmButtonText: '删除划线', cancelButtonText: '取消', type: 'warning' })
    } catch { return }
  }
  try { await reader.removeHighlight(h.id) } catch { ElMessage.error('删除划线失败') }
}

// ── Chapter navigation (scroll mode) ────────────────────────
async function goToPrevChapter() {
  resetChapterPositionTracking()
  await reader.prevChapter()
  await nextTick()
  if (contentRef.value) contentRef.value.scrollTop = 0
}

async function goToNextChapter() {
  resetChapterPositionTracking()
  await reader.nextChapter()
  await nextTick()
  if (contentRef.value) contentRef.value.scrollTop = 0
}

/** 返回 false 表示被更新的切章请求取代 */
async function jumpToChapter(index: number): Promise<boolean> {
  tocVisible.value = false
  resetChapterPositionTracking()
  if (readerStore.settings.pageMode === 'waterfall') {
    // In waterfall, reset to the selected chapter
    reader.currentChapterIndex.value = index
    resetWaterfall()
    await loadWaterfallChapter(index)
    await nextTick()
    if (contentRef.value) contentRef.value.scrollTop = 0
    await fillWaterfallIfNeeded()
  } else {
    // 被更新的切章请求取代时，不保存进度也不调整滚动
    if (!await reader.loadChapter(index)) return false
    await reader.saveProgress(0)
    await nextTick()
    if (contentRef.value) contentRef.value.scrollTop = 0
  }
  return true
}

// 笔记页签：按章分组
const highlightGroups = computed(() => groupHighlightsByChapter(reader.highlights.value, reader.chapters.value))

// 点笔记 → 跳到所在章 → 等正文渲染并绘制完成后滚到划线处并闪一下；
// 重试到超时仍找不到才认为原文已变化（跳章后正文可能异步渲染）
async function jumpToHighlight(h: Highlight) {
  const stale = () => ElMessage.warning('原文已变化，无法定位这条划线')
  if (h.chapter_index < 0 || h.chapter_index >= reader.chapters.value.length) { stale(); return }
  let ok = false
  try { ok = await jumpToChapter(h.chapter_index) } catch { stale(); return }
  if (!ok) return
  if (!await scrollToHighlightMark(h)) stale()
}

async function scrollToHighlightMark(h: Highlight): Promise<boolean> {
  const sel = `mark.hl[data-hl-id="${h.id}"]`
  const marks = await pollUntil(async () => {
    await nextTick()
    if (!loading.value) refreshHighlights()
    const found = contentRef.value?.querySelectorAll<HTMLElement>(sel)
    return found && found.length ? found : null
  }, contentWait())
  if (!marks) return false
  await document.fonts.ready
  marks[0].scrollIntoView({ block: 'center' })
  marks.forEach(m => m.classList.add('hl-flash'))
  setTimeout(() => marks.forEach(m => m.classList.remove('hl-flash')), 1600)
  return true
}

// 瀑布流模式下容器里同时有多个章节，书签保存相对当前章节顶部的偏移
function getWaterfallChapterTop(index: number): number {
  const el = contentRef.value?.querySelector<HTMLElement>(`[data-chapter-index="${index}"]`)
  return el ? el.offsetTop : 0
}

async function handleAddBookmark() {
  if (blockedOffline()) return
  const scrollTop = contentRef.value?.scrollTop || 0
  const offset = readerStore.settings.pageMode === 'waterfall'
    ? getWaterfallChapterTop(reader.currentChapterIndex.value)
    : 0
  await reader.addBookmark(Math.max(0, scrollTop - offset))
}

async function jumpToBookmark(chapterIndex: number, scrollTop: number) {
  tocVisible.value = false
  if (readerStore.settings.pageMode === 'waterfall') {
    reader.currentChapterIndex.value = chapterIndex
    resetWaterfall()
    await loadWaterfallChapter(chapterIndex)
    await nextTick()
    await document.fonts.ready
    if (contentRef.value) {
      contentRef.value.scrollTop = getWaterfallChapterTop(chapterIndex) + scrollTop
    }
    await fillWaterfallIfNeeded()
    return
  }
  // 不同章节才重新加载；同章节只需滚动，跳过会导致 scrollTop 归零的 loading 切换
  if (chapterIndex !== reader.currentChapterIndex.value) {
    if (!await reader.loadChapter(chapterIndex)) return
  }
  await nextTick()
  // 等待网络字体渲染完成，否则字体换行导致布局偏移后 scrollTop 失效
  await document.fonts.ready
  const el = contentRef.value
  if (!el) return
  // 读取 scrollHeight 强制同步 layout，再赋值
  void el.scrollHeight
  el.scrollTop = scrollTop
  // 再补一帧兜底（字体 fallback 可能还有一次 reflow）
  viewOf(el).requestAnimationFrame(() => {
    el.scrollTop = scrollTop
  })
}

const bookProgress = computed(() => {
  const total = reader.chapters.value.length
  return total ? `${((reader.currentChapterIndex.value + 1) / total) * 100}%` : '0%'
})
// 多层目录（套装 EPUB、TXT 分卷）按树折叠显示；单层目录与原来的平铺列表一致
const tocTree = computed(() => buildTocTree(reader.chapters.value))
const tocExpanded = ref(new Set<number>())
const tocChaptersOnly = ref(false)
const tocRows = computed(() => tocChaptersOnly.value
  ? flatTocRows(tocTree.value, tocReversed.value)
  : visibleTocRows(tocTree.value, tocExpanded.value, tocReversed.value))

// 「只看章节」偏好随书加载（失败当 false）；切换即保存，失败回滚
async function loadTocPrefs() {
  try {
    tocChaptersOnly.value = !!(await readerApi.getPrefs(bookId)).data.data?.tocChaptersOnly
  } catch {
    tocChaptersOnly.value = false
  }
}
async function toggleChaptersOnly() {
  const next = !tocChaptersOnly.value
  tocChaptersOnly.value = next
  try {
    await readerApi.savePrefs(bookId, { tocChaptersOnly: next })
  } catch {
    tocChaptersOnly.value = !next
    ElMessage.error('保存失败')
  }
}

function tocTitle(index: number) {
  const title = reader.chapters.value[index]?.title
  if (title) return title
  // 没有标题的页挂在有标题的条目下（漫画 EPUB：话 → 各页），显示为该条目内的页码
  const node = tocTree.value[tocTree.value.pos.get(index) ?? -1]
  if (node && node.parent !== null && node.parent >= 0) return `第 ${index - node.parent + 1} 页`
  return `第 ${index + 1} ${unitLabel.value}`
}

function toggleTocNode(index: number) {
  const next = new Set(tocExpanded.value)
  if (next.has(index)) next.delete(index)
  else next.add(index)
  tocExpanded.value = next
}

// 打开目录时只展开当前章节所在的那一支（分组行的 index 为负数，TXT「第一部 小丑」这类不是章节的分组）
function expandTocToCurrent() {
  if (!tocTree.value.hasNesting) return
  tocExpanded.value = new Set(tocAncestors(tocTree.value, reader.currentChapterIndex.value))
}
const tocStatus = computed(() =>
  [bookFinished.value ? '已完结' : '', `共${reader.chapters.value.length}${unitLabel.value}`].filter(Boolean).join(' · '))

// ── TXT 目录 AI 整理：目录抽屉底部的入口与任务状态 ──
const ORGANIZE_POLL_MS = 5000
const organize = ref<OrganizeStatus | null>(null)
const organizeJob = computed(() => organize.value?.job ?? null)
const organizeRequesting = ref(false)
let organizePollTimer: ReturnType<typeof setTimeout> | undefined
let organizeUnmounted = false
// 请求序号：发起整理前后各加一，在此之前发出的轮询结果作废，免得旧状态覆盖 POST 返回的任务
let organizeSeq = 0

function isOrganizeRunning() {
  const s = organizeJob.value?.status
  return s === 'pending' || s === 'running'
}

// 进行中每 5 秒查一次，直到离开进行中状态；读取失败不打扰阅读，下一轮再试
function scheduleOrganizePoll() {
  clearTimeout(organizePollTimer)
  if (organizeUnmounted || !isOrganizeRunning()) return
  organizePollTimer = setTimeout(loadOrganize, ORGANIZE_POLL_MS)
}

async function loadOrganize() {
  const seq = ++organizeSeq
  try {
    const data = (await readerApi.getOrganize(bookId)).data.data ?? null
    if (seq !== organizeSeq) return
    organize.value = data
  } catch {
    if (seq !== organizeSeq) return
  }
  scheduleOrganizePoll()
}

async function handleRequestOrganize() {
  if (blockedOffline()) return
  const intro = 'AI 会逐行判断这本书里疑似标题的行，重新整理目录，管理员审核后对所有读者生效。'
    + '整理比较慢：几百章的书几分钟，两三千章的长篇约需 30～60 分钟。整理在后台进行，可以继续阅读或关掉页面。'
  try {
    await ElMessageBox.confirm(intro, 'AI 整理目录',
      { type: 'warning', confirmButtonText: '开始整理', cancelButtonText: '取消' })
  } catch { return }
  organizeRequesting.value = true
  clearTimeout(organizePollTimer)
  organizeSeq++
  try {
    const job = (await readerApi.requestOrganize(bookId)).data.data?.job ?? null
    organizeSeq++
    if (organize.value) organize.value = { ...organize.value, job }
    scheduleOrganizePoll()
  } catch (err) {
    ElMessage.warning(errorMessage(err, '发起整理失败'))
    // 409（已有任务、开关被关闭等）：同步成后端的真实状态
    await loadOrganize()
  } finally {
    organizeRequesting.value = false
  }
}

onBeforeUnmount(() => {
  organizeUnmounted = true
  clearTimeout(organizePollTimer)
})

// 点「目录 / 书签 / 笔记」：同一个 Tab 再点一次关闭，否则打开并切到该 Tab
function openToc(tab: 'toc' | 'bookmark' | 'note') {
  if (tocVisible.value && tocTab.value === tab) {
    tocVisible.value = false
    return
  }
  tocTab.value = tab
  tocVisible.value = true
  if (tab === 'toc') expandTocToCurrent()
  scrollTocToCurrent()
}

function switchTocTab(tab: 'toc' | 'bookmark' | 'note') {
  tocTab.value = tab
  if (tab === 'toc') expandTocToCurrent()
  scrollTocToCurrent()
}

// 打开时把当前章节滚到可视区域中间
function scrollTocToCurrent() {
  nextTick(() => {
    if (tocTab.value === 'toc') {
      tocBodyRef.value?.querySelector<HTMLElement>('.toc-link.current')?.scrollIntoView({ block: 'center', behavior: 'instant' })
    } else if (tocBodyRef.value) {
      tocBodyRef.value.scrollTop = 0
    }
  })
}

// ── AI：前情提要 / 问书（只用当前位置之前的内容）──────────────
const aiReady = ref(false)
const recapVisible = ref(false)
const recapAwayDays = ref<number | null>(null)
const recapLoading = ref(false)
const recapText = ref('')
const recapError = ref('')
const recapRange = ref('')
let recapKey = ''
const askVisible = ref(false)
const askMessages = ref<AskMessage[]>([])
const askDraft = ref('')
const askBusy = ref(false)
const askBodyRef = ref<HTMLElement | null>(null)
const ASK_SUGGESTIONS = ['前情提要', '上一章讲了什么？', '现在出场的主要人物有哪些？']

// 当前阅读位置：章节 + 屏幕顶部所在段落（瀑布流在当前章节的区块里找）
function currentReadingPosition() {
  const chapterIndex = reader.currentChapterIndex.value
  if (readerStore.settings.pageMode === 'scroll') return { chapterIndex, paragraphIndex: getCurrentAnchor().paragraphIndex }
  const container = contentRef.value
  const content = container?.querySelector<HTMLElement>(`[data-chapter-index="${chapterIndex}"] .chapter-content`)
  if (!container || !content) return { chapterIndex, paragraphIndex: 0 }
  const viewTop = container.getBoundingClientRect().top
  const blocks = Array.from(content.querySelectorAll<HTMLElement>(ANCHOR_SELECTOR))
  const i = blocks.findIndex(b => b.getBoundingClientRect().bottom > viewTop)
  return { chapterIndex, paragraphIndex: i < 0 ? Math.max(0, blocks.length - 1) : i }
}

function aiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; code?: string }
  if (e.code === 'ECONNABORTED') return 'AI 响应超时，请稍后再试'
  return e.response?.data?.message || fallback
}

async function fetchRecap(): Promise<{ text: string; range: string }> {
  const pos = currentReadingPosition()
  const resp = await readerApi.recap(bookId, pos.chapterIndex, pos.paragraphIndex)
  const data = resp.data.data!
  const range = data.chapters.length > 1 ? `${data.chapters[0]} — ${data.chapters[data.chapters.length - 1]}` : (data.chapters[0] || '')
  return { text: data.content, range }
}

function toggleRecap() {
  if (recapVisible.value) { recapVisible.value = false; return }
  if (blockedOffline()) return
  // 位置变了就重新回顾
  const pos = currentReadingPosition()
  const key = `${pos.chapterIndex}:${pos.paragraphIndex}`
  if (key !== recapKey) { recapText.value = ''; recapError.value = ''; recapRange.value = '' }
  recapAwayDays.value = null
  recapVisible.value = true
}

async function loadRecap() {
  if (recapLoading.value) return
  recapLoading.value = true
  recapError.value = ''
  try {
    const pos = currentReadingPosition()
    const r = await fetchRecap()
    recapText.value = r.text
    recapRange.value = r.range
    recapKey = `${pos.chapterIndex}:${pos.paragraphIndex}`
  } catch (err) {
    recapError.value = aiErrorMessage(err, '生成前情提要失败')
  } finally {
    recapLoading.value = false
  }
}

function openAsk() {
  if (!askVisible.value && blockedOffline()) return
  askVisible.value = !askVisible.value
}

function scrollAskToBottom() {
  nextTick(() => {
    const el = askBodyRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

// 追加一问一答：先显示「正在翻书」，结果回来后替换
async function runAsk(question: string, call: () => Promise<{ text: string; sources?: AskMessage['sources'] }>) {
  askBusy.value = true
  askMessages.value.push({ role: 'user', text: question }, { role: 'ai', text: '', pending: true })
  const reply = askMessages.value[askMessages.value.length - 1]
  scrollAskToBottom()
  try {
    const r = await call()
    Object.assign(reply, { text: r.text, sources: r.sources, pending: false })
  } catch (err) {
    Object.assign(reply, { text: aiErrorMessage(err, '问书失败，请稍后再试'), pending: false, error: true })
  } finally {
    askBusy.value = false
    scrollAskToBottom()
  }
}

function sendAsk(preset?: string) {
  const question = (preset ?? askDraft.value).trim()
  if (!question || askBusy.value) return
  if (!preset) askDraft.value = ''
  const history = askHistory(askMessages.value)
  const pos = currentReadingPosition()
  return runAsk(question, async () => {
    const resp = await readerApi.ask(bookId, { question, ...pos, history })
    return { text: resp.data.data!.answer, sources: resp.data.data!.sources }
  })
}

function askRecap() {
  if (askBusy.value) return
  return runAsk('前情提要', async () => ({ text: (await fetchRecap()).text }))
}

// Enter 发送，Shift+Enter 换行；输入法选词时的回车不发送
function onAskEnter(e: KeyboardEvent) {
  if (e.shiftKey || e.isComposing) return
  e.preventDefault()
  sendAsk()
}

// ── 听书：开启了 MiniMax 听书用 MiniMax 语音，否则用浏览器自带语音 ────
const ttsReady = ref(false)
const browserSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window
const listenAvailable = computed(() => (ttsReady.value || browserSpeech) && !isPdfRender.value)
/** 窄屏底栏按钮多于 6 个时只显示图标，保证一行放得下 */
const dockCompact = computed(() => 5 + [highlightable.value, listenAvailable.value, aiReady.value].filter(Boolean).length > 6)

// 当前章节的段落元素（与阅读位置同一套段落）；瀑布流取当前章节的区块
function listenChapter() {
  const idx = reader.currentChapterIndex.value
  const content = readerStore.settings.pageMode === 'scroll'
    ? contentRef.value?.querySelector<HTMLElement>('.chapter-content')
    : contentRef.value?.querySelector<HTMLElement>(`[data-chapter-index="${idx}"] .chapter-content`)
  if (!content) return null
  const blocks = Array.from(content.querySelectorAll<HTMLElement>(ANCHOR_SELECTOR))
  return { title: reader.chapters.value[idx]?.title || chapterTitle.value, blocks: blocks.length ? blocks : [content] }
}

// 从屏幕上第一个完整可见的段落开始念（避开顶栏；进度锚点可能是大半已滚出屏幕的段落）
function listenStartBlock(): number {
  const blocks = listenChapter()?.blocks || []
  const container = contentRef.value
  if (!container || blocks.length === 0) return 0
  const nav = container.querySelector<HTMLElement>('.reader-nav')
  const navBottom = toolbarVisible.value && nav ? nav.getBoundingClientRect().bottom : container.getBoundingClientRect().top
  const i = blocks.findIndex(b => !b.hidden && b.getBoundingClientRect().top >= navBottom - 4)
  // 长段落占满整屏时，下一段在屏幕之外：从当前这段开始
  if (i >= 0 && blocks[i].getBoundingClientRect().top < window.innerHeight * 0.6) return i
  return currentReadingPosition().paragraphIndex
}

const listen = useListen({
  bookId,
  chapter: listenChapter,
  startBlock: listenStartBlock,
  nextChapter: async () => {
    const next = reader.currentChapterIndex.value + 1
    if (next >= reader.chapters.value.length) return false
    await jumpToChapter(next)
    // 读取失败：把原因交给朗读面板显示（否则会误报「本章没有可朗读的文字」）
    if (reader.loadError.value) throw new Error(reader.loadError.value)
    await nextTick()
    return true
  },
  meta: () => ({ title: chapterTitle.value, artist: [bookTitle.value, bookAuthor.value].filter(Boolean).join(' · '), artwork: bookCover.value || undefined }),
  useAi: () => ttsReady.value,
})
const {
  active: listenActive, playing: listenPlaying, loading: listenLoading, error: listenError,
  rate: listenRate, sleepMode: listenSleepMode, sleepLeft: listenSleepLeft, mode: listenMode,
} = listen

const sleepLabel = computed(() => {
  if (listenSleepMode.value === 'chapter') return '本章结束'
  return listenSleepMode.value ? listenSleepLeft.value : '定时'
})
const listenStatus = computed(() => {
  if (listenError.value) return listenError.value
  if (listenLoading.value) return '正在合成语音…'
  // 浏览器语音时提示可换用 MiniMax 获得更自然的声音
  const engine = listenMode.value === 'browser' ? '浏览器语音 · ' : ''
  if (!listenPlaying.value) return `${engine}已暂停`
  if (listenSleepMode.value === 'chapter') return `${engine}正在朗读 · 本章结束后停止`
  return listenSleepMode.value ? `${engine}正在朗读 · ${listenSleepLeft.value} 后停止` : `${engine}正在朗读`
})

function toggleListen() {
  if (listenActive.value) listen.stop()
  else if (!blockedOffline()) listen.start()
}

// 章节翻页模式下手动换章：从新章节开头接着念（听书自己换章时跳过）
watch(() => reader.currentContent.value, () => {
  if (readerStore.settings.pageMode !== 'scroll' || !listenActive.value || listen.isAdvancing()) return
  nextTick(() => listen.restartFromChapterTop())
})

// 「夜间」按钮：浅色主题切到夜间，深色主题切回进夜间前的浅色主题
const nightMode = computed(() => isDarkReaderTheme(readerStore.settings.theme))
function toggleNight() {
  const day = readerStore.settings.dayTheme
  readerStore.applyTheme(nightToggleTheme(readerStore.settings.theme, day && day in readerStore.themes ? day : undefined))
}

// ── Settings ─────────────────────────────────────────────────
function saveSettings() {
  readerStore.updateSettings(readerStore.settings)
}

async function setPageMode(mode: 'scroll' | 'waterfall') {
  resetChapterPositionTracking()
  listen.stop()
  readerStore.updateSettings({ pageMode: mode })
  if (mode === 'waterfall') {
    await initWaterfall()
  } else {
    // Reload current chapter in scroll mode
    await reader.loadChapter(reader.currentChapterIndex.value)
    await nextTick()
    if (contentRef.value) contentRef.value.scrollTop = 0
  }
}

// ── Lifecycle ────────────────────────────────────────────────
// 取屏幕坐标处文字所在行的顶部（Chrome / Safari 用 caretRangeFromPoint，Firefox 用 caretPositionFromPoint）
function lineTopAtPoint(x: number, y: number, container: Element): number | null {
  // 摸鱼模式下正文在画中画小窗里：用正文所在的文档测量，而不是主页面的 document
  const doc = container.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  let node: Node | null = null
  let offset = 0
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y)
    if (pos) { node = pos.offsetNode; offset = pos.offset }
  } else if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y)
    if (r) { node = r.startContainer; offset = r.startOffset }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || !container.contains(node)) return null
  const len = node.textContent?.length ?? 0
  if (len === 0) return null
  const range = doc.createRange()
  const start = Math.min(offset, len - 1)
  range.setStart(node, start)
  range.setEnd(node, start + 1)
  const rect = range.getClientRects()[0]
  return rect && rect.height > 0 ? rect.top : null
}

// 下翻：把距屏幕底部约两行的那一行对齐到顶部；找不到文字（如 PDF 页面图）时按固定距离
/**
 * 翻一屏（键盘与点按翻页共用）：保留两行正文衔接。墨水屏瞬间跳转（平滑滚动在墨水屏上会一路残影）；
 * 开启点击翻页（或墨水屏）时，章节翻页模式下到底再下翻进入下一章、到顶再上翻回到上一章。
 */
function pageBy(action: 'pageUp' | 'pageDown') {
  const el = contentRef.value
  if (!el) return
  if ((eink.value || readerStore.settings.tapPaging) && readerStore.settings.pageMode === 'scroll') {
    const current = reader.currentChapterIndex.value
    if (action === 'pageDown' && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
      if (current < reader.chapters.value.length - 1) void goToNextChapter()
      return
    }
    if (action === 'pageUp' && el.scrollTop <= 4) {
      if (current > 0) void goToPrevChapter()
      return
    }
  }
  // 顶部导航会盖住正文：翻屏时收起，且平滑滚动期间不因上滑重新弹出，保证衔接的行可见
  toolbarVisible.value = false
  keyPagingUntil = Date.now() + 800
  // 按屏翻页并保留两行正文作为衔接（行高随当前字号 / 行距变化）
  const lineHeightPx = readerStore.settings.fontSize * readerStore.settings.lineHeight
  const distance = action === 'pageDown'
    ? textAlignedPageDistance(el, lineHeightPx)
    : pageScrollDistance(el.clientHeight, lineHeightPx)
  el.scrollBy({ top: action === 'pageDown' ? distance : -distance, behavior: eink.value ? 'auto' : 'smooth' })
}

function textAlignedPageDistance(el: HTMLElement, lineHeightPx: number): number {
  const fallback = pageScrollDistance(el.clientHeight, lineHeightPx)
  const box = el.getBoundingClientRect()
  const contents = [...el.querySelectorAll<HTMLElement>('.chapter-content')]
  const target = box.bottom - lineHeightPx * 1.5
  // 测量点可能落在段落间距里，浏览器会返回远处的文字：在目标附近多试几个点，
  // 只接受确实位于「底部倒数第二行」附近的行，否则按固定距离翻
  for (const dy of [0, -lineHeightPx / 2, lineHeightPx / 2, -lineHeightPx]) {
    const y = target + dy
    const content = contents.find(c => { const r = c.getBoundingClientRect(); return r.top <= y && r.bottom >= y })
    if (!content) continue
    const lineTop = lineTopAtPoint(content.getBoundingClientRect().left + lineHeightPx, y, content)
    if (lineTop != null && lineTop >= target - lineHeightPx * 1.5 && lineTop <= target + lineHeightPx * 0.5) {
      return alignedPageDistance(lineTop, box.top, el.clientHeight)
    }
  }
  return fallback
}

// ── 摸鱼模式 ─────────────────────────────────────────────────
// 阅读区整块搬进画中画小窗（或就地换伪装样式）；搬移会让滚动归零，所以前后按段落锚点保存 / 恢复位置。
// 瀑布流里取屏幕顶部所在的那一章，在它的正文内算锚点
interface StealthAnchor { chapter: number | null; anchor: ReadingAnchor }
const STEALTH_PALETTE_OPTIONS: { value: StealthPalette; label: string }[] = [
  { value: 'auto', label: '跟随系统' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
]
const pageRef = ref<HTMLElement | null>(null)
const systemDark = usePreferredDark()

function topWaterfallChapter(): HTMLElement | null {
  const container = contentRef.value
  if (!container) return null
  const viewTop = container.getBoundingClientRect().top
  const sections = Array.from(container.querySelectorAll<HTMLElement>('[data-chapter-index]'))
  return sections.find(el => el.getBoundingClientRect().bottom > viewTop) ?? null
}

function captureStealthAnchor(): StealthAnchor {
  if (readerStore.settings.pageMode !== 'waterfall') return { chapter: null, anchor: getCurrentAnchor() }
  const section = topWaterfallChapter()
  const content = section?.querySelector<HTMLElement>('.chapter-content') ?? undefined
  return {
    chapter: section ? parseInt(section.getAttribute('data-chapter-index') || '0') : null,
    anchor: content ? getCurrentAnchor(content) : { paragraphIndex: 0, paragraphOffset: 0 },
  }
}

async function restoreStealthAnchor(value: unknown) {
  const v = value as StealthAnchor | null
  if (!v) return
  stopRestore?.()
  restoringPosition = true
  try {
    await nextTick()
    // 小窗是新文档，网页字体要在小窗里重新加载：等正文所在文档的字体就绪再定位
    await viewOf(contentRef.value).document.fonts.ready
    const container = contentRef.value
    if (!container) return
    if (v.chapter == null) {
      scrollToAnchor(v.anchor)
      return
    }
    const content = container.querySelector<HTMLElement>(`[data-chapter-index="${v.chapter}"] .chapter-content`)
    if (content) scrollToAnchor(v.anchor, content)
  } finally {
    // 让本次搬移触发的 scroll 事件先处理完，再恢复保存进度
    viewOf(contentRef.value).requestAnimationFrame(() => { restoringPosition = false })
  }
}

const stealth = useStealthMode(pageRef, {
  captureAnchor: captureStealthAnchor,
  restoreAnchor: restoreStealthAnchor,
  onKeydown: e => handleKeydown(e),
})
onBeforeUnmount(() => stealth.dispose())

// 进入时收起抽屉：抽屉在原页面上（teleport 到主文档），开着会把目录、章节名留在原页面上
function toggleStealth() {
  if (!stealth.active.value) {
    tocVisible.value = false
    askVisible.value = false
    settingsPanelVisible.value = false
  }
  return stealth.toggle()
}

function handleKeydown(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if ((e.target as HTMLElement | null)?.isContentEditable) return
  // 原生 PDF（浏览器内置查看器）或侧边抽屉打开时不处理
  if (e.key === 'Escape' && hlMenu.value) {
    hlMenu.value = null
    return
  }
  if (e.key === 'Escape' && (tocVisible.value || askVisible.value)) {
    tocVisible.value = false
    askVisible.value = false
    return
  }
  const action = readerKeyAction(e)
  if (action === 'stealth') {
    e.preventDefault()
    if (!isPdf.value && !e.repeat) toggleStealth()
    return
  }
  if (isPdf.value || settingsPanelVisible.value || tocVisible.value || askVisible.value) return
  if (!action) return
  e.preventDefault()
  const current = reader.currentChapterIndex.value
  const last = reader.chapters.value.length - 1
  const waterfall = readerStore.settings.pageMode === 'waterfall'
  switch (action) {
    case 'prevChapter':
      if (current > 0) waterfall ? jumpToChapter(current - 1) : goToPrevChapter()
      break
    case 'nextChapter':
      if (current < last) waterfall ? jumpToChapter(current + 1) : goToNextChapter()
      break
    case 'pageDown':
    case 'pageUp':
      pageBy(action)
      break
    case 'bookmark':
      if (!e.repeat) handleAddBookmark()  // 按住不放不重复添加
      break
  }
}

function openBookMap() {
  router.push(`/book/${bookId}/map`)
}

// ── 学习导图跳转参数 ─────────────────────────────────────────
// ?chapter=<i>[&find=<label>]：跳到该章（并查找闪烁知识点）；?highlight=<id>：跳到划线
// 只在打开时读取一次；处理后从地址栏去掉，刷新不会重复跳转
const JUMP_QUERY_KEYS = ['chapter', 'find', 'highlight'] as const
type JumpTarget =
  | { kind: 'chapter'; chapterIndex: number; find: string }
  | { kind: 'highlight'; highlight: Highlight }

function queryString(key: string): string {
  const v = route.query[key]
  return typeof v === 'string' ? v : ''
}

function hasJumpQuery(): boolean {
  return JUMP_QUERY_KEYS.some(k => route.query[k] !== undefined)
}

/** 解析跳转目标；章越界、划线不存在等无效时返回 null（需在目录与划线加载后调用） */
function resolveJumpTarget(): JumpTarget | null {
  const chapterCount = reader.chapters.value.length
  const highlightId = queryString('highlight')
  if (highlightId) {
    const h = reader.highlights.value.find(x => x.id === highlightId)
    return h && h.chapter_index >= 0 && h.chapter_index < chapterCount ? { kind: 'highlight', highlight: h } : null
  }
  const raw = queryString('chapter')
  if (!/^\d+$/.test(raw)) return null
  const chapterIndex = Number(raw)
  if (chapterIndex >= chapterCount) return null
  return { kind: 'chapter', chapterIndex, find: queryString('find').trim() }
}

function clearJumpQuery() {
  const query = { ...route.query }
  for (const k of JUMP_QUERY_KEYS) delete query[k]
  router.replace({ query })
}

// 查看模式：从学习导图打开时浏览不改变阅读进度，只有提示条的两个按钮能退出
const viewOnly = computed(() => reader.progressMode.value === 'view-only')

async function leaveViewOnly(action: ViewOnlyExit) {
  const next = exitViewOnly(action)
  reader.progressMode.value = next.mode
  if (next.saveCurrent) {
    clearTimeout(saveTimer)
    if (readerStore.settings.pageMode === 'scroll') saveChapterPosition()
    else reader.saveProgress(0)
  }
  if (next.restoreSaved) await restoreSavedProgress()
}

/** 回到已保存的阅读进度（正常打开阅读器时的定位） */
async function restoreSavedProgress() {
  resetChapterPositionTracking()
  if (readerStore.settings.pageMode === 'waterfall') {
    // 瀑布流从 currentChapterIndex 开始加载（查看模式下它可能已被跳转改变）
    reader.currentChapterIndex.value = reader.progress.value.chapterIndex
    await initWaterfall()
  } else {
    // 打开时用户若已切到别的章节，不再恢复旧进度位置
    if (!await reader.loadChapter(reader.progress.value.chapterIndex)) return
    await restoreChapterPosition({
      paragraphIndex: reader.progress.value.paragraphIndex ?? 0,
      paragraphOffset: reader.progress.value.paragraphOffset ?? 0,
    })
  }
}

async function runJumpTarget(t: JumpTarget) {
  if (t.kind === 'highlight') await jumpToHighlight(t.highlight)
  else if (t.find) await onMindJump({ chapterIndex: t.chapterIndex, label: t.find })
  else await jumpToChapter(t.chapterIndex)
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  loadBookInfo()
  loadTocPrefs()
  refreshShelf()
  // 阅读历史：一进来就记（含原生 PDF、查看模式），只记打开时间，不改阅读位置
  historyApi.record(bookId).catch(() => {})
  const aiStatus = settingsApi.getAiStatus().then(r => {
    aiReady.value = !!r.data.data?.configured
    ttsReady.value = !!r.data.data?.tts_enabled
  }).catch(() => {})
  await readerStore.loadPrefs()
  if (!await reader.loadChapters()) return
  if (reader.bookFormat.value === 'txt') loadOrganize()

  const wantJump = hasJumpQuery()
  if (isPdf.value) {
    // 浏览器原生打开的 PDF 没有章节，无法定位，只去掉参数
    if (wantJump) clearJumpQuery()
    await loadPdfBlob()
    return
  }
  // 文件下载与进度读取并行，页面在文档就绪后自动渲染
  if (isPdfRender.value) loadPdfDocument()

  await reader.loadProgress()
  reader.loadBookmarks()
  const highlightsLoaded = reader.loadHighlights().catch(() => ElMessage.error('划线加载失败'))
  // 带跳转参数：等划线加载完再定位（划线目标要查找；查找闪烁要在划线绘制之后）
  let jumpTarget: JumpTarget | null = null
  if (wantJump) {
    await highlightsLoaded
    jumpTarget = resolveJumpTarget()
    clearJumpQuery()
    if (!jumpTarget) ElMessage.warning('原文位置已失效')
    // 有效跳转进入查看模式，之后的翻章、滚动、离开都不保存进度
    reader.progressMode.value = openingProgressMode(!!jumpTarget)
  }
  // 隔了几天再打开：提示前情提要（不自动调用 AI）
  aiStatus.then(() => {
    const p = reader.progress.value
    if (!jumpTarget && shouldOfferRecap(p, aiReady.value)) {
      recapAwayDays.value = daysSince(p.updatedAt)
      recapVisible.value = true
    }
  })

  // 有效的跳转目标代替恢复进度（查看模式下不保存进度）
  if (jumpTarget) {
    await runJumpTarget(jumpTarget)
    return
  }

  await restoreSavedProgress()
})

onBeforeUnmount(() => {
  clearTimeout(saveTimer)
  // 位置尚未恢复完成就离开时不保存，避免用 0 覆盖原有进度
  const wasRestoring = restoringPosition
  stopRestore?.()
  if (!isPdf.value && !reader.loading.value && !wasRestoring) {
    if (readerStore.settings.pageMode === 'scroll') saveChapterPosition()
    else reader.saveProgress(0)
  }
})

onUnmounted(() => {
  scrollRafView.cancelAnimationFrame(scrollRaf)
  window.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (pdfBlobUrl.value) URL.revokeObjectURL(pdfBlobUrl.value)
  pdfDoc.value?.loadingTask.destroy()
})
</script>

<style scoped>
.reader-page {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ── 阅读区：浅灰底 + 居中白色卡片（与网站靛青主题一致）── */
.reader-content {
  flex: 1;
  overflow-y: auto;
  overflow-anchor: none;
  background: var(--reader-page-bg);
  /* 换阅读主题不做颜色过渡：要立刻切换；滚动区背景的过渡在 Chrome 里有时停在旧颜色 */
}
/* 滚动条跟随阅读配色（全站滚动条轨道用的是网站主题底色，会在右侧露出一条异色） */
.reader-content::-webkit-scrollbar-track { background: var(--reader-page-bg); }
.reader-content::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--reader-text) 22%, transparent); }
.reader-content::-webkit-scrollbar-thumb:hover { background: var(--reader-text-secondary); }

/* 顶栏：横跨全屏的毛玻璃条，吸顶；下滑隐藏、上滑显示 */
.reader-nav {
  position: sticky;
  top: 0;
  z-index: 10;
  background: color-mix(in srgb, var(--reader-paper-bg) 82%, transparent);
  backdrop-filter: saturate(1.4) blur(12px);
  border-bottom: 1px solid var(--reader-divider);
  font-family: var(--font-sans);
  transition: transform 300ms ease;
}
.reader-nav.hidden { transform: translateY(-100%); }
.nav-inner {
  width: var(--paper-w);
  height: 56px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
}
.nav-title {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--reader-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nav-progress {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--reader-text-secondary);
  white-space: nowrap;
}
/* 全书进度细条 */
.nav-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
}
.nav-bar i {
  display: block;
  height: 100%;
  background: var(--reader-accent);
  transition: width 0.3s ease;
}
.nav-btn,
.side-tool,
.end-btn {
  border: none;
  background: transparent;
  color: var(--reader-text-secondary);
  cursor: pointer;
  font-family: var(--font-sans);
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}
.nav-btn {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.nav-btn:hover { color: var(--reader-text); background: var(--reader-hover-bg); }
/* PDF 无文字页：笔记入口灰化（仍可打开查看其他页的划线） */
.nav-btn.unsupported, .side-tool.unsupported { opacity: .4; }

/* 纸张：白色卡片，细边框 + 柔和阴影 */
.paper {
  position: relative;
  margin: 28px auto 64px;
  min-height: calc(100% - 120px);
  padding: 48px 72px 56px;
  background: var(--reader-paper-bg);
  border: 1px solid var(--reader-divider);
  border-radius: 16px;
  box-shadow: 0 1px 2px rgba(26, 36, 64, 0.04), 0 4px 16px rgba(26, 36, 64, 0.05);
  transition: width 0.2s ease;
}

/* 右侧工具栏：纸张右外侧的竖向胶囊，垂直居中 */
.side-tools {
  position: fixed;
  top: 50%;
  left: calc(50% + var(--paper-w) / 2 + 16px);
  transform: translateY(-50%);
  z-index: 30;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px;
  background: var(--reader-panel-bg);
  border: 1px solid var(--reader-divider);
  border-radius: 14px;
  box-shadow: var(--reader-panel-shadow);
}
.side-tool {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.side-tool:hover { color: var(--reader-text); background: var(--reader-hover-bg); }
.side-tool.on { color: var(--reader-accent); background: var(--reader-accent-weak); }
.side-sep {
  width: 20px;
  height: 1px;
  margin: 4px 0;
  background: var(--reader-divider);
}

/* 章节标题区：左对齐，上方强调色小标「第 N 章」，下方分隔线 */
.chapter-head {
  padding-bottom: 24px;
  border-bottom: 1px solid var(--reader-divider);
}
.chapter-eyebrow {
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--reader-accent);
}
.chapter-heading {
  margin: 8px 0 0;
  font-family: var(--reader-font);
  font-size: 30px;
  line-height: 1.35;
  font-weight: 700;
  color: var(--reader-text);
}
.chapter-meta {
  margin-top: 10px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--reader-text-secondary);
}

/* 正文：段距用 em，随字号同比缩放 */
.chapter-content {
  margin-top: 1.2em;
  color: var(--reader-text);
  transition: font-size 0.2s ease, line-height 0.2s ease;
}
.chapter-content :deep(p) {
  margin: 0.9em 0 0;
  text-indent: 2em;
}
/* 正文图片不超出纸张：EPUB 常写死内联宽高（如 width:1200px），这里覆盖 */
.chapter-content :deep(img) {
  max-width: 100% !important;
  height: auto !important;
}
.chapter-content :deep(svg) {
  max-width: 100%;
  height: auto;
}
/* 纯图片页（漫画）：整页缩放到一屏内居中显示，去掉内联外边距与缩进 */
.chapter-content.image-page { margin-top: 0; }
.chapter-content.image-page :deep(p) { margin: 0; text-indent: 0; }
.chapter-content.image-page :deep(img),
.chapter-content.image-page :deep(svg) {
  display: block;
  width: auto !important;
  max-height: calc(100vh - 96px) !important;
  margin: 0 auto !important;
}
.chapter-content.image-page :deep(svg) { width: 100% !important; }
/* 适合宽度：铺满纸张宽度，不限高度（上下滚动看） */
.chapter-content.image-page.fit-width :deep(img),
.chapter-content.image-page.fit-width :deep(svg) {
  width: 100% !important;
  max-height: none !important;
}

/* 章末导航：上一章 / 目录 为描边按钮，下一章为主色按钮 */
.chapter-end {
  display: flex;
  justify-content: center;
  gap: 12px;
  margin-top: 56px;
  padding-top: 32px;
  border-top: 1px solid var(--reader-divider);
}
.end-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 40px;
  padding: 0 18px;
  border: 1px solid var(--reader-divider);
  border-radius: 10px;
  font-size: 14px;
  font-weight: 500;
  color: var(--reader-text-2);
}
.end-btn:hover:not(:disabled) { color: var(--reader-accent); border-color: var(--reader-accent); }
.end-btn.primary {
  border-color: var(--reader-accent);
  background: var(--reader-accent);
  color: var(--reader-on-accent);
}
.end-btn.primary:hover:not(:disabled) { color: var(--reader-on-accent); filter: brightness(1.08); }
.end-btn:disabled { opacity: 0.4; cursor: not-allowed; }

/* PDF 逐页渲染：失败提示居中显示 */
.pdf-chapter { margin-top: 0; }
.pdf-chapter .pdf-error { padding: 80px 0; }

/* ── 瀑布流：章节之间用分隔线，第一章不加 ── */
.waterfall-chapter + .waterfall-chapter {
  margin-top: 64px;
  padding-top: 48px;
  border-top: 1px solid var(--reader-divider);
}
/* 漫画连续两页之间只留窄缝，不加分隔线 */
.waterfall-chapter:has(> .image-page) + .waterfall-chapter:has(> .image-page:first-child) {
  margin-top: 12px;
  padding-top: 0;
  border-top: none;
}
.waterfall-loading,
.waterfall-end {
  text-align: center;
  padding: 32px 0;
  font-size: 13px;
  color: var(--reader-text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.waterfall-error { flex-wrap: wrap; color: var(--danger); }

/* ── 目录抽屉：左侧滑出 ── */
.toc-layer {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(15, 23, 42, 0.18);
}
.toc-panel {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: min(400px, 100%);
  display: flex;
  flex-direction: column;
  background: var(--reader-panel-bg);
  box-shadow: var(--reader-panel-shadow);
  color: var(--reader-text);
  font-family: var(--font-sans);
}
.toc-enter-active,
.toc-leave-active { transition: opacity 200ms ease; }
.toc-enter-active .toc-panel,
.toc-leave-active .toc-panel { transition: transform 200ms ease; }
.toc-enter-from,
.toc-leave-to { opacity: 0; }
.toc-enter-from .toc-panel,
.toc-leave-to .toc-panel { transform: translateX(-24px); }

.toc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 16px 0 20px;
}
/* 分段切换：目录 / 书签 */
.toc-seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--reader-active-bg);
}
.toc-seg button {
  min-width: 72px;
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--reader-text-secondary);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.toc-seg button.active {
  background: var(--reader-panel-bg);
  color: var(--reader-text);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
.toc-icon-btn {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--reader-text-secondary);
  cursor: pointer;
}
.toc-icon-btn:hover { color: var(--reader-text); background: var(--reader-hover-bg); }
.toc-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px 20px;
  border-bottom: 1px solid var(--reader-divider);
}
.toc-status {
  font-size: 13px;
  color: var(--reader-text-secondary);
  white-space: nowrap;
}
.toc-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--reader-text-2);
  cursor: pointer;
  white-space: nowrap;
}
.toc-action:hover { color: var(--reader-accent); background: var(--reader-hover-bg); }

.toc-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 8px 10px 24px;
}
.toc-body::-webkit-scrollbar { width: 6px; }
.toc-body::-webkit-scrollbar-track { background: transparent; }
.toc-body::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--reader-text) 16%, transparent); border-radius: 3px; }

/* 单列列表；当前章节：强调色浅底 + 左侧竖条（同网站侧栏选中样式） */
.toc-list { list-style: none; margin: 0; padding: 0; }
.toc-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 14px;
  line-height: 22px;
  color: var(--reader-text);
  cursor: pointer;
}
.toc-link:hover { background: var(--reader-hover-bg); }
.toc-link:active { background: var(--reader-active-bg); }
.toc-link.read { color: var(--reader-text-secondary); }
.toc-link.current {
  color: var(--reader-accent);
  background: var(--reader-accent-weak);
  font-weight: 600;
}
.toc-link.current::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 3px;
  background: var(--reader-accent);
}
.toc-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-link.bookmark .toc-title { white-space: normal; }
.toc-link.nested { gap: 2px; }
.toc-caret {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--reader-text-secondary);
  cursor: pointer;
  transition: transform 0.15s ease;
}
.toc-caret:hover { background: var(--reader-active-bg); color: var(--reader-text); }
.toc-caret.open { transform: rotate(90deg); }
/* 没有下级的条目留出同样宽度，标题对齐 */
.toc-caret.leaf { visibility: hidden; pointer-events: none; }
/* 不是章节的分组行（如 TXT「第一部 小丑」）：点整行展开 / 收起 */
.toc-link.group { color: var(--reader-text-secondary); font-weight: 600; }
.toc-extra {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--reader-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-del {
  flex-shrink: 0;
  display: inline-flex;
  padding: 5px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--reader-text-secondary);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.toc-link:hover .toc-del,
.toc-del:focus-visible { opacity: 1; }
.toc-del:hover { color: var(--danger); background: var(--reader-active-bg); }
.note-group { padding: 4px 0 8px; }
.note-group-title {
  padding: 8px 8px 4px;
  font-size: 12px;
  color: var(--reader-text-secondary);
}
.note-item {
  display: block;
  padding: 8px;
  border-radius: 8px;
  cursor: pointer;
}
.note-item:hover { background: var(--reader-active-bg); }
.note-text {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 13px;
  line-height: 1.6;
  color: var(--reader-text);
  border-left: 3px solid var(--reader-hl-bg);
  padding-left: 8px;
}
.note-note {
  display: block;
  margin-top: 4px;
  padding-left: 11px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--reader-text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}
/* 目录底部：AI 整理目录入口与状态 */
.toc-organize {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  padding: 10px 16px 14px 20px;
  border-top: 1px solid var(--reader-divider);
}
.toc-organize-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--reader-text-secondary);
}
.toc-organize-status.error { color: var(--danger); }
.toc-organize .toc-action { margin-left: auto; }
.toc-organize .toc-action:disabled { opacity: 0.5; cursor: default; }

.toc-empty {
  padding: 64px 16px;
  text-align: center;
  font-size: 13px;
  line-height: 1.8;
  color: var(--reader-text-secondary);
}

/* ── 划线 / 批注 ── */
.chapter-content :deep(mark.hl) {
  color: inherit;
  background: var(--reader-hl-bg);
  border-radius: 2px;
  cursor: pointer;
}
/* PDF：文字层在画布之下（画布以 multiply 叠加，见 PdfPage），划线底色像荧光笔一样透出 */
.chapter-content :deep(.pdf-text-layer mark.hl) { border-radius: 0; }
.chapter-content :deep(mark.hl.hl-flash) {
  animation: hl-flash 1.6s ease-out;
}
.chapter-content :deep(mark.src-flash) {
  color: inherit;
  background: transparent;
  animation: hl-flash 1.5s ease-out;
}
@keyframes hl-flash {
  0%, 40% { background: var(--reader-accent-weak); box-shadow: 0 0 0 4px var(--reader-accent-weak); }
  100% { box-shadow: 0 0 0 4px transparent; }
}
.chapter-content :deep(mark.hl.has-note) {
  text-decoration: underline dashed;
  text-decoration-color: color-mix(in srgb, var(--reader-text) 50%, transparent);
  text-underline-offset: 4px;
}

/* ── 听书 ── */
/* 正在朗读的段落 */
.chapter-content :deep(.tts-reading) {
  background: var(--reader-accent-weak);
  border-radius: 6px;
  box-shadow: 0 0 0 6px var(--reader-accent-weak);
  transition: background-color 0.2s ease;
}
/* 播放条出现时给正文底部留出空间 */
.paper.listening { padding-bottom: 140px; }
.listen-bar {
  position: fixed;
  left: 50%;
  bottom: calc(20px + env(safe-area-inset-bottom));
  z-index: 35;
  width: min(720px, calc(100% - 24px));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px 10px 16px;
  background: var(--reader-panel-bg);
  border: 1px solid var(--reader-divider);
  border-radius: 16px;
  box-shadow: var(--reader-panel-shadow);
  font-family: var(--font-sans);
  color: var(--reader-text);
}
.player-enter-active,
.player-leave-active { transition: opacity 200ms ease, transform 200ms ease; }
.player-enter-from,
.player-leave-to { opacity: 0; transform: translate(-50%, 12px); }
.listen-info { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; }
.listen-icon { flex-shrink: 0; color: var(--reader-accent); }
.listen-text { min-width: 0; }
.listen-title {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.listen-status {
  margin-top: 2px;
  font-size: 12px;
  color: var(--reader-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.listen-status.error { color: var(--danger); }
.listen-hint {
  margin-top: 1px;
  font-size: 11px;
  color: var(--reader-text-secondary);
  opacity: 0.85;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.listen-controls,
.listen-extra { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.listen-btn {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--reader-text-2);
  cursor: pointer;
}
.listen-btn:hover { color: var(--reader-text); background: var(--reader-hover-bg); }
.listen-btn.main {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--reader-accent);
  color: var(--reader-on-accent);
}
.listen-btn.main:hover { color: var(--reader-on-accent); background: var(--reader-accent); filter: brightness(1.08); }
.listen-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--reader-divider);
  border-radius: 999px;
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--reader-text-2);
  cursor: pointer;
}
.listen-chip:hover,
.listen-chip.on { color: var(--reader-accent); border-color: var(--reader-accent); }
.nav-btn.on { color: var(--reader-accent); }
/* 听书按钮的「AI」角标：使用 MiniMax AI 语音时显示，与浏览器语音区分 */
.side-tool,
.nav-btn { position: relative; }
.ai-badge {
  position: absolute;
  right: 3px;
  bottom: 4px;
  padding: 0 3px;
  border-radius: 4px;
  background: var(--reader-accent);
  box-shadow: 0 0 0 1.5px var(--reader-panel-bg);
  color: var(--reader-on-accent);
  font-family: var(--font-sans);
  font-size: 9px;
  font-weight: 700;
  line-height: 13px;
  letter-spacing: 0.02em;
  pointer-events: none;
}

/* ── 前情提要卡片：悬浮在顶栏下方，不随正文滚动 ── */
.recap-card {
  position: fixed;
  top: 72px;
  left: 50%;
  z-index: 35;
  width: min(560px, calc(100% - 24px));
  transform: translateX(-50%);
  padding: 16px 16px 16px 18px;
  background: var(--reader-panel-bg);
  border: 1px solid var(--reader-divider);
  border-radius: 14px;
  box-shadow: var(--reader-panel-shadow);
  font-family: var(--font-sans);
  color: var(--reader-text);
}
.view-only-bar {
  position: fixed;
  top: 66px;
  left: 50%;
  z-index: 30;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 12px;
  width: max-content;
  max-width: calc(100% - 24px);
  padding: 6px 8px 6px 14px;
  transform: translateX(-50%);
  background: var(--reader-panel-bg);
  border: 1px solid var(--reader-divider);
  border-radius: 12px;
  box-shadow: var(--reader-panel-shadow);
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--reader-text-2);
  transition: top 300ms ease;
}
/* 顶栏下滑隐藏时提示条上移贴顶 */
.view-only-bar.raised { top: 8px; }
.view-only-actions { display: inline-flex; gap: 6px; }
.view-only-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--reader-divider);
  border-radius: 8px;
  background: transparent;
  color: var(--reader-text-2);
  font: inherit;
  cursor: pointer;
}
.view-only-btn:hover { color: var(--reader-accent); border-color: var(--reader-accent); }
.view-only-btn.primary { border-color: var(--reader-accent); background: var(--reader-accent); color: var(--reader-on-accent); }
.view-only-btn.primary:hover { color: var(--reader-on-accent); }
/* 查看模式提示条在上方时让开（窄屏提示条可能折成两行） */
.recap-card.below-bar { top: 140px; }
.recap-enter-active,
.recap-leave-active { transition: opacity 200ms ease, transform 200ms ease; }
.recap-enter-from,
.recap-leave-to { opacity: 0; transform: translate(-50%, -8px); }
.recap-head { display: flex; align-items: flex-start; gap: 10px; }
.recap-icon { flex-shrink: 0; margin-top: 2px; color: var(--reader-accent); }
.recap-heading { flex: 1; min-width: 0; }
.recap-title { font-size: 15px; font-weight: 600; }
.recap-sub {
  margin-top: 2px;
  font-size: 13px;
  color: var(--reader-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.recap-text {
  margin: 12px 0 0;
  max-height: 40vh;
  overflow: auto;
  font-family: var(--reader-font);
  font-size: 15px;
  line-height: 1.8;
  color: var(--reader-text-2);
}
.recap-error { font-family: var(--font-sans); font-size: 13px; color: var(--danger); }
.recap-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-top: 14px; }
.recap-actions .end-btn { height: 36px; padding: 0 14px; }
.recap-hint { margin-top: 10px; font-size: 12px; color: var(--reader-text-secondary); }
.recap-actions .recap-hint { margin-top: 0; }

/* ── 问书：右侧对话面板（复用目录抽屉的外层与配色）── */
.ask-panel { left: auto; right: 0; width: min(420px, 100%); }
.ask-enter-active,
.ask-leave-active { transition: opacity 200ms ease; }
.ask-enter-active .ask-panel,
.ask-leave-active .ask-panel { transition: transform 200ms ease; }
.ask-enter-from,
.ask-leave-to { opacity: 0; }
.ask-enter-from .ask-panel,
.ask-leave-to .ask-panel { transform: translateX(24px); }
.ask-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20px 16px 14px 20px;
  border-bottom: 1px solid var(--reader-divider);
}
.ask-title { display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 600; }
.ask-title svg { color: var(--reader-accent); }
.ask-sub { margin-top: 4px; font-size: 12px; color: var(--reader-text-secondary); }
.ask-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ask-body::-webkit-scrollbar { width: 6px; }
.ask-body::-webkit-scrollbar-track { background: transparent; }
.ask-body::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--reader-text) 16%, transparent); border-radius: 3px; }
.ask-empty { margin: auto 0; text-align: center; font-size: 13px; color: var(--reader-text-secondary); }
.ask-chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 12px; }
.ask-chips button {
  padding: 6px 12px;
  border: 1px solid var(--reader-divider);
  border-radius: 999px;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--reader-text-2);
  cursor: pointer;
}
.ask-chips button:hover { color: var(--reader-accent); border-color: var(--reader-accent); }
.ask-msg { display: flex; flex-direction: column; max-width: 88%; }
.ask-msg.user { align-self: flex-end; align-items: flex-end; }
.ask-msg.ai { align-self: flex-start; }
.ask-bubble {
  padding: 9px 12px;
  border-radius: 12px;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}
.ask-msg.user .ask-bubble { background: var(--reader-accent); color: var(--reader-on-accent); border-bottom-right-radius: 4px; }
.ask-msg.ai .ask-bubble { background: var(--reader-active-bg); color: var(--reader-text); border-bottom-left-radius: 4px; }
.ask-msg.ai.error .ask-bubble { color: var(--danger); }
.ask-bubble .el-icon { vertical-align: -2px; }
.ask-sources { margin-top: 4px; font-size: 12px; color: var(--reader-text-secondary); }
.ask-input {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  margin: 0 12px 12px;
  padding: 8px 8px 8px 12px;
  border: 1px solid var(--reader-divider);
  border-radius: 12px;
  background: var(--reader-paper-bg);
}
.ask-input:focus-within { border-color: var(--reader-accent); }
.ask-input textarea {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  color: var(--reader-text);
}
.ask-input textarea::placeholder { color: var(--reader-text-secondary); }
.ask-send {
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 9px;
  background: var(--reader-accent);
  color: var(--reader-on-accent);
  cursor: pointer;
}
.ask-send:disabled { opacity: 0.35; cursor: not-allowed; }

/* 窄屏：纸张占满宽度，工具栏收进顶栏 */
@media (max-width: 768px) {
  .reader-content { --paper-w: 100%; }
  .paper { width: 100% !important; }
  .side-tools { display: none; }
  /* 底栏会盖住最后几行：纸张底部留出空间 */
  .paper { padding-bottom: calc(88px + env(safe-area-inset-bottom)) !important; }
  /* 底栏显示时，听书播放条让到它上方 */
  .reader-page.dock-on .listen-bar { bottom: calc(76px + env(safe-area-inset-bottom)); }
  .nav-inner { padding: 0 8px; }
}
/* 手机（<640px）：纸张去掉卡片外框 */
@media (max-width: 639px) {
  .paper {
    margin: 0;
    min-height: calc(100% - 56px);
    padding: 28px 20px 48px;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  .nav-inner { gap: 4px; }
  .chapter-heading { font-size: 24px; }
  /* PDF 页面按原版缩放，尽量占满屏幕宽度 */
  .paper.pdf-wrapper { padding: 12px 6px 16px; }
  .toc-del { opacity: 1; }
  /* 播放条：信息一行，按钮一行 */
  .listen-bar { flex-wrap: wrap; gap: 8px; bottom: calc(10px + env(safe-area-inset-bottom)); }
  .listen-info { flex-basis: 100%; }
  .listen-controls { order: 2; }
  .listen-extra { order: 3; margin-left: auto; }
  .paper.listening { padding-bottom: 180px; }
}

/* ── Settings panel ── */
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 8px 0;
}
.setting-group { display: flex; flex-direction: column; gap: 10px; }
.setting-label { font-size: 13px; color: var(--text-2); font-weight: 500; }

.mode-options { display: flex; gap: 8px; }
.mode-btn {
  flex: 1;
  padding: 8px;
  border-radius: var(--radius-md);
  border: 2px solid color-mix(in srgb, var(--reader-text) 20%, transparent);
  cursor: pointer;
  font-size: 13px;
  background: transparent;
  color: var(--text-1);
  transition: all 0.2s ease;
}
.mode-btn.active { border-color: var(--accent); color: var(--accent); }
.reset-btn { margin-top: 8px; border-radius: var(--radius-md); }

.theme-options {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.theme-btn {
  padding: 8px 4px;
  border-radius: var(--radius-md);
  cursor: pointer;
  font-size: 12px;
  font-family: var(--font-sans);
  transition: all 0.2s ease;
  text-align: center;
}

/* ── Progress ── */
.progress-info { font-size: 13px; color: var(--text-2); }

.content-loading { padding: 20px 0; }
.reader-opening {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 120px 24px;
  color: var(--reader-text-secondary);
  font-size: 15px;
  text-align: center;
}
.reader-opening .el-icon { font-size: 28px; color: var(--accent); }
.reader-opening p { margin: 0; }
.reader-opening-hint { font-size: 13px; opacity: 0.8; }
.reader-load-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 80px 24px;
  color: var(--reader-text-secondary);
  font-size: 15px;
  line-height: 1.7;
  text-align: center;
}
.reader-load-error svg { color: var(--danger); }
.reader-load-error p { margin: 0; max-width: 520px; }
/* 离线提示条：外观沿用全局 .note--warning，只补排版 */
.offline-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-bottom: 24px;
}

/* ── PDF viewer ── */
.pdf-topbar {
  position: fixed;
  top: 0; left: 0; right: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  background: rgba(11, 16, 32, 0.92);
  backdrop-filter: blur(12px);
}

.pdf-topbar-title {
  font-size: 14px;
  color: var(--text-1);
}

.pdf-topbar-map {
  margin-left: auto;
}

.pdf-viewer-area {
  position: fixed;
  inset: 0;
  padding-top: 48px; /* below topbar */
  display: flex;
  align-items: center;
  justify-content: center;
  background: #525659;
}

.pdf-frame {
  width: 100%;
  height: 100%;
  border: none;
}

.pdf-loading,
.pdf-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: #ccc;
  font-size: 15px;
}

.pdf-loading .el-icon {
  font-size: 32px;
}

.shortcut-hint {
  margin-top: 16px;
  font-size: 12px;
  color: var(--text-2);
}

/* ── 墨水屏：纯黑白、无阴影 / 毛玻璃 / 圆角（动画在 main.css 的 html.eink 里统一关闭） ── */
.reader--eink .reader-nav {
  background: #ffffff;
  backdrop-filter: none;
  border-bottom: 1px solid #000000;
}
.reader--eink .paper {
  border: 1px solid #000000;
  border-radius: 0;
  box-shadow: none;
}
/* 窄屏纸张占满宽度：去掉左右黑框（否则贴着屏幕边缘成两条黑线）；墨水屏靠点按翻页，隐藏滚动条（位置看顶栏进度条） */
@media (max-width: 768px) {
  .reader--eink .paper { border: none; }
}
.reader--eink .reader-content { scrollbar-width: none; }
.reader--eink .reader-content::-webkit-scrollbar { display: none; }
.reader--eink .side-tools {
  border: 1px solid #000000;
  border-radius: 8px;
  box-shadow: none;
}
/* 窄屏底栏：固定在屏幕底部的毛玻璃条，与顶栏一起显隐 */
.reader-dock {
  display: none;
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  justify-content: space-around;
  background: color-mix(in srgb, var(--reader-paper-bg) 88%, transparent);
  backdrop-filter: saturate(1.4) blur(12px);
  border-top: 1px solid var(--reader-divider);
  font-family: var(--font-sans);
  transition: transform 300ms ease;
}
.reader-dock.hidden { transform: translateY(100%); }
.dock-btn {
  position: relative;
  flex: 1;
  min-width: 0;
  max-width: 72px;
  height: 52px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--reader-text-secondary);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}
.dock-btn:active { background: var(--reader-hover-bg); }
.dock-btn.on { color: var(--reader-accent); }
.dock-btn.unsupported { opacity: 0.45; }
.dock-btn .ai-badge { right: 50%; bottom: auto; top: 4px; margin-right: -20px; font-style: normal; }
.reader-dock.compact .dock-btn span { display: none; }
.reader-dock.compact .dock-btn { height: 44px; }
.narrow-only { display: none; }
@media (max-width: 768px) {
  .reader-dock { display: flex; }
  .narrow-only { display: flex; }
}
.reader--eink .reader-dock {
  background: #ffffff;
  backdrop-filter: none;
  border-top: 1px solid #000000;
  transition: none;
}

.tap-hint {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--reader-text-secondary);
}

/* ── 摸鱼模式：只留正文，低对比配色（stealthPalette），融入工作界面 ── */
.reader--stealth .reader-nav,
.reader--stealth .reader-dock,
.reader--stealth .side-tools,
.reader--stealth .chapter-head,
.reader--stealth .chapter-end,
.reader--stealth .listen-bar,
.reader--stealth .recap-card,
.reader--stealth .offline-notice,
.reader--stealth .view-only-bar { display: none !important; }
.reader--stealth .reader-content { scrollbar-width: none; }
.reader--stealth .reader-content::-webkit-scrollbar { display: none; }
.reader--stealth .paper {
  width: 100% !important;
  margin: 0;
  min-height: 100%;
  padding: 12px 14px;
  border: none;
  border-radius: 0;
  box-shadow: none;
}
.reader--stealth .chapter-content { transition: opacity 0.2s ease; }
/* 鼠标不在阅读区上时文字再淡一档 */
.reader--stealth:not(:hover) .chapter-content { opacity: 0.55; }
</style>
