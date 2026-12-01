# 外部书源（OPDS 客户端）— 设计

日期：2026-12-01　基于 main `52b4f4b`（v1.9.2 之后）

## 1. 意图

easyReader 现在是 OPDS **服务端**（`/opds`，给 KOReader 等 App 用）。用户想让它也能当 **客户端**：管理员添加别处的 OPDS 书库（家里另一台 easyReader、NAS 上的 Calibre / Calibre-web、公版书目录等），在 easyReader 里像逛书库一样浏览、搜索，选中一本或多本「保存到书库」，文件下载进 `books` 目录并直接入库，书库里能看出这本书是从哪个书源导入的。

法律边界（用户 12-01 讨论后确定）：只做「标准协议客户端」，书源由管理员自己添加，程序不内置、不推荐任何书源，不做网页抓取规则引擎，不碰付费 / 借阅 / DRM 内容。

## 2. 目标 / 非目标 / 反目标

**目标**
- 左侧菜单新增「外部书源」（仅管理员可见、可用）。
- 书源管理：添加 / 编辑 / 删除 / 测试连接；支持无认证与 HTTP Basic 认证。
- 浏览：按 OPDS 导航层级逐层进入，路径导航可返回；书目以封面网格展示（同书库样式）；分页；书源支持 OpenSearch 时显示搜索框。
- 已在书库的书标「已在书库」，不可选。
- 单本或多选「保存到书库」：后台下载 + 直接入库（用 OPDS 自带的书名 / 作者 / 简介 / 封面），页面显示进度和每本结果。
- 文件存到 `books/外部书源/<书源名>/`。
- 书带「来源」标记：书库筛选加「来源」，书籍详情页显示「导入自：<书源名>」。原有分类照常保留。

**非目标**（本期不做）
- 普通读者使用（只给管理员，用户定）。
- 下载后走扫描审核（方案 B，用户选了直接入库 A）；入库后自动 AI 补全（方案 C，以后需要再加勾选）。
- OPDS 2.0（JSON）——Calibre、Calibre-web、easyReader、古登堡计划、Standard Ebooks 都提供 OPDS 1.x Atom；2.0 以后再说。
- MOBI / AZW3 等格式转换；订阅、自动同步书源更新。

**反目标**（出现就算失败）
- 程序里内置、预置或推荐任何具体书源（包括「填入示例」按钮）。具体书源只出现在官网指南里作为操作示例（古登堡计划）。
- 下载 `buy` / `borrow` / `subscribe` / `sample` 类链接，或任何 DRM 格式。
- 浏览器直接拿到书源密码，或代理把书源密码发给书源以外的主机。
- 导入的书在下一次扫描时被当成新书或变化的书重新处理。

## 3. 方案（已选）

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A 直接入库（用户选定）** | 下载后按扫描同样的方式读文件（编码 / 指纹 / 健康检查），再用 OPDS 书目信息直接写入 `books` | 挑完即可读；OPDS 信息通常比 AI 准且不花额度；需新写「单本入库」，但读文件部分复用扫描代码 |
| B 走扫描审核 | 下载到目录后扫描，生成审核批次 | 管理员挑过一遍还要再审；OPDS 信息用不上，还要花 AI 额度 |
| C = A + 可选 AI 补全 | 保存时勾选「入库后 AI 补全」 | 多一个选项；缺分类的书多了再加 |

浏览必须由后端代理（浏览器直连会被跨域挡，密码也不能下发到浏览器），只有这一种做法。

## 4. 设计

### 4.1 数据

- 新表 `opds_sources`：`id`、`name`（唯一）、`url`（根目录地址）、`username`、`password`、`created_at`、`updated_at`。密码与 AI 的 API Key 一样存在 SQLite 里（项目现有做法），**任何接口都不返回密码**，只返回 `has_password`；编辑时密码留空表示不改。
- `books` 新增两列（`db.ts` 现有的内联迁移方式）：`import_source_id TEXT NULL`、`import_source_name TEXT NULL`。存名称快照，书源删了以后书上仍显示当时的名字。本地扫描进来的书两列都是 NULL。

### 4.2 后端接口（全部 `authMiddleware + adminMiddleware`，前缀 `/api/opds-sources`）

| 接口 | 作用 |
|---|---|
| `GET /` · `POST /` · `PUT /:id` · `DELETE /:id` | 书源增删改查（删除书源不删已导入的书） |
| `POST /:id/test` | 取一次根目录，返回成功 / 失败原因（认证失败、不是 OPDS、连不上、超时） |
| `GET /:id/feed?url=` | 取一页 feed（`url` 省略 = 根目录），返回解析后的 JSON（见 4.3） |
| `GET /:id/search?q=&url=` | 按书源 OpenSearch 模板搜索，返回同 feed 的 JSON |
| `GET /:id/image?url=` | 代理封面 / 缩略图（书源可能要认证，且可能是 http） |
| `POST /:id/import` | 提交要保存的书（4.5），返回任务 id |
| `GET /import-jobs/:jobId` | 任务进度与每本结果 |

代理规则：
- 只允许 `http` / `https`；相对地址按所在 feed 的地址解析。
- **认证头只发给与书源根地址同源（协议 + 主机 + 端口）的请求**；别的主机不带认证（有的目录把下载放在别的域名）。
- 不拦内网地址：书源本来就常在局域网（NAS 上的 Calibre）。接口只有管理员能用，地址也是管理员自己填的。
- 超时：feed / 图片 15 秒，下载 10 分钟；单文件上限 500MB；feed 响应上限 10MB。跟随重定向最多 5 次，重定向到别的主机时去掉认证头。

### 4.3 Feed 解析

用已有依赖 `jsdom` 按 XML 解析 Atom（不新增依赖）。输出：

```ts
interface FeedView {
  title: string
  entries: Array<NavEntry | BookEntry>
  next?: string; prev?: string        // rel="next" / "previous"
  searchable: boolean                 // 有 rel="search" 的 OpenSearch 描述
}
interface NavEntry { kind: 'nav'; title: string; href: string; summary?: string }
interface BookEntry {
  kind: 'book'; id: string; title: string; authors: string[]; summary?: string
  categories: string[]; cover?: string; thumbnail?: string
  download?: { href: string; format: 'epub' | 'txt' | 'pdf' | 'umd' }   // 选中的那个
  unsupported?: string               // 没有可用下载时的原因，如「只有 MOBI」「需要购买」
  inLibrary?: { bookId: string }     // 已在书库
}
```

- 条目有 `rel="http://opds-spec.org/acquisition"` 或 `…/acquisition/open-access` 的链接才算书；只看这两种 rel，`buy` / `borrow` / `subscribe` / `sample` / `indirect` 一律忽略（反目标）。
- 格式按 MIME 类型判断，优先级 EPUB > TXT > PDF > UMD；只有不支持格式时给 `unsupported`，前端显示但不可选。
- 其余带 `type` 含 `profile=opds-catalog` 的链接视为导航。
- 「已在书库」：书名去首尾空白、作者任一匹配（书库里作者为空时只比书名），只比 `status` 正常、非整理版的书。显示用，最终以下载后的指纹判断为准（4.5）。
- 「书库里有同名书」（用户定，12-01）：用扫描去重同样的规则（`dedup-grouper` 的书名归一化相同，或作者相同且书名相近）判断，卡片上提示但**仍可选**。导入后若下次扫描判为疑似重复，照常生成审核项由管理员决定，不写「不是重复」判定。

### 4.4 前端

- 路由 `/opds-sources`（`meta.roles: ['admin']`），`DefaultLayout.vue` 菜单在「历史」后、「设置」前加「外部书源」（Tabler 图标），仅管理员显示。
- 页面：顶部书源下拉 + 「添加书源」+ 搜索框（`searchable` 时）；路径导航（首页 › … ，记录逐层进入的 feed 地址）；导航条目显示为列表行，书目显示为封面网格（复用书库卡片样式，封面走 `image` 代理，失败显示默认封面）；卡片左上角勾选框；底部浮动条「已选 N 本 [保存到书库]」；点卡片看详情（简介、格式、作者）并可单本保存。
- 书源编辑弹窗：名称、地址、用户名、密码（占位「已保存，留空不改」）、「测试连接」。
- **不放任何示例或预置书源**（用户定，12-01）。没有书源时的空状态和添加弹窗里写明理由并指向官网指南，文案大意：「简单书房不内置、也不推荐书源：书的版权各国规定不同，是否有权下载由你自己判断。请只添加你有权使用的书源。怎么添加，可以看《外部书源设置教程》（以古登堡计划为例）。」链接用现有 `GuideLink` / `utils/links.ts` 的 `GUIDES` 机制，新增 `opdsSources` 一项。
- 保存后显示进度（已完成 / 总数）和每本结果：已入库（可点进详情）、已在书库、失败 + 原因。
- 书库页筛选加「来源」：全部 / 本地 / 各书源名（来自 `import_source_name` 去重）。书籍详情页书目信息里加一行「导入自：<书源名>」。
- **来源只给管理员看**（我的决定：书源名是管理员起的，可能带私人信息）：书库列表 / 详情接口对读者不返回 `import_source_*`，来源选项接口仅管理员，前端按角色显示。
- 窄屏（PWA）：网格自适应列数，底部操作条不遮挡内容，弹窗全屏（同其他弹窗 `isNarrow` 做法）。

### 4.5 导入（后台任务）

- 同一时间只跑一个导入任务（再提交返回 409 + 当前任务 id），任务内 2 本并发。任务状态存内存（同扫描任务的做法），服务重启后任务丢失但已入库的书不受影响；启动时清理 `books/外部书源/**/*.part`。
- 每本的步骤：
  1. 文件名：`<书名> 作者：<作者>.<扩展名>`（与 `extractAuthorFromName` 的约定一致），去掉文件名非法字符；目录 `books/外部书源/<书源名>/`（书源名同样清洗）；重名时加「 (2)」。
  2. 下载到同目录 `.part` 临时文件 → 完成后改名。
  3. 读文件：复用扫描 `processFile` 的处理（TXT 编码检测与修复、`computeFingerprint`、健康检查），把这段抽成扫描和导入共用的函数，扫描行为不变。乱码 / 损坏 → 删掉文件，记失败原因。
  4. 指纹与书库里某本书相同 → 删掉文件，记「已在书库」并给出那本书。
  5. 写 `books`：书名、作者（多作者用「、」连接）、简介（OPDS `summary`/`content` 去 HTML 成纯文本）、分类（OPDS `category` 与现有分类树完全匹配才填，否则留空）。**书名 / 作者 / 简介中 OPDS 给了值的，记为已锁定字段（`manually_edited_fields`，与手动修改同一机制）**；`ai_fill_version` 留空，导入的书照常参加管理员手动发起的批量 AI 补全，AI 只补空着的分类和封面（用户定，12-01）。另写入 `import_source_id/name`，以及扫描写入的全部文件字段（`file_size`、`file_mtime`、`fingerprint`、`first_chapter_hash`、`chapter_count`、`encoding_detected`、`fingerprint_version`、`health_check_version`），保证下次扫描把它当成「没变化的已入库书」跳过。
  6. 封面（我的决定）：OPDS 有封面就下载（同源带认证）存为 `/covers/…`（`saveCoverFile`）；没有或失败时 `cover_url` 留空，和扫描入库一致（扫描入库本来就不写封面，前端显示占位；以后 AI 补全会补）。不生成默认封面文件，以免挡住 AI 补全换封面。
- 写审计日志（现有 `audit-log`）：谁、从哪个书源、导入了几本。

### 4.6 文档

- README / DOCKERHUB / 官网首页：新增「外部书源」一段，写明只支持 OPDS 1.x 标准目录、只给管理员、程序不内置书源及理由、请只添加有权使用的书源；可连接的类型只提「另一台简单书房、Calibre / Calibre-web、公版书目录」，不给第三方网址，指向官网指南。
- **官网新指南** `guides/opds-sources`《外部书源设置教程》（`easyReader-site/frontend/src/content/guides/` + `guides.ts`）：以古登堡计划为例走一遍（地址 `https://www.gutenberg.org/ebooks.opds/`、添加、浏览、搜索、多选保存、书库按来源筛选），再讲连另一台简单书房（OPDS 密码见 opds-setup 指南）和 Calibre-web。写明：古登堡的书是美国公版，在中国等地个别作品可能仍受保护；古登堡不欢迎批量抓取，请正常浏览、按需下载。古登堡以英文书为主。写指南前实际访问一次核对地址和截图（12-01 自动访问被古登堡 503 拒绝过，需用浏览器手动确认）。
- `docs/api.md` 补 `/api/opds-sources` 接口（官网 API 文档同步）。
- 学习版合并时无特殊处理（不涉及划线 / 导图）。

## 5. 验证

- 解析：用 easyReader 自己的 OPDS 输出、Calibre(-web) 样例、古登堡式 open-access 样例做 fixture；覆盖导航 / 书目 / 分页 / 搜索 / 只有 MOBI / buy 链接被忽略。
- 代理：认证头只发同源、跨主机重定向去掉认证头、超时、大小上限。
- 导入：本地起一个测试 HTTP 服务端到端跑：入库字段齐全、OPDS 给值的字段已锁定、导入后跑一次扫描不改这本书（与书库无同名书时也不产生审核项）、指纹重复删文件、乱码删文件、重名加序号、`.part` 清理。
- 权限：读者调所有接口 403；菜单读者不可见。
- 实测：本地容器连另一台 easyReader（或同一台自己的 `/opds`）完整走一遍浏览 → 多选 → 保存 → 书库筛选「来源」。

## 6. 留给实现者

- 文件拆分（建议 `services/opds-client/{fetch,parse,import}.ts` + `routes/opds-sources.ts`）、JSON 字段命名细节、前端组件拆分。
- 导航条目在网格页里的具体样式、分页用「加载更多」还是上下页。
- OpenSearch 描述文档的缓存方式。
