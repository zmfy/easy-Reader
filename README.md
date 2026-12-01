# easyReader

NAS 自托管小说阅读平台，单容器部署。把书库目录挂进来，扫描入库，就能在浏览器里阅读、听书，并用 AI 补全书籍信息；也可以用 KOReader、静读天下等阅读 App 通过 OPDS 连接书库。

- 官网：<https://easyreader.ucool.uk/>
- 部署教程（绿联、群晖、威联通、飞牛等）：<https://easyreader.ucool.uk/guides>
- 更新日志：<https://easyreader.ucool.uk/changelog>
- Docker 镜像：[`dls7788/easy-reader`](https://hub.docker.com/r/dls7788/easy-reader)（amd64 / arm64）

![阅读器](https://easyreader.ucool.uk/screenshots/reader.png)

---

## 功能特性

### 阅读

- **多格式**：TXT / EPUB / PDF / UMD，插件化架构可扩展
- **大文件优化**：TXT 流式扫描建立章节字节索引，按需读取单章，万章大书秒开
- **外观可调**：10 种阅读主题（默认「靛青」）、10 种中文字体，字号、行距、字间距、页宽均可调，滚动 / 瀑布流两种浏览模式
- **目录面板**：目录、书签、笔记分 Tab，当前章节高亮，已读过的章节标题显示为浅灰
- **进度同步**：按用户记录章节、段落与滚动位置，换设备打开自动还原
- **TXT 目录 AI 整理**：读者在目录抽屉里请 AI 重排 TXT 目录，AI 只看疑似标题行、正文不外发，生成的整理版 EPUB 与原文逐字校验，管理员并排审核后决定保留哪一本，阅读进度和书签自动迁移；AI 通览全书统一分卷，不满意可一键恢复原书
- **书签**：按章节添加带备注的书签，每本书自动保留最近 10 个
- **划线与批注**：选中正文即可划线、写批注，点已有划线可编辑或删除；目录面板的「笔记」Tab 按章列出，点击跳回原文（PDF 不支持）
- **学习导图**：把整本书的目录、划线和知识点画成一张导图，可缩放、折叠、手动添加和编辑节点，点节点跳回原文，导出 PNG 图片或 Markdown 大纲；入口在书籍详情页「学习导图」和阅读器工具栏
- **阅读 App（OPDS）**：手机、iPad、墨水屏上的阅读 App（KOReader、KyBook、Yomu、静读天下等）可以连接书库浏览、搜索、下载；TXT / UMD 自动转成带目录的 EPUB

### 听书

- 朗读当前章节并自动续读下一章，语速 0.8× ~ 2×，可定时停止（15 / 30 / 60 分钟或本章读完）
- 配置 MiniMax 语音合成后使用 AI 语音；**未配置时自动降级为浏览器内置语音**，开箱即用
- 合成结果按文本缓存，同一段重听不再计费

### AI 辅助

- **前情提要 / 问书**：只读取你当前阅读位置之前的内容，不会剧透
- **TXT 目录 AI 整理**：目录识别不准的 TXT，可以请 AI 重新整理成 部 → 卷 → 章；正文不发给 AI、一个字不改，管理员审核后生效，阅读进度和书签自动迁移
- **AI 填充**：自动识别书名、作者、简介、分类，先预览再决定是否应用；支持整库批量填充与失败重试
- **3 家服务商**：DeepSeek / MiniMax / Ollama（本地模型）

### 书库管理（管理员）

- **扫描审核**：扫描结果先进入待审核批次，逐条确认后才写入书库；上一批未处理完不允许发起新扫描
- **判重与纠错**：文件指纹判重、乱码检测，可疑书籍集中在「问题书籍」页处理
- **人工覆盖**：把误判的判重 / 系列归类固化下来，后续扫描不再重复犯同样的错
- **系列归类**、**章节规范化**、**审计日志**
- **用户管理**：邀请码注册（复制链接或 SMTP 发信）、角色与密码管理

---

## 快速启动

### 方式一：使用 Docker Hub 镜像（推荐）

不需要下载源码，NAS 上一条命令即可：

```bash
docker run -d --name easy-reader --restart unless-stopped \
  -p 8080:3000 \
  -v /volume1/books:/app/books \
  -v /volume1/docker/easy-reader:/app/data \
  dls7788/easy-reader:latest
```

把两个路径换成你 NAS 上的书库目录和数据目录，然后访问 `http://你的NAS地址:8080`。docker compose 写法、HTTPS 端口等见 [Docker Hub 说明](https://hub.docker.com/r/dls7788/easy-reader)；各品牌 NAS 的图文步骤见官网[部署教程](https://easyreader.ucool.uk/guides)。

### 方式二：从源码构建

#### 1. 克隆项目

```bash
git clone https://github.com/zmfy/easy-Reader.git
cd easy-Reader
```

#### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env，至少修改 JWT_SECRET
```

#### 3. 准备书库目录

```bash
mkdir -p books data
# 把 .txt / .epub / .pdf / .umd 文件放进 books/
# 或修改 docker-compose.yml 的 volumes，直接挂载 NAS 上的书库路径
```

#### 4. 启动

```bash
docker compose up -d --build
```

首次构建约 3-5 分钟（需编译 C++ 原生模块），之后重建大部分层会命中缓存。

构建默认使用官方源。国内网络拉取慢时，在 `.env` 里设置 `NODE_IMAGE`、`NPM_REGISTRY`、`DEBIAN_MIRROR` 改用国内源（`.env.example` 里已写好 DaoCloud、npmmirror、阿里云，复制为 `.env` 即可；海外部署删掉这三行）。

访问 **http://localhost:8080**

### 默认管理员账户

| 用户名 | 密码 |
|---|---|
| `admin` | `admin123` |

首次用默认密码登录后必须先修改密码，改完才能使用其他功能（API 客户端同样如此）。之后所有用户都可以在侧栏「修改密码」中自己改密码。

### 版本与升级

每个版本的变化见 [CHANGELOG.md](CHANGELOG.md) 和 [GitHub Releases](https://github.com/zmfy/easy-Reader/releases)。Docker Hub 镜像 `dls7788/easy-reader` 提供这些 tag：

| tag | 内容 |
|---|---|
| `latest` | 最新发布的正式版本 |
| `1.0.0`、`1.0` 等 | 固定版本 / 固定次版本（只接收修订更新） |
| `edge` | `main` 分支最新代码，尝鲜用，可能不稳定 |

学习版（看书 + 学习，`study` 分支）使用独立的镜像仓库 `dls7788/easy-learner`，tag 规则与上面相同（`latest`、`X.Y.Z`、`X.Y`、`edge`，`edge` 对应 `study` 分支）；学习版按 `study-vX.Y.Z` 这样的 git tag 发版，版本记录在 CHANGELOG 的 `X.Y.Z-study` 一节；看书版没有新版本时，学习版自己的更新用第 4 位修订号（`study-v1.1.1.1`、镜像 `1.1.1.1`）。Docker Hub 上的说明见 [DOCKERHUB-study.md](DOCKERHUB-study.md)。

镜像支持 x86_64（amd64）和 ARM64（aarch64）两种架构，拉取时自动选择；ARM64 从 1.1.1 之后发布的版本（及 `edge`）开始提供。

升级：`docker pull dls7788/easy-reader:latest` 后重建容器即可，书库和 `data` 目录中的数据会自动迁移。学习版改为拉取 `dls7788/easy-learner:latest`。

---

## 使用指南

### 导入书籍

1. 以管理员登录，进入**书库**页，点击右上角的「扫描导入」。扫描在后台异步执行，可随时查看进度或取消。
2. 扫描完成后生成一个**待审核批次**。进入「扫描批次」逐条核对识别出的书名、作者、判重与系列归类，需要时直接修改。
3. 确认无误后点「应用」，这一批才真正写入书库。
4. 被判定为重复或乱码的文件不会入库，集中在「问题书籍」页处理。若是误判，处理时可登记为**人工覆盖**，下次扫描不会再误判同一本。

### 补全书籍信息

先在设置页的「AI 插件设置」里配置好服务商和 API Key，然后：

- **单本**：书籍详情页点「AI 填充」，弹窗里预览 AI 给出的结果，满意再应用。
- **整库**：书库页点「批量 AI 填充」。已填充过的书会自动跳过以节省 token，失败的可单独重置后重试。

### 阅读

进入阅读器后，顶栏与左侧工具栏都有图标按钮：列表图标打开目录面板（目录 / 书签 / 笔记分 Tab），齿轮图标打开阅读设置，可调主题、字体、字号、行距、字间距、页宽与浏览模式。阅读进度自动保存，换台设备登录同一账号即可接着读。

### 安装到桌面

通过 **HTTPS** 访问时（例如 DDNS + 证书、反向代理），可以把简单书房装到手机或电脑桌面，像 App 一样全屏打开，并直接回到上次读的书：

- 安卓 / 电脑上的 Chrome、Edge：侧栏「⋯」菜单 →「安装到桌面」。
- iPhone / iPad：用 Safari 打开，点底部的分享按钮 →「添加到主屏幕」。
- 桌面图标下的名字取「设置」里的网站名称；iPhone 在添加时就固定了名字，改名后需删除重新添加。
- 用 `http://局域网IP` 访问时浏览器不允许安装，其余功能照常使用。

### 在阅读 App 里读（OPDS）

想在 KOReader（墨水屏、安卓）、KyBook / Yomu（iPhone、iPad）、静读天下（安卓）等阅读 App 里看书：

1. 侧栏「⋯」菜单 →「阅读 App（OPDS）」，输入登录密码后点「开通」，记下显示的 **OPDS 密码**（只显示一次，忘了可以重置）。
2. 在 App 里添加「OPDS 书目 / 目录」，地址填页面上显示的 `https://你的域名/opds`，用户名是你的用户名，密码填 OPDS 密码（不是登录密码）。
3. 之后就能在 App 里按最新入库、最近在读、我的书架、分类、作者、系列浏览和搜索，把书下载到设备上。

EPUB、PDF 下载原文件；TXT 和 UMD 会转成带目录、UTF-8 编码的 EPUB（第一次下载某本书时稍慢），TXT 也可以下载原文。修改登录密码不影响 OPDS 密码；管理员重置你的登录密码时它会作废。管理员可在「设置 → 用户管理」查看谁开通了 OPDS 并替用户关闭。外网访问请使用 HTTPS，HTTP 下密码是明文传输的。详细步骤见官网[《简单书房 OPDS 设置教程》](https://easyreader.ucool.uk/guides/opds-setup)，各系统用什么 App 见[《NAS 书库配什么看书软件》](https://easyreader.ucool.uk/guides/reader-apps)。

### 听书

点耳机图标开始朗读，从当前阅读位置所在段落起，读完自动进入下一章。底部会出现播放条，可调语速与定时停止，锁屏或切到后台也会继续播放。

默认使用浏览器内置语音，无需任何配置。想要更自然的 AI 语音，在设置页的「AI 插件设置 → MiniMax」里填入 API Key 并打开听书开关，按钮上会出现 `AI` 角标 —— 这个开关独立于当前选中的 AI 插件，两者互不影响。

### AI 前情提要与问书

侧边工具栏有「前情提要」和「问书」两个按钮（鼠标悬停可见名称），前者快速回顾剧情，后者可就剧情、人物提问。两者都只会读取你当前位置之前的内容，不会剧透后文。

### TXT 目录 AI 整理

网上下载的 TXT 常有目录不准的问题：章节标题夹着网站水印、同一章写两遍、正文里夹着另一套编号、分卷只靠书名前缀表示等。在阅读页的目录抽屉底部点「目录不对？让 AI 整理」，AI 只判断哪些行是标题（正文不会发给 AI），生成一本 EPUB 整理版并与原文逐字校验。管理员在审核页对比原版和整理版目录，选择保留哪一本；保留整理版时，阅读进度、书签、书架和阅读历史会迁移过去。整理比较慢，两三千章的长篇约需 30～60 分钟，在后台进行。管理员可以在设置里关闭读者发起整理；普通读者每天最多 3 次。

逐批判断完章节后，AI 会再通览全书目录统一定卷：只在卷末写「第一卷（完）」、作者写错卷号、靠书名前缀换卷的书也能分对，卷标题统一为「第三卷 云南虫谷」的格式。原文后半部分没有卷标记的书，AI 可以按它对这本书的了解补全分卷，但每一卷都要和原文核对上才采用，对不上就只按原文分卷；在 设置 → AI 设置 选 MiniMax 并打开「联网搜索」后，还会联网查这本书的分卷（很费额度，每次约上百万 token、耗时数分钟，默认关闭）。有分卷的书可以在目录抽屉里切换「按卷 / 只看章节」，设置按书保存，换设备也一样。对整理结果不满意时，管理员可以在整理版的书籍详情页点「恢复原书」：原 TXT 恢复显示，阅读进度、书签、书架和阅读历史迁回原书，整理版删除，原文件不变（审核时选了删除原书记录或文件的无法恢复）。

### 使用自己的证书开启 HTTPS

简单书房可以直接用**你自己的证书**提供 HTTPS（例如从外网通过 DDNS 访问时）。本程序**不申请、不续签证书**，证书需要你自己准备（免费的 Let's Encrypt、购买的证书、NAS 或其他工具签发的都可以）。

1. **开启**：在「设置 → 系统 → HTTPS 证书」打开「启用 HTTPS」开关（默认关闭；只有需要在手机上安装到桌面或从外网用 HTTPS 访问时才需要）。关闭时不提供 HTTPS，已有的证书文件会保留。
2. **端口**：`docker-compose.yml` 默认已映射 `8443:3443`（容器内 HTTPS 端口由 `HTTPS_PORT` 设置，默认 3443）。没有证书时这个端口不会监听，不影响使用。
3. **放入证书**（两种方式任选）：
   - 把证书链 `fullchain.pem` 和私钥 `privkey.pem` 放进数据目录的 `certs/` 文件夹（容器内 `/app/data/certs/`）。文件被替换后约 1 分钟内自动生效，不用重启——可以让你的续签工具（acme.sh、Lucky 等）直接把新证书写到这里，实现全自动续签。
   - 或者在「设置 → 系统 → HTTPS 证书」里上传（选择文件或粘贴文本），校验通过后立即生效。
4. **从外网访问**：路由器把外部端口（例如 8443）转发到 NAS 的 8443；用 DDNS 时，Cloudflare 上那条解析记录要是**灰色云朵（仅 DNS）**。然后用 `https://你的域名:8443` 访问。

说明：

- 局域网仍可以用原来的 `http://NAS地址:8080` 访问；本程序不会把 HTTP 强制跳转到 HTTPS。
- 证书到期前 14 天起，设置页和侧栏铃铛会提醒管理员；证书过期后仍会继续使用，但浏览器会提示证书已过期，请及时更换。
- 新证书有问题（无法解析、与私钥不匹配）时继续使用上一张可用证书，设置页会显示原因。

### 自己开发客户端（API）

网页版的全部读者功能都可以通过 JSON API 使用，可以据此开发手机 / 桌面阅读 App。接口文档见 [`docs/api.md`](docs/api.md)，部署后也可以在 `http://<服务器地址>/api/docs` 在线查看。第三方客户端请使用带版本的 `/api/v1`。

---

## 环境变量

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `JWT_SECRET` | 是 | — | JWT 签名密钥，生产环境必须改成随机字符串 |
| `PORT` | 否 | `3000` | 容器内监听端口（对外映射见 `docker-compose.yml`） |
| `BOOKS_DIR` | 否 | `/app/books` | 书库目录（容器内路径） |
| `DATA_DIR` | 否 | `/app/data` | 数据库目录（容器内路径） |
| `HTTPS_PORT` | 否 | `3443` | HTTPS 端口（容器内）。设置页打开「启用 HTTPS」且 `DATA_DIR/certs/` 里有可用证书时才监听，见[使用自己的证书开启 HTTPS](#使用自己的证书开启-https) |
| `TRUST_PROXY` | 否 | — | 经反向代理（Nginx、Caddy、群晖反代等）访问时设置，一层代理填 `1`。不设置时所有访问者都被当作代理的 IP，登录限流会互相影响；直接暴露端口时不要设置 |
| `CORS_ORIGINS` | 否 | — | 允许跨域访问 API 的网页来源，逗号分隔（如 `https://reader.example.com`）；只有运行在其他网址上的网页客户端需要，原生 App 不需要 |
| `UPDATE_CHECK` | 否 | 开启 | 设为 `off` 关闭更新检查（不再访问外网）；默认每天检查一次，有新版本或需调整设置时，在侧栏铃铛提醒管理员；可在设置页关闭「系统提醒」 |
| `USAGE_STATS` | 否 | 开启 | 设为 `off` 关闭匿名使用统计；也可在设置页「更新说明 → 匿名使用统计」关闭。说明见下方[隐私说明](#隐私说明) |
| `UPDATE_CHANGELOG_URL` | 否 | 官方仓库（GitHub，失败回退 jsDelivr） | 自定义更新来源：一个可访问的 CHANGELOG.md 地址，用于自建镜像等场景 |
| `CHANGELOG_PATH` | 否 | `/app/CHANGELOG.md` | 本站 CHANGELOG 文件路径，用于判断当前版本；一般不用改 |
| `NODE_IMAGE` | 否 | `node:22-slim` | 构建用基础镜像；国内可填 `docker.m.daocloud.io/library/node:22-slim` |
| `NPM_REGISTRY` | 否 | `https://registry.npmjs.org` | 构建时的 npm 源；国内可填 `https://registry.npmmirror.com` |
| `DEBIAN_MIRROR` | 否 | —（官方 `deb.debian.org`） | 构建时的 apt 源；国内可填 `http://mirrors.aliyun.com` |

NAS 上的实际路径在 `docker-compose.yml` 的 `volumes` 里配置：

```yaml
volumes:
  - /your/nas/books:/app/books
  - ./data:/app/data
```

---

## 隐私说明

书、阅读进度、笔记和账号都只保存在你自己的设备上。easy-Reader 只会在以下情况访问外网：

- **更新检查**（每天一次）：从 GitHub / jsDelivr 读取公开的 CHANGELOG，判断有没有新版本。
- **匿名使用统计**（随更新检查每天一次）：向官网 `easyreader.ucool.uk` 发送 4 项信息——随机生成的实例 ID、版本线（看书版 / 学习版）、版本号、CPU 架构，用于了解大约有多少台在运行、该优先支持哪些版本和架构。不含书名、账号、阅读记录等任何内容，官网也不记录来源 IP。可在设置页关闭，或设置环境变量 `USAGE_STATS=off`。
- **AI 功能**：只在你配置并使用 AI 时，向你选择的服务商发送相关内容。

关闭「系统提醒」（或设置 `UPDATE_CHECK=off`）后，更新检查和使用统计都不会再访问外网。

## AI 服务商

在设置页的「AI 插件设置」中选择服务商并填写 API Key：

| 插件 | 服务商 | 接口地址 | 地址可改 |
|---|---|---|---|
| DeepSeek | 深度求索 | `https://api.deepseek.com/v1` | ✅ |
| Ollama | 本地模型 | `http://localhost:11434` | ✅ |
| MiniMax | MiniMax | `https://api.minimax.cn/v1` | ❌ 固定 |

DeepSeek 和 Ollama 可以在设置里填自定义 Base URL；MiniMax 的地址写死在代码里，只需填 API Key 和模型。

> **Ollama 用户**：容器内访问宿主机上的 Ollama，Base URL 填 `http://host.docker.internal:11434`（`docker-compose.yml` 已配好 `extra_hosts`）。
>
> **听书**：使用 MiniMax 的语音合成接口，在 MiniMax 插件设置里单独开关，与元信息填充用哪家服务商无关。

---

## 技术栈

单容器运行，**不依赖任何外部数据库或中间件**——数据全部存在 `DATA_DIR` 下的 SQLite 文件里，备份直接拷目录即可。

- 前端：Vue 3 + Vite + TypeScript + Element Plus
- 后端：Node.js 22 + Express + TypeScript，同时托管 API 与前端静态文件
- 数据库：SQLite（better-sqlite3）

---

## 开发

目录结构、API 列表、本地开发与测试见 [docs/development.md](docs/development.md)。

---

## 许可证

本学习版整体以 [AGPL-3.0](LICENSE) 发布。其中源自看书版（main 分支）的代码最初依 MIT 许可证授权，其版权与许可声明见 [NOTICE](NOTICE)。
