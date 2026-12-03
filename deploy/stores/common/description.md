# 应用商店用文案（中文 / English）

各家商店的字数限制不同：标题用「名称」，列表里的短描述用「一句话」，详情页用「一段话」或「功能要点」。

---

## 中文

**名称**：简单书房

**一句话**（≤ 40 字）
> 自托管的 NAS 小说阅读器：TXT 目录 AI 整理、听书、多端同步。

**一段话**（≈ 120 字）
> 简单书房是面向 NAS 的自托管小说阅读平台。把书库目录挂进容器、扫描入库，就能在电脑、平板、手机的浏览器里阅读和听书，也可以用 KOReader、静读天下等阅读 App 通过 OPDS 连接书库。目录混乱的 TXT 可以让 AI 整理成「部 → 卷 → 章」，正文一字不改。书和阅读数据只留在你自己的设备上。

**功能要点**
- 支持 TXT / EPUB / PDF / UMD，自动识别编码和章节，万章大书秒开
- TXT 目录 AI 整理：正文不发给 AI、一字不改，审核后生效，可一键恢复原书
- 10 种阅读主题，字号、行距、页宽可调；进度、书签跟着账号走，换设备接着读
- 听书：AI 语音或浏览器自带语音，自动翻章、定时停止
- AI 前情提要与问书：只根据你已读过的内容回答，不剧透
- 书库自动整理：AI 补全作者、简介、分类和封面，判重、系列归类
- OPDS：KOReader、静读天下等 App 可连接书库下载阅读
- 家人共用：邀请码注册，每人独立书架和进度
- AI 可选 DeepSeek、MiniMax 或本地 Ollama；不开 AI 也能完整阅读

**安装后提示**
> 访问 `http://NAS地址:8080`，默认账号 `admin` / `admin123`，首次登录需修改密码；然后在书库页点「扫描导入」。

---

## English

**Name**: easy-Reader

**One-liner** (≤ 80 chars)
> Self-hosted novel reader for your NAS — AI TOC cleanup, read-aloud, sync.

**Short description** (~60 words)
> easy-Reader is a self-hosted reading server for your NAS, built for Chinese web novels and e-books. Mount your library folder, scan it in, and read or listen in any browser — or connect KOReader and other apps via OPDS. Messy TXT tables of contents can be rebuilt by AI into parts, volumes and chapters without changing a single character of the text. Your books and reading data never leave your device.

**Features**
- TXT / EPUB / PDF / UMD, with automatic encoding (GBK, BIG5, UTF-8…) and chapter detection; huge TXT files open instantly
- AI table-of-contents cleanup for TXT: the body text is never sent to the AI, admin reviews before applying, one-click restore
- 10 reading themes, adjustable font size, line height and page width; progress and bookmarks sync across devices
- Read aloud with AI voices or the browser's built-in TTS, auto next chapter, sleep timer
- Spoiler-free AI recap and Q&A based only on what you have already read
- Library housekeeping: AI-filled author, summary, category and cover; duplicate detection and series grouping
- OPDS catalog for KOReader, Moon+ Reader and other reading apps
- Multi-user with invite codes; each member has their own shelf and progress
- AI providers: DeepSeek, MiniMax or local Ollama — all optional

**Post-install note**
> Open `http://<NAS-IP>:8080` and sign in with `admin` / `admin123`. You'll be asked to change the password, then click "Scan" on the Library page.

---

## 截图说明（与 screenshots/ 对应）

| 文件 | 中文说明 | English caption |
|---|---|---|
| 01-library.png | 书库 | Library |
| 02-reader.png | 阅读器 | Reader |
| 03-toc.png | 目录 | Table of contents |
| 04-recap.png | AI 前情提要（不剧透） | Spoiler-free AI recap |
| 05-listen.png | 听书 | Read aloud |
| 06-aifill.png | AI 补全书籍信息 | AI metadata fill |
| 07-mobile.png | 手机阅读 | Mobile |
| 08-detail.png | 书籍详情 | Book details |
| 09-organize-compare.png | **TXT 目录 AI 整理：整理前后对比（主推图）** | **AI TOC cleanup: before / after (hero image)** |
| 10-organize-before.png | 整理前：72 章，漏识别的回合并进上一章 | Before: 72 chapters, missed headings merged |
| 11-organize-after.png | 整理后：101 章 | After: 101 chapters |
| 12-organize-review.png | 管理员审核：原目录与整理版逐行对照 | Admin review: side-by-side diff |
