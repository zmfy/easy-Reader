# 代码优化 — P0 修复

- [x] 1. JWT 区分 access/refresh（`type` claim），authMiddleware 以 DB 为准校验用户存在与角色，refresh 时校验用户
- [x] 2. `GET /api/settings` 加 adminMiddleware，并过滤掉 `reader_prefs_*`
- [x] 3. 删除用户时的"不能删除自己"校验改用 `req.user.userId`
- [x] 4. 移除封面抓取的调试 JSON 写入（会被 `/covers` 公开访问）
- [x] 5.（更正：章节模式已有实现，仅修复瀑布流模式） 实现阅读器 `jumpToBookmark`（章节模式 + 瀑布流模式，瀑布流书签存章节内相对位置）
- [x] 6. ai-manager 注册 qwen / openai / claude / ollama 插件
- [x] 验证：后端 `tsc` 编译、前端 `vue-tsc`、启动后端用 curl 验证鉴权行为

# 更新说明改版

- [x] 更新说明改为数据驱动，按「修改时间：标题」分组，点击标题展开/收起，最多显示最近 5 次，默认展开最新一次
- [x] 写入 2026-11-03 本次 P0 修复内容；开发计划移除已完成的"瀑布流书签定位"
- [x] 修复未定义的 `--border-color` 变量（改用 `--card-border`），标签统一宽度
- [x] 验证：vue-tsc 通过；浏览器实测展开/收起、截图确认样式

# P1 修复（合并 origin/main 后重新核对）

- [x] #7 扫描卡顿 — 远端已重写为扫描任务 + 并发保护，跳过
- [x] #8 AI 填充读整个 TXT：parser-txt 导出 `readTxtPreview`（只读开头、按检测编码解码），library.ts / ai-batch-fill.ts 共用
- [x] #9 插件缓存：加 LRU 上限 + 同书并发加载去重
- [x] #10 原生 PDF 模式 `/chapters` 跳过 pdf-parse 全量解析
- [x] #11 无章节 TXT 分段边界对齐到行首，避免截断多字节字符
- [x] #12 扫描清理已删除文件、删除用户时同步清理 shelf / progress / bookmarks / reader_prefs
- [x] #13 邀请码改用 crypto 生成（注册并发抢用不成立：处理函数全同步，未加事务）
- [x] #14 reader-prefs 校验：必须是对象、限制大小
- [x] 验证：新增单测（#8 #9 #11 #13），jest 全绿、tsc、开发服务实测
- [x] 更新说明 11-03 补充本轮 P1 条目

# P2 修复

- [x] #15 Element Plus 按需引入（unplugin-vue-components），去掉全局注册全部图标；首屏 JS 1186KB → 160KB（gzip 382 → 61KB）
- [x] #17 瀑布流滚动 rAF 节流；最多保留 8 章 DOM，移除顶部章节时按锚点补偿滚动（逐帧验证无可见跳动）
- [x] #18 TXT/PDF/UMD 段落 HTML 转义；指纹计算还原转义；FINGERPRINT_VERSION 1→2（同时覆盖 P1 #11 分段变化），旧数据回填改为 legacy v1
- [x] #19 移除未使用依赖 multer / node-fetch / winston / @types/multer
- [x] #21 README / CLAUDE.md 令牌有效期改为 2h；CLAUDE.md 修正 AI 插件注册说明
- [x] #16 章节模式记住章内位置 — 用户确认要做（见下方 #16 小节）
- [x] #22 默认管理员密码 admin123 — 用户决定保持现状，不修改
- [x] #20 测试 — 已补至 23 suites / 179 tests，跳过
- [x] 验证：jest 全绿、前后端 tsc、Chrome 遍历全部路由无组件解析警告、瀑布流 8 章上限与无跳动

# #16 章节模式记住章内阅读位置

- [x] 后端：reading_progress 新增 paragraph_index / paragraph_offset；进度接口读写锚点
- [x] 前端保存：按「段落序号 + 段内比例」锚点保存；延迟保存绑定章节号、加载/恢复中忽略滚动；切后台/关闭页面立即保存
- [x] 前端恢复：等字体加载后定位，3 秒内随内容尺寸变化重定位，用户主动滚动即停止
- [x] 验证：Chrome 实测 中途退出恢复 / 改字号后恢复 / 切章后恢复到新章首 / 关闭标签页后恢复

# 二次审查 · 高优先级第一批

- [x] 问题书籍页「仅删书库记录」实际删除磁盘文件 → 后端 DELETE 新增 keep_file（file-deleter keepFiles，审计 delete_book_record）；前端抽出 useBookDelete 共用 409 处理，移除契约不符的 libraryApi.remove
- [x] 子目录读取失败导致误删书籍及用户数据 → collectFiles 返回 unreadableDirs，findOrphanBookIds 跳过其下书籍
- [x] 扫描审核「修改后再接受」清空修改 → PATCH 未带 payload 时 COALESCE 保留 admin_payload
- [x] 验证：新增 6 个测试（25 suites / 185 tests）、tsc、API 实测、Chrome 实测问题书籍页

# 二次审查 · 高优先级第二批

- [x] #4 编码修复：原子写入（临时文件 + rename），改写后用新的 size/mtime 入库
- [x] #5 任意文件登记/读取：批次入库与 /raw 读取校验路径位于 BOOKS_DIR 内
- [x] #6 改密码/登出后旧令牌失效：users.token_version，令牌携带版本号
- [x] 依赖：仅做兼容升级（npm audit fix，不含破坏性大版本）
- [x] 验证：单测 + tsc + 开发服务实测

# 二次审查 · 小而明显的问题

- [x] 时间显示差 8 小时 / Safari NaN → frontend utils/time.ts（SQLite UTC 字符串按 UTC 解析），替换 8 处显示；新增首个前端单测
- [x] 扫描不导入 UMD → scan-walker SUPPORTED_FORMATS 补 umd（历史无有意排除记录），新增测试
- [x] Docker 健康检查 → 更正：合并后 docker-compose 已改用 node fetch，实测退出码 0，无需修改（此前判断基于合并前旧配置）
- [x] 安全审查补充：findReadableBook 返回校验后的真实路径，后续读取不再跟随原路径

# 二次审查 · 前端竞态与体验

- [x] 章节模式慢网快速切章：useReader.loadChapter 请求序号，过期结果丢弃，调用方据返回值跳过保存/滚动
- [x] 瀑布流后台加载时跳章：waterfallGeneration + resetWaterfall，过期请求丢弃并释放加载锁
- [x] 刷新失败误踢登录：isAuthRejection 仅 401 / 无 refresh token 时退出；临时故障保留会话，定时续期 60s 后重试；新增 4 个单测
- [x] 书库切换分类回第 1 页；fetchBooks 请求序号防乱序
- [x] 验证：vitest 7 passed、vue-tsc；Chrome 中拦截 XHR 人为延迟旧请求，三处竞态均显示正确章节

# 二次审查 · 中优先级（数据一致性）与小项

- [x] 重复书内容变化后残留 duplicate_of → upsertBookByPath 同时清空 duplicate_of（重复组阶段在其后会重新标记）
- [x] 原书文件删除后重复书永久隐藏 → removeOrphanBooks 提升指向被删书的重复书为普通书；分批 500 防 SQLite 参数上限（测 4 万条）
- [x] AI 统一章节标题先删后调 → 先收集再单事务写入，只替换成功批次的范围；INSERT OR REPLACE 防并发主键冲突
- [x] books.file_path 索引；邀请邮件 HTML 转义 + 链接仅 http(s)；API Key 掩码判断统一
- [x] 验证：28 suites / 203 tests、tsc、查询计划走索引、接口实测

# 低优先级第 5 组

- [x] 普通用户不返回书籍 file_path（书库列表 / 详情 / 系列）
- [x] 错误信息不回显内部路径与底层异常
- [x] 进度、书签写入前校验书籍存在
- [x] 手机端布局：书库搜索栏不溢出；阅读器窄屏加宽正文
- [x] 验证：测试 + tsc + Chrome 手机视口实测

# 后端依赖大版本升级

- [x] uuid：仅用 v4 → 改用 Node 内置 crypto.randomUUID，移除 uuid / @types/uuid（13 个文件，调用点不变）
- [x] zod 3 → 4：z.record 补 key 类型（2 处）、ZodError.errors → issues（1 处）；核对 default / pipe / catch 等 v4 语义变化不受影响
- [x] nodemailer 6 → 10：逐个核对 7/8/9/10 的 BREAKING（SES、错误码改名、远程内容 TLS 校验、Node 20+）均不涉及；@types/nodemailer → 8
- [x] 验证：28 suites / 203 tests、生产构建、18 项接口校验实测、本地调试 SMTP 实际收发邀请邮件并核对转义
- [x] adm-zip 0.6.1 已修复（≤0.6.0 的 8 个 high 漏洞）；epub2 3.0.2 仍锁 ^0.5.10 → backend package.json 加 overrides 强制 ^0.6.1
  - 核对 epub2 用到的 API（构造、getEntries、getEntry、readFileAsync 回调 (data, err)）在 0.6.1 中签名不变
  - 验证：书库 34 本 EPUB 升级前后章节列表 / 全部章节内容 / 全部资源哈希完全一致；28 suites / 213 tests、tsc；npm audit --omit=dev 0 漏洞
  - 剩余开发依赖 23 个 low/moderate（jest 链路 minimatch 等），不进生产镜像，未处理

# 审核模式反复产生待审核批次

- [x] 根因：①重复组「✗ 非重复，加入书库」不记录任何判定，指纹不变下次原样重组；②剔除成员只记与当前正本的关系；③已标记乱码的书每次重新检测仍为乱码时重复提交审核
- [x] batch-applier：整组拒绝记录组内两两 not_duplicate；剔除成员与所有保留成员记录；已有规则不重复写入
- [x] dedup-grouper：applyNotDuplicateOverrides 过滤已判定不重复的成员；scan-walker 生成重复组后调用
- [x] scan-walker：已标记 garbled 的文件仍为乱码时不再生成审核项（救回路径不变，全量重扫同样适用）
- [x] 验证：新增 6 个单测（28 suites / 209 tests）；端到端脚本对比旧代码（每次扫描都生成重复组×1 乱码×1）与新代码（不再生成批次），并验证救回与新副本仍能正确识别

# TXT 首个章节标题之前的内容

- [x] 方案：阅读时把首个标题之前的可见文字并入第 0 章；章节列表与序号不变；指纹改用 getChapterContentForFingerprint（从标题开始），保持不变、无需重扫
- [x] 验证：新增 4 个单测（28 suites / 213 tests）；真实书库 6 本 TXT 新旧代码指纹与章节数全部一致、文件未改动；4 本书第 0 章补回前言；接口实测
- [ ] 备注：前言常含盗版站广告（原文件内容），如需过滤可另做

# 漫画 EPUB 封面空白

- [x] 根因：rewriteEpubAssetUrls 只改写 `<img src>`，SVG 封面 `<image xlink:href="../Images/...">` 保持相对路径，浏览器请求到 SPA 的 index.html
- [x] 改写函数移到 utils/epub-asset-url.ts（便于单测），新增 `<image xlink:href / href>` 与单引号属性；绝对 / data: / # 地址不动
- [x] 验证：新增 4 个单测（29 suites / 217 tests）、tsc；全书库 25,333 章新旧对比，仅 132 章的 139 处 `<image>` 变化且均指向 EPUB 内存在的资源；Chrome 柯南第 1 页封面正常显示

# PDF 插件模式文字质量

- [x] 检查：原生模式（默认，浏览器内置查看器）正常；插件模式文字重复 4 遍、中文字间多空格、整页不分段
- [x] 根因：pdf.js 文本项直接 join(' ')；假粗体同一文本在 ±1pt 内绘制多次（且可能隔整行才重绘）；没有换行，按 \n 分段失效
- [x] parser-pdf.ts 新增 buildPageText：整页按文字+位置去重；按基线分行、按坐标拼接（间隙 > 0.1 倍字号才加空格，CJK 不加）；行距放大 / 上行未写满 / 缩进 / 字号变化时分段
- [x] 验证：新增 8 个单测（30 suites / 225 tests）、tsc；真实 PDF 195 页无空页，1522 段中页内误断约 39 处（多因原文破折号/省略号非文字）；Chrome 插件模式显示正常
- [ ] 已知残留：封面大标题的假粗体副本被切成不同片段时无法去重（全书仅 1 处）；页眉页脚广告为原文内容，未过滤
- 指纹（size + 头部 sha1）不依赖提取文字，无需重扫

# PDF 插件模式改为按原版逐页渲染（pdf.js）

- [x] 前端引入 pdfjs-dist@6.4.299（legacy 构建，兼容较旧手机浏览器）
- [x] vite 内联插件：开发时提供、构建时复制 cmaps / standard_fonts / wasm 到 /pdfjs/
- [x] utils/pdf.ts：加载文档（worker、cMap、字体、wasm 地址）
- [x] components/PdfPage.vue：按容器宽度 × devicePixelRatio 渲染 canvas，宽度变化重绘，切页取消旧渲染，先占位防跳动
- [x] Reader.vue：插件模式下章节翻页 / 瀑布流用 PdfPage 代替文字；按钮显示「上一页 / 下一页」；进度、书签、目录沿用
- [x] 设置页文案更新、更新日志；pdf.js 改为打开 PDF 时按需加载（阅读页 JS 592KB → 51KB）
- [x] 验证：typecheck、vitest、build（dist 含 pdfjs 资源）；Chrome 电脑 + 手机视口：封面图片、翻页、瀑布流、进度恢复、书签
  - 结果：vue-tsc、vitest 7 passed、build 含 200 个 pdfjs 资源；开发与生产预览下封面图片 / 原版排版正常，翻页、瀑布流加载与裁剪、刷新后进度恢复（页 + 页内位置）、书签跳转均正常；手机视口 390px 按 2 倍清晰度重绘
- [ ] 备注：本书字体已嵌入，未实际触发 cmaps 加载（资源可访问已确认）；原生模式在安卓手机浏览器中通常无法内嵌显示 PDF，可考虑把逐页显示设为默认

# PDF 默认模式改为逐页显示

- [x] reader.ts / settings.ts：pdf_use_plugin 仅为 'false' 时走浏览器原生，未设置默认逐页显示；已手动关闭的保持原样
- [x] 验证：临时库中 未设置 / 'false' / 'true' 三种状态的 chapters 与 reader-plugins 接口结果正确；Chrome 未设置时直接逐页显示、设置页开关为开；30 suites / 225 tests、tsc
- [ ] 备注：逐页显示仍由后端 pdf-parse 解析全书取得页数（本书 195 页约 0.5 秒），提取出的文字已不再显示；大 PDF 可考虑改为只取页数

# MiniMax AI 填充报错

- [x] 第一次：402 insufficient_balance (1008) —— 按量付费 key 所在账户无余额，与代码无关（新旧域名、新旧模型均同样结果）
- [x] 换为订阅 key（sk-cp-）后：默认模型 MiniMax-M2 返回 404「no longer available (2069)」；MiniMax-M3.1-Flash 正常
- [x] 修复 minmax.ts：默认模型 → MiniMax-M3.1-Flash，接口 → api.minimax.cn（官方文档），提示文字更新，去掉已被忽略的 temperature；新增 2 个单测
- [x] 验证：tests/ai 18 passed、tsc；应用内单本 AI 填充成功；《三国演义》约 11 秒、结果正确
- [ ] 备注：书名与内容矛盾的文件（测试库「理智与情感」实为《凡人修仙传》）耗时 77 秒且结果编造；reasoning_effort=low 可快约 40%，结果相同，未采用
- [ ] 备注：已在设置中手动填写 MiniMax-M2 / M2.x 模型的需改为新模型

# MiniMax 推理强度可在设置页配置

- [x] 实测：MiniMax-M3 收到 reasoning_effort 会忽略不报错；非法值返回 400（允许 low/medium/high/xhigh/max）
- [x] AiPlugin 新增可选 options（固定取值字段）；/settings/ai-plugins 返回 options
- [x] minmax：新增 reasoningEffort 字段与选项（空 = 默认 max，不传）；请求体统一由 requestBody 生成；新增 2 个单测
- [x] 设置页：有 options 的字段显示为下拉框并附说明；下拉字段选「默认」时提交空值以清除；「已测试通过的配置」MiniMax-M2 → M3.1-Flash；更新说明补一条
- [x] 验证：31 suites / 229 tests、前后端 tsc；Chrome 选 low 保存 → 库中为 low、刷新后正确回显、《三国演义》AI 填充 7.2 秒且结果正确 → 切回默认保存 → 库中清空；API Key 始终未被覆盖

# DeepSeek 默认模型改为 deepseek-flash，思考模式可设置

- [x] 实测：key 可用模型为 deepseek-flash / deepseek-v4-pro；deepseek-chat 被映射到 deepseek-flash（不思考）；deepseek-flash 默认开启思考，thinking.type=disabled 可关闭
- [x] deepseek.ts：默认模型 deepseek-flash；新增 thinking 下拉（空 = 关闭并显式传 disabled、保留原 temperature；low/high/max = 开启并设 reasoning_effort、不传 temperature）；请求体统一由 requestBody 生成；新增 5 个单测
- [x] 设置页：字段名「思考模式」与说明；「已测试通过的配置」deepseek-chat → deepseek-flash；更新说明补一条
- [x] 验证：32 suites / 234 tests、前后端 tsc；Chrome 默认关闭时《红楼梦》1.3 秒、开启 low 时《三国演义》4.6 秒，结果均正确；保存 low → 库中 low，切回关闭 → 清空；API Key 未被覆盖

# Ollama 检查与思考模式

- [x] 核对官方文档与源码：/api/chat、stream、options.temperature 仍有效；结果读 message.content，思考在 message.thinking 不混入；docker-compose 已配置 host.docker.internal
- [x] 发现：未传 think 时支持思考的模型默认思考（源码 req.Think==nil → true），明显变慢；think=false 对不支持思考的模型不报错，think=true 返回 400 "does not support thinking"
- [x] ollama.ts：新增 thinking 下拉（默认关闭 → think:false；开启 → think:true）；解析前去掉 <think>…</think>（防旧版本）；模型提示改为 qwen3 / gemma3 / llama3；出错时带上 Ollama 返回的原因；新增 5 个单测，ai-manager 测试断言改为「不含 apiKey」
- [x] 验证：32 suites / 239 tests、前后端 tsc；模拟 Ollama 服务端到端：qwen3 关/开、llama3 开（页面显示「"llama3" does not support thinking」）/ 关，请求 think 参数均正确；测试后开发库设置恢复原样
- [ ] 备注：本机无 Ollama，未调用真实模型

# 单本 AI 填充预览（分支 feature/ai-fill-preview）

- [x] 设计：docs/superpowers/specs/2026-11-04-ai-fill-preview-design.md；计划：docs/superpowers/plans/2026-11-04-ai-fill-preview.md
- [x] Task 1 默认封面 SVG（夜读 / 古籍 / 现代，按分类）+ /covers 支持 SVG 与安全头
- [x] Task 2 豆瓣候选列表、主机白名单（含每跳重定向）、封面文件带版本号并清理旧文件
- [x] Task 3 预览接口（只读）+ 默认封面预览接口；删除原直接写库的 /ai-fill
- [x] Task 4 应用接口：锁规则、标签与类似作品以提交为准、封面保存、标记已填充
- [x] Task 5 前端预览弹窗 + 书页接入；Chrome 电脑 / 手机实测：取消不写库、分类改玄幻默认封面变夜读、增删类似作品、选默认封面应用后封面与数据正确、旧封面文件被清理
- [x] 实测中修复：预览请求体 null 导致 500；开发环境 /covers 代理；默认封面改用 AI 书名 / 清洗后的书名（coverTitle）
- [x] 最终评审（Opus）：0 Critical；修复 2 Important（trim 比较误锁、超长提示不明）；8 个 Minor 记录待定

# 界面优化 16 项（分支 feature/ui-polish）

全局
- [x] 14 emoji 图标 → Element Plus 线条图标（侧栏 logo、登录/注册、空状态、系列占位、插件卡片）
- [x] 15 白色按钮 / 下拉框 → 深色主题下统一深色（Element Plus 暗色变量，浅色主题不受影响）
- [x] 16 取消：页面上没有任何斜线装饰或模糊滤镜，斜线是本机 WSL 显卡驱动（D3D12）合成截图时的伪影，时有时无
书库
- [x] 1 「AI已填充」标签 → 封面角小圆点（绿 = 已填充、橙 = 失败，悬停文字）
- [x] 2 无封面占位图只显示书名
- [x] 3 手机端顶部压缩：标题 + 扫描图标一行，搜索 + 筛选按钮一行
- [x] 4 搜索提示缩短，魔法关键词说明进「?」
书页
- [x] 5 标题显示清洗后的书名，原文件名小字
- [x] 6 「已在书架 ✓」状态，可再点移出
- [x] 7 有进度时「继续阅读 · 第 X 章」
- [x] 8 文件大小并入标签行
书架
- [x] 9 整行点击继续阅读，「详情 / 移除」进「⋯」菜单，显示进度
阅读器
- [x] 10 键盘 ← / → 上下章，空格翻屏
- [x] 11 去掉右下角浮动书签按钮，顶部图标按钮加悬停文字
设置
- [x] 12 「管理员」中性色标签，「修改密码」文字按钮
- [x] 13 站点名称提示显示当前生效值
- [x] 验证：vitest / vue-tsc / jest；Chrome 电脑 + 手机；浅色主题「晴空」检查无回归
- [x] 追加：书库卡片悬停按钮移到封面下部，两侧留白
- [x] 独立评审（Opus）：修复 2 Important（编辑保存后标题退回原文件名、系列页缺 display_title）与 Minor（深色主色各级变量、书页移出 404 状态、书架移出失败提示、按住 B 重复加书签、默认站点名统一、无效 @click.stop、书架行可用键盘打开）
- [ ] 待定：书页判断「是否在书架」拉取整个书架列表（大书架时可加 GET /shelf/:bookId）
- [ ] 待定：书库「书名 A→Z」按原始文件名排序，与显示的清洗后书名不一致
- 备注：本机 Chrome（WSL D3D12）画不出 SVG 圆弧（搜索放大镜、? 圆圈、⋯、刷新图标都缺），斜线条纹也是同源伪影；DOM 与点击均正常
- [x] AI 填充弹窗：点击后立即打开并显示加载（大转圈 + 已用秒数，可取消并中止请求）；垂直居中；宽屏 880px 两栏（左：作者/分类/连载/标签，右：简介/类似作品），仅中间区域滚动、按钮始终可见；手机全屏单列；浅色主题下 Element Plus 主色同样跟随强调色

# 新默认主题「靛青」（分支 feature/theme-indigo）

- [x] 参考 stock-agent：浅灰底 #eef1f6、白卡片细边框柔阴影、主色靛蓝 #4338ca；不改布局
- [x] main.css 新增 [data-theme="indigo"]（完整定义含 --card-* / --input-bg），输入框白底细边框；暗夜块保留为其他主题的变量基底
- [x] theme.ts：DEFAULT_THEME = indigo，深色主题改为显式列表；后端 / 设置页 / index.html 默认值同步；设置页主题列表首位
- [x] 侧栏选中项：底色由当前主题强调色派生，左侧 3px 强调色竖条（所有主题）
- [x] CLAUDE.md 设计系统说明更新；更新说明补一条
- [x] 验证：vitest 30、vue-tsc、tsc；Chrome 靛青（书库 / 书页 / 设置）与暗夜（无回归）

# 阅读器上下方向键按屏翻页

- [x] ↑ / ↓ 按屏翻页（← / → 仍按章）；空格、PageUp / PageDown 同样处理
- [x] 下翻按行对齐：把距底部约两行的那一行滚到顶部，翻页后上一屏最后的完整行仍可见、顶部不出现半截行；测量点落在段落间距时多点重试，找不到文字（PDF 页面图）按「屏高 − 两行」
- [x] 翻屏时收起浮动工具栏，避免挡住衔接的行；阅读设置中的快捷键说明同步
- [x] 验证：vitest 37；Chrome 第 3 章连续下翻 5 次，每次上一屏最后完整行仍在屏内（多为顶部 8px），每次滚动 819–860px（屏高 912）

# 阅读器样式按 docs/reader-style-spec.md 重做（分支 feature/reader-page-keys）

- [x] 配色 CSS 变量（--reader-page-bg / paper-bg / text / text-secondary / divider）；新增阅读主题「护眼绿」并设为默认，其他主题由背景色与文字色派生
- [x] 纸张居中（最宽 1280px，随「页面宽度」），噪点纹理 + 全屏极淡斜纹；内边距桌面 64px、手机 56/20/48
- [x] 字体栈思源黑体优先，默认 20px（滑块 14–30），行高 1.8，段距 0.8em、首行缩进 2em
- [x] 标题区 h1 36/44 + 元信息（书名 · 作者 · 本章字数）；正文开头重复的标题段隐藏（不删除，阅读进度按段落定位不受影响）
- [x] 顶部导航吸顶 64px，下滑隐藏 / 上滑显示（350ms），方向键翻屏期间不弹出；左侧竖向工具栏（目录 / 书签 / 设置），窄屏收到导航右侧；章末上一章 / 目录 / 下一章；去掉旧底部工具栏与 4 秒自动隐藏
- [x] 瀑布流章节之间分隔线（第一章不加）
- [x] 验证：vitest 46、vue-tsc；Chrome 1440 / 375 截图无横向滚动，导航显隐、↓ 翻屏衔接正常

# 阅读器目录面板（docs/reader-toc-spec.md，分支 feature/reader-toc）

- [x] 配色变量补充 --reader-toc-bg / toc-shadow / accent / accent-weak / hover-bg / active-bg / text-2，护眼绿用规范值，其他主题派生（深色主题阴影加深）
- [x] 工具栏改到纸张右外侧，fixed 垂直居中，64×64 按钮：目录、书签、书详情、夜间（浅色↔夜间/护眼绿）、设置；没有的功能（加书架、投票、客户端、左侧链接）不做
- [x] 目录面板与纸张同宽、盖住正文区，无遮罩，淡入 180ms；点外部 / Esc / 选章关闭，打开时当前章节滚到中间并标红
- [x] 头部 Tab「目录 | 书签」+「已完结 · 共 N 章」+ 倒序；书签 Tab 右侧「添加当前位置」，悬停显示删除；原目录、书签两个抽屉移除
- [x] 两列列表、分隔线内缩 16px、细滚动条；无分卷 / VIP 数据，分卷条与锁图标不做
- [x] 窄屏（≤768）面板占满宽度并显示关闭按钮，手机单列
- [x] 验证：vitest 49、vue-tsc；Chrome 1440（面板与纸张同为 88px/1258px 重合）、375（全屏单列无横向滚动）、外部点击 / Esc / 选章关闭、倒序、夜间切换、书签增删

# 目录区分已读章节（分支 feature/toc-read-state）

- [x] 当前阅读章节之前的章节算已读（只有「当前读到第几章」的数据，跳读时被跳过的章节也显示已读，用户确认接受）
- [x] 已读标题用次要文字色（浅灰），当前章节红色，未读保持正文色
- [x] 验证：vue-tsc；Chrome 当前第 3 章时第 1、2 章浅灰、第 3 章红色、第 4 章起为正文色

# 阅读设置增加字间距（分支 feature/letter-spacing）

- [x] 用户确认「行距」指字间距（行高已有滑块）；letterSpacing 字段与正文样式原已存在，只缺入口
- [x] 设置面板「行高」下方加滑块：0–5px，步长 0.5，标签显示当前值，变更后保存
- [x] 验证：Chrome 拖动后正文 letter-spacing 1px → 1.5px，本地设置同步；已恢复原值 1px

# 阅读器视觉改版：与靛青主题统一、与起点区分（分支 feature/reader-indigo）

- [x] 默认阅读主题「靛青」：浅灰底 #eef1f6、白卡片纸张、正文 #1a2440，强调色跟随网站 --accent（深色阅读主题提亮）；移除「护眼绿」，已保存的自动迁移到靛青；默认字体 Noto Serif SC
- [x] 去掉起点特征：绿纸配色、噪点纹理、全屏斜纹、红色强调、64×64 方块工具栏、盖住正文的两列目录、居中 36px 标题
- [x] 顶栏横跨全屏、毛玻璃、底部全书进度条；纸张为圆角卡片（最宽 1120px），手机去外框
- [x] 标题区左对齐：强调色「第 N 章」小标 + 30px 标题 + 元信息 + 分隔线；章末「下一章」主色按钮
- [x] 右侧竖向胶囊工具栏（图标 + 悬停提示）；目录 / 书签改为左侧抽屉（分段切换、当前章节浅底 + 左竖条、已读浅灰），点遮罩 / Esc / 选章关闭
- [x] 验证：vitest 51、vue-tsc；Chrome 1440（靛青 / 夜间 / 目录 / 章末）、375（无横向滚动、目录全屏），遮罩 / Esc / 选章关闭；测试后阅读进度已跳回第 3 章

# 阅读器 AI：前情提要 + 问书（分支 feature/ai-recap-ask，设计见 docs/superpowers/specs/2026-11-04-ai-recap-ask-design.md）

- [x] 后端纯函数 services/ai-reading.ts（测试先行）：章节转段落、已读部分截取、长章节裁剪、关键词提取、片段检索、提示词构建、思考内容清理
- [x] 后端：ai_recaps 表 + 删除书时清理；GET progress 返回 updatedAt；POST /reader/:bookId/recap（带缓存）、POST /reader/:bookId/ask
- [x] 前端 api + 阅读器：前情卡片（≥3 天自动出现、工具栏随时调出、点击才调用 AI）；右侧问书面板（建议问题、连续对话、来源、加载 / 错误）；AI 未配置时隐藏入口
- [x] 验证：jest / vitest / tsc / vue-tsc；用真实 AI 实测前情与问书，确认不剧透；手机宽度
  - 实测（MiniMax）：前情提要约 9 秒、同位置缓存秒出；问书「梅丽莎是谁」约 8 秒带参考章节，问后文「最后成为什么序列」答「已读内容中没有提到」；第 1200 章位置问书约 9 秒（本地检索很快）；3 天以上自动出卡片（模拟上次阅读时间）；手机问书全屏无横向滚动

# 听书（MiniMax 语音合成，分支 feature/listen-book，设计见 docs/superpowers/specs/2026-11-04-listen-book-design.md）

- [x] 后端：MiniMax 插件加听书开关 / 模型 / 音色配置；services/tts.ts（配置读取、合成、按文本哈希缓存、并发去重、删书清缓存）测试先行；POST /reader/:bookId/tts；ai-status 返回 tts_enabled
- [x] 前端：分段纯函数（合并短段、拆长段、段落范围）测试先行；播放器 composable（预取、换章、Media Session、定时停止、iOS 解锁）
- [x] 阅读器：听书入口（开关开启才显示）、底部播放条（播放 / 暂停、上一段 / 下一段、语速、定时、关闭）、段落高亮与自动滚动；设置页字段名称
- [x] 验证：jest / vitest / tsc / vue-tsc；真实合成试听；连续播放跨章、定时停止、手机宽度
  - 实测：设置页开启后入口出现；真实点击开始朗读，首段约 2–3 秒，之后预取 2 段无等待；章末自动进入第四章继续；语速 1.5x 记住、定时 15 分钟倒计时、暂停 / 继续正常；手机播放条两行无横向滚动。网络中断时提示「连接不上 MiniMax 语音服务，请检查网络」；分段上限由 280 调为 180 字（高亮更细）；工具栏按钮补 aria-label

# 听书：未开启 MiniMax 时用浏览器语音（分支 feature/listen-browser-voice）

- [x] AI 设置提示区注明：AI 语音目前只支持 MiniMax，其他插件暂不支持，未开启时用浏览器语音
- [x] 听书按钮不再依赖 MiniMax：开启 MiniMax 听书用 MiniMax，否则用浏览器自带语音（Web Speech API）；段落高亮、自动翻章、语速、定时、上一段 / 下一段相同
- [x] utils/browser-speech.ts（选中文自然音色、被取消的朗读不回调、错误码转易懂提示）测试先行；浏览器语音分段 ≤100 字（规避 Chrome 长句中断）；暂停后从本段开头重念、改语速即时重念
- [x] 听书从屏幕上第一个完整可见的段落开始（避开顶栏），长段落占满屏时从当前段开始
- [x] 更新说明当天版本标题改为「听书、AI 前情提要与问书、阅读器改版」并补一条
- [x] 验证：vitest / vue-tsc；Chrome 用模拟语音引擎测逐段朗读、自动进入下一章并念标题、暂停 / 继续、改语速、起始段落；本机 WSL 无系统语音，显示「没有可用的中文语音」提示；测试后进度已恢复第三章
- [x] 使用 MiniMax AI 语音时听书按钮（工具栏 / 手机顶栏）右下角显示主色「AI」角标，提示文字区分「MiniMax AI 语音」与「浏览器语音」

# 待定项收尾 4 项

- [x] 1 书库「书名 A→Z」按显示的清洗后书名排序：SQLite 注册确定性函数 clean_title（复用 cleanBookTitle），ORDER BY clean_title(title)
- [x] 2 书页判断是否在书架：新增 GET /shelf/:bookId → { inShelf }，书页不再拉整个书架
- [x] 3 PDF 逐页显示只取页数：PdfParser 直接用 pdf-parse 自带的 pdf.js，load 只取 numPages，页文字按需提取并缓存（AI 问书 / 听书仍可用）；插件缓存淘汰时释放文档
- [x] 4 TXT 前言广告过滤：仅第一个章节标题之前的内容，去掉网址行、分隔线行、典型推广语；全是广告则不显示前言
- [x] 验证：jest 42 suites / 378 tests（新增 17 个前言过滤用例）、vitest 68、前后端 tsc
  - 1：真实库 43 本按 display_title 升序完全一致，《三国演义》排在「三」处；降序正常
  - 2：接口 加入前 false → 加入后 true → 移出后 false，未登录 401；Chrome 书页只请求 /shelf/:id，加入 / 刷新保持 / 移出正常
  - 3：真实 PDF 195 页新旧逐页文字完全一致；打开 557ms → 3ms（接口首次 10ms）；Chrome 逐页显示正常
  - 4：真实书库 4 本 TXT 广告行去掉、书名 / 作者 / 简介保留；正文中的网址不过滤
- [ ] 备注：前言过滤会让第 0 章段落数变少，之前保存在第 0 章的章内位置可能偏几段（只影响已有前言广告的书）
- [ ] 备注：「理智与情感」的「声明：本书由…收集整理」在第 1 章标题之后，属正文，未过滤

# TXT 每回标题重复（水浒传）

- [x] 根因：网页抓取的文件每回写成「第二回史大郎…」+ 空行 +「第二回」「史大郎…」两行，两个都匹配标题，120 回被拆成 240 章（一半是只有标题的空章）
- [x] scanChapters：上一个标题之后没有正文、且两个标题里的全部「第 X 卷 / 章 / 回」编号相同时并为一章，保留较长标题；编号不同（卷名后接第一章、「第十卷…第2130章」后接「第十卷…第2131章」）不合并
- [x] dropRepeatedTitle：章节开头的完整标题行、拼起来等于标题的拆分行只留一份（由阅读器隐藏）
- [x] 验证：新增 6 个单测（42 suites / 384 tests）、tsc；水浒传 240 → 120 章，第二回正文从「话说当时」开始；其他 TXT 中三本章节与指纹输入不变，凡人修仙传 86 处同名重复标题合并（4845 → 4759）；Chrome 显示 1 / 120 章
- 影响：受影响的书章节数变化 → 指纹变化，重扫时按内容变化处理
- [x] 决定（用户）：「楔子」「序章」「引子」不算章节标题，保持现状（水浒传楔子并在第一回前言中）

# 多层目录可折叠显示（EPUB 原书目录层级 + TXT「第 X 卷」分组）

- [x] 后端：getChapters 返回可选 level / groupTitle；EPUB 取 toc.level；TXT：没有正文的「第 X 卷」章节为 0 层，「第 X 部 名称」行记为分组（不拆章节），组内章节 1 层；章节列表、序号与指纹不变
- [x] 前端 utils/toc-tree.ts（测试先行，10 个用例）：按 level 建树（层级跳跃按栈处理）、倒序为同层倒序、按展开状态生成可见行、当前章节的祖先
- [x] Reader.vue 目录抽屉：▸ / ▾ 折叠，打开时只展开当前章节所在分支，按层缩进；无层级的书与原来一致
- [x] 验证：jest 42 suites / 388、vitest 78、前后端 tsc；Chrome 吴思三部曲（3 本 → 正编 / 杂编 → 篇目，打开只展开当前分支，倒序同层倒序）、0068（2899 章 3 层，展开 70 组 175ms、倒序 160ms）、诡秘之主（第一部…第六部 + 第七卷）、水浒传（单层不变）
- [x] 追加：漫画 EPUB（逐页模式，如 0361 柯南 1457 页、128 条目录）原来没有层级、1329 个无标题页以「第 N 章」平铺；改为有标题的页沿用目录层级，无标题页挂到前面最近的有标题条目下（卷 → 话 → 页），目录中显示为条目内页码「第 k 页」；Chrome 实测顶层 39 行，当前所在话自动展开
- [ ] 已知：EPUB 同一文件内的锚点条目（如「正编」下的「身怀利器」）沿用原去重逻辑，不单独列出
- [ ] 已知：凡人修仙传的「第十卷魔界之战…」都带正文，按普通章节平铺

# 漫画 EPUB 图片撑出阅读器

- [x] 根因：EPUB 给图片写死内联 width:1200px;height:1629px 与上下 145px 外边距，阅读区宽 974px，正文图片无 max-width
- [x] 所有正文图片 max-width:100% / height:auto（!important 覆盖内联）；纯图片页（utils/reader-style isImagePage：有图且无文字，测试先行）整页限制在一屏高度内居中、去掉内联外边距；无标题的纯图片页不显示标题区；瀑布流相邻漫画页之间 12px 窄缝、无分隔线（有标题的页保留）
- [x] 验证：vitest 80、vue-tsc；Chrome 1908×856 图片 472×760 居中、无横向滚动；手机 390 宽图片 344×554；目录跳转 FILE.2 正常

# 套装 EPUB 原目录不分册（0394 新中国70年长篇小说典藏）

- [x] 根因：toc.ncx 只有根「总目录」，50 册约 2000 条全部平铺在第 1 层，只靠重复的「封面」区分；书名页是图片；但总目录页 part0000 列出 50 个书名并链接到各册封面
- [x] parser-epub：extractIndexLinks（解析相对链接、去锚点、忽略外链）+ groupByIndexPage 纯函数（≥3 个、递增、同层、平均每组 ≥2、多数组内有同层条目才分组），load 时检查前 3 页；分组用 groupTitle（前端已支持）
- [x] 验证：新增 5 个单测（43 suites / 393 tests）、tsc；全书库 34 本 EPUB 仅 0394（50 组）与 0127 梁晓声文集（原也是单根平铺，20 组）变化，章节数不变；Chrome 0394 目录顶层 50 册、当前册自动展开

# 漫画图片「适合高度 / 适合宽度」

- [x] 决定（用户）：套装书单一根节点「总目录」保留，不去掉
- [x] ReaderSettings.imageFit（默认 height）；阅读设置在当前内容有纯图片页时显示「漫画图片：适合高度 / 适合宽度」；fit-width 时图片宽 100%、不限高度
- [x] 验证：vitest 80、vue-tsc；Chrome 柯南 适合高度 472×760 ↔ 适合宽度 974×1569、设置已保存、无横向滚动；水浒传设置面板不显示该项

# 阅读器加入书架

- [x] composables/useShelfToggle.ts（测试先行，6 个用例）：状态查询、加入 / 移出、在别处已加入（409）/ 已移出（404）时同步实际状态；书页改用它（行为不变）
- [x] Reader.vue：右侧工具栏「书籍详情」下、手机顶栏书签旁新增书架按钮（IconBooks），已在书架时高亮，提示「加入书架 / 已在书架（点击移出）」
- [x] 验证：vitest 86、vue-tsc；Chrome 桌面加入 → 刷新保持 → 移出，接口状态一致；手机 390 宽顶栏 6 个按钮无横向滚动；书页加入 / 移出正常

# 第三方客户端 API（第一期）

决定（用户）：章节格式只做 blocks；登录只用现有 JWT（不做 API 令牌）；文档为项目内 md（docs/api.md），站点 /api/docs 在线查看

- [x] /api/v1 别名：与 /api 共用同一组路由（index.ts 挂同一个 Router）
- [x] 章节 `?format=blocks`：HTML → [{type:'h',level,text} | {type:'p',text} | {type:'img',src,alt?}]（utils/content-blocks，测试先行 10 个用例）；其他 format 值 422
- [x] 追加：每块带 anchor = 网页版段落计数（Reader.vue ANCHOR_SELECTOR，空段落也计数）中的序号，App 用它保存 paragraphIndex，与网页互相接着读不偏；真实书对照（吴思 5 章、水浒 3 章、柯南 2 页）全部一致
- [x] CORS_ORIGINS：逗号分隔多个来源，与 FRONTEND_URL 合并、去尾斜杠去重（3 个用例）；临时后端实测允许的来源回 Allow-Origin，其他不回
- [x] docs/api.md：读者端接口（登录续期、书库、系列、书架、目录、章节、进度、书签、阅读偏好、封面与图片），不含管理员接口
- [x] /api/docs（marked 渲染，跟随深色模式）与 /api/docs.md（原文）；Dockerfile 复制 docs/api.md、.dockerignore 放行（临时镜像实测能复制进去）；手机 390 宽长行内代码换行、无横向滚动
- [x] README、.env.example、docker-compose 加 CORS_ORIGINS；更新说明 11-05「第三方客户端 API」
- [x] 验证：jest 46 suites / 408、vitest 86、前后端 tsc；/api 与 /api/v1 登录、书库、书架、目录、章节均正常，网页版不受影响

# 外网使用安全：强制修改默认密码、反向代理后限流

决定（用户）：两项都做；默认密码强制修改（不只是提示）

- [x] users.must_change_password：新建的默认管理员为 1；已有库迁移时把仍是 admin123 的用户标为 1（数据副本实测：删列重启后 admin 被标记）
- [x] authMiddleware：需要改密码的用户只能调用 /auth/me、/auth/password、/auth/logout，其余 403 AUTH_PASSWORD_CHANGE_REQUIRED（测试先行）
- [x] POST /auth/password（所有用户改自己的密码）：校验当前密码、新密码规则与管理员重置一致（共用 schema）、不能与当前相同；清除标记、令牌版本 +1（其他设备下线）、返回新令牌
- [x] login / me 返回 mustChangePassword
- [x] TRUST_PROXY：按反向代理层数识别真实 IP（parseTrustProxy 测试先行）
- [x] 限流拆分：登录 / 改密码 15 分钟 20 次失败（成功不计）；注册 20 次且成功也计数（安全审查指出：成功不计会让开放注册时可批量建号，实测第 21 次 429）；续期单独放宽；me / logout 不限流
- [x] 前端：/change-password 页（强制时不能离开）、路由守卫与 403 拦截跳转、侧栏「修改密码」；密码规则抽成 utils/password-policy（设置页共用，测试先行）
- [x] 文档：api.md、README、.env.example、docker-compose、CLAUDE.md；更新说明
- [x] 验证：jest 49 suites / 430（新增 22）、vitest 94、前后端 tsc；接口实测默认密码登录 mustChangePassword=true、书库 403、当前密码错 / 弱密码 / 同密码 422、改后旧令牌 401 新令牌 200；临时后端 TRUST_PROXY=1 时 IP A 第 21 次失败 429、IP B 仍 401，未设置时 B 也 429（复现原问题），成功登录 25 次不计数；Chrome 登录后进改密码页、访问书架被拦回、错误密码提示不掉线、改后进书库、侧栏入口与「返回」、已登录会话被标记后下一次请求转改密码页、手机 390 宽无横向滚动
- [x] 修复（用户要求）：「晴空」「素纸」主题补上 --card-bg / --card-border / --card-title / --input-bg（原来退回暗夜主题的值：登录 / 注册卡片深色，设置页与输入框边框紫色）；改密码页改回用 --card-*；theme.test 检查每个主题都定义了这些变量（修复前 sky / paper 失败）；vitest 100、vue-tsc；Chrome 晴空 / 素纸 / 靛青登录卡片白色、暗夜不变
- [x] 改密码页提示（用户要求更显眼、跟随主题）：顶部提示框说明原因（admin123 公开）与影响（书库 / 进度不受影响、其他设备需重登），颜色全部取自主题（--accent 淡底、--card-title / --text-1 文字），图标与标题同一行、正文占满宽度；刚用默认密码登录时当前密码只在内存中带入、免填（刷新后或带入的密码不对时显示输入框）；此时不再弹「欢迎回来」，完成后提示「下次请用新密码登录」。Chrome：6 个主题颜色随主色变化、正文左对齐、手机 390 宽无横向滚动，登录 → 免填当前密码 → 改密成功进书库

# 学习笔记第三期（学习导图）整体验收

- [x] 测试：jest 54 suites / 484、vitest 158、前后端 tsc、vite build（本地 node_modules 缺 d3 三个包，按 lock 文件 npm install 补齐）
- [x] Chrome 实测（开发服务器 + 数据副本，吴思三部曲）：书籍详情 / 阅读器入口；骨架三层且只显示有笔记的章节，关闭筛选后全部章节灰显；展开全部 / 适应窗口；节点详情；划线根节点不可改名、批注只读；改名、保存批注、添加子节点、删除（提示「下面的 2 个节点」，选中清空）；后文确认 → 阅读器查看模式跳到第 51 章、参数去掉、进度不变；划线 → 跳到划线并高亮；导出 Markdown（按筛选、批注为 > 行）与 PNG（2 倍）；手机 390 宽底部抽屉、无横向滚动
- [x] 修复：BookMap / MindExpandPanel 的 4 个确认框补 cancelButtonText（原来显示英文 Cancel）
- [x] Docker 验收：已改用国内源构建（.env.example 的参数），8080 已部署验收
- [ ] 备注：关闭「只看有笔记」后树变大不会自动适配（d019e92 有意只在首次适配）；整图放不下时最小缩放 0.5，需拖动查看
- [ ] 备注：其他旧页面（ManualOverridesAdmin、ScanBatchList、ScanBatchReview 等）确认框同样是英文 Cancel，根治可全局配置 Element Plus 中文语言包，未改

# 学习导图 Docker 版复测（11-06）

- [x] Docker 构建改国内源（beb29e7），镜像构建约 4 分钟；用同一镜像 + 数据副本起测试容器（8081）复测
- [x] 接口：改划线根节点名称 403、名称 61 字 / 批注 2001 字 / parentId 与 chapterIndex 同给或都不给 422、父节点不存在 404；第二个用户改 / 删 / 往我的节点下加子节点均 404，看不到我的节点
- [x] 界面：入口、筛选、单节点折叠、滚轮缩放、拖动、适应窗口、改名（空名不保存）、批注、添加 / 删除（叶子直接删，有子节点确认数量正确）、章节「去阅读这一章」、查看模式「从这里继续读」保存进度且后文标记随之更新、「回到上次进度」、后文确认、导出（Markdown 转义 `\*` `\#`、多行批注、关闭筛选后全部章节）
- [x] 大书 0068（2899 章）：筛选开 27ms；关筛选 3058 个元素 528ms；展开全部 48ms
- [x] 手机 390 宽：双指缩放 0.5 → 1.5、单指拖动、无横向滚动
- [x] 修复：浏览器原生打开的 PDF（pdf_use_plugin=false）目录为空，导图只有书名、无处添加节点 → 无目录时书名节点可「添加节点」（按第 0 章存，挂在书名下），空状态提示改为「点击书名可手动添加节点」；book-map 测试先行（vitest 159）；Chrome 实测添加 / 子节点 / 导出
- [ ] 备注：划线根节点经接口写入的节点批注，导图界面不显示（只显示划线批注）但 Markdown 会导出；网页上无法产生这种数据

# 分支策略：学习版作为 main 的长期衍生分支（用户决定 A）

规则：main 主打看书，study 主打看书 + 学习；只从 main 单向合并进 study，绝不反向；通用改动先进 main 再合并；学习代码尽量放独立文件；学习版镜像发布到独立仓库 `dls7788/easy-learner`（用户 11-06 决定，原为同仓库加 `-study` 后缀）；git 同库 study 分支，发版 tag `study-vX.Y.Z`，CHANGELOG 版本节 `X.Y.Z-study`。

- [x] 当前分支 feat/study-notes-phase1 本地已改名为长期分支 `study`（远端改名/删除旧分支待用户确认）
- [x] 通用提交挪到 main：Docker 国内源 beb29e7、913c5a8、6a10f68、d441aae（cherry-pick 到 main，main 上验证构建）
- [x] main 合并进 study（拿到版本号 / CHANGELOG / 发版工作流 / DOCKERHUB.md），解决冲突
- [x] study 的发版：工作流在 study 分支推送 → `edge-study`；`study-vX.Y.Z` 标签 → `X.Y.Z-study`、`X.Y-study`、`latest-study`（具体 tag 名待定），main 的工作流不响应 study 标签；学习版更新日志的放法待定
- [x] main 已推送并发布 v1.1.0、v1.1.1；远端 feat/study-notes-phase1 已删除
- [ ] 推送 study（待用户决定）
# 分支策略：合并 main → study 的手工处理（补充；study 的 todo.md 已有「分支策略」一节，合并时并入该节）

- [x] 合并 main → study 后需手工处理：`CHANGELOG.md` 文件头冲突（两边的约定说明合并保留）；`frontend/src/components.d.ts`（生成文件，取两边并集）；`backend/src/edition.ts` 在 study 上保持 `'study'`
- [x] 首个学习版发布时在 CHANGELOG 加 `## [x.y.z-study] - 日期` 节（没有 -study 版本节的学习版站点本站版本未知，铃铛会把远端全部 -study 版本列为新版本并注明「当前版本未知」）

# 学习版页面对齐与改名（11-06，study）

- [x] Task 10：笔记入口页套 .page / PageHeader / 卡片；详情页学习按钮去 size=large；导图、笔记整理、AI 展开面板 EP 图标换 Tabler、--el-* 改主题变量、类型标签淡底同色字、AI 展开按钮改 EP；导图书名 / 分组节点跟随主色
- [x] 改名（用户决定）：侧栏「学习总结」→「笔记」，单本书页面 →「笔记整理」；导出文件名、后端提示、api.md 同步；AI 提示词不变
- [x] 修复：导图深色主题节点配色从未生效（scoped 里 :global(html.dark) .mm-canvas 被编译成单独的 html.dark）
- [x] 验证：jest 596、vitest 196、vue-tsc；Docker 测试容器（数据副本）看导图（靛青 / 冷月）、节点详情、AI 展开面板；笔记入口页烛光 + 手机宽度；笔记整理页靛青 / 暗夜；8080 已部署，用户已验收「笔记」改名
- [x] 「晴空」主题改为「朱砂」（main 13c229e，key 仍为 sky），随 v1.1.1 发布

# Element Plus 中文语言包（录部署视频时发现）

- [x] 原因：组件按需引入，没有 app.use(ElementPlus)，也没设置 locale；函数式弹窗 ElMessageBox 从 `_context` 取应用上下文，未 app.use 时为空，只能用默认英文
- [x] utils/element-plus.ts `setupElementPlus`：provideGlobalConfig({ locale: zhCn }, app, true) + app.use(ElMessageBox)；main.ts 调用（测试先行 2 个用例）
- [x] 验证：vitest 18 files / 123、vue-tsc；临时后端 + vite 实测确认弹窗按钮为「取消 / 确定」

# ARM 镜像 + 反馈渠道 + 匿名安装统计（11-07）

决定（用户）：反馈入口同时给官网留言板和 GitHub Issue；匿名实例统计默认开启、设置里可关闭

- [x] A. Dockerfile 前端构建层用 $BUILDPLATFORM；工作流加 QEMU / buildx、platforms amd64+arm64、gha 缓存
- [x] A. 本地 arm64 构建并运行验证（11-07，QEMU binfmt 由用户安装）：buildx --platform linux/arm64 构建成功；容器内 uname aarch64、node arm64；health、首页与 JS 资源 200；登录、改默认密码（bcrypt）、扫描 → 审核批次 → 入库（better-sqlite3）、目录与章节内容均正常
- [x] B. utils/links.ts；侧栏「⋯」菜单加「问题反馈」「提交 Issue」；Settings openFeedback 复用常量
- [x] B. .github/ISSUE_TEMPLATE（bug / feature / config）
- [x] C. services/usage-ping.ts（测试先行）+ 挂到更新检查每日定时器；update-status 返回开关状态；设置页开关
- [x] C. 官网后端 POST /api/metrics/install + install_pings 表 + GET /api/admin/installs
- [x] 文档：README（USAGE_STATS、隐私说明、支持架构）、DOCKERHUB.md、.env.example、docker-compose、CHANGELOG
- [x] 验证：jest 52 suites / 492、vitest 123、前后端 tsc；本地官网后端联调（201 / 同日去重 / 非法参数 422 / 第 21 次 429 / 管理统计 / 无令牌 401）；开发后端启动 60s 后官网收到 id+main+1.1.1+x64；设置页关闭后 DB 为 false；Chrome 看菜单两项新标签打开
- [x] 合并到 study（6a68a6d；工作流保留 easy-learner 规则并加 arm64；edition 仍为 study；菜单「问题反馈 / 提交 Issue」与「源码 AGPL-3.0」并存）；验证 jest 62 suites / 611、vitest 198、前后端 tsc

# 待办路线（11-07 用户确认）

- [x] 笔记整理第二期：选中文字 AI 整理成列表 / 表格（study；11-08 按计划本会话执行，8 个任务完成，见 docs/superpowers/plans/2026-11-07-summary-ai-tidy.md）
- [x] PDF 划线与批注（study；11-08 插入，计划 docs/superpowers/plans/2026-11-08-pdf-highlight.md）
- [x] PWA 第一期 + HTTPS 自带证书（11-08 在 main 完成并合并进 study；官网教程待写）。原计划：PWA（main，再合并进 study）：manifest + Service Worker + 图标（vite-plugin-pwa）、「有新版本，点击刷新」提示、手机浏览器里的「安装到桌面」入口（http 访问时说明需要 HTTPS）；官网配套教程「装到手机桌面」+「从外网访问：DDNS / Tailscale / 内网穿透」
- 候选：每日回顾（遗忘曲线）+ 微信推送（企业微信机器人 / Server 酱 / PushPlus Webhook）；微信小程序因域名白名单与类目资质，只做「API + 开源模板，用户自建」

决定（用户）：分两期，第一期不做离线阅读；桌面名称跟随网站名称；启动进入上次读的书；新版本 / 没网提示对所有 HTTPS 访问者生效；图标由 Claude 设计

- [x] 后端：/manifest.webmanifest 动态清单、GET /reader/last-read
- [x] 图标：scripts/gen-icons.py 生成 favicon.svg 与各尺寸 PNG
- [x] Service Worker（vite-plugin-pwa）、新版本提示、没网提示（含服务器连不上）
- [x] /continue 启动路由、登录回跳（只允许站内路径）
- [x] 用户菜单「安装到桌面」：系统安装框 / iOS 步骤 / 非 HTTPS 提示 / 不支持提示
- [x] 合入 main（11-08 本地，与 feature/https 一起）
- [ ] 官网教程「装到手机桌面」「从外网访问：DDNS / 证书 / Tailscale」
# 使用自己的证书提供 HTTPS（11-08，main 上 feature/https）

决定（用户）：只做软件供应商，不申请 / 续签证书；放文件与设置页上传两种都做；证书过期继续用、只提醒；PWA 分支与本分支一起合入 main

- [x] 证书检查与存储、HTTPS 管理器（热更新、保留上一张可用证书、端口占用）
- [x] 管理员接口 GET/PUT/DELETE /settings/https（不返回私钥）
- [x] 设置页「HTTPS 证书」卡片、铃铛到期提醒
- [x] docker-compose 8443:3443、README / DOCKERHUB / CHANGELOG
- [x] 与 feature/pwa 一起合入 main（11-08 本地）

# PWA / HTTPS 审查遗留的小问题（11-08，待定）

- PWA：默认密码账号先去改密码 / 已登录访问 /login?redirect= 时回跳丢失；后台挂着的页面要冷启动才看到更新提示；未被 SW 接管的页面点「刷新」无反应；globPatterns 不含 mjs；short_name 可能截断组合 emoji；撤掉 PWA 需发 selfDestroying 版本
- HTTPS：check() 合并调用时开关 / 上传可能返回旧状态（最多等 1 分钟轮询）；带密码私钥只提示「无法解析私钥」；只有 IP 的证书不显示地址；关闭「系统提醒」后铃铛隐藏证书提醒；通用 PUT /api/settings 改 https_enabled 不立即生效；开关关闭时经 API 上传只提示「证书已保存」

# AI 填充准确率优化（第一步：有据可依）— main 分支，完成后合并到 study

实测：《克莱因文集》(epub) 现逻辑 → 作者「误道者」/科幻/起点（全编造，113s）；
带元数据+正文+分类表的新 prompt → 梅兰妮·克莱因/非虚构/心理学（全对，4.4s）。

- [x] 1. ReaderPlugin 增加可选 `getMetadata()`：epub 读 OPF（作者/出版社/日期/主题词/简介/ISBN）、pdf 读文档信息字典、umd 读头部信息块（书名/作者/出版社/类型）、txt 无内置元数据
- [x] 2. 统一证据构造 `buildBookEvidence(book)`：内置元数据 + 正文节选（txt 读开头；epub/pdf/umd 经插件取前几章，含目录/版权页）+ txt 开头「作者：/内容简介」启发式；扫描版 PDF 无文字层则节选为空
- [x] 3. 重写 `fill-prompt.ts`：去掉「网络小说」预设；依据优先级 元数据 > 正文 > 模型知识；书库已有分类表；返回 `book_type` / `confidence` / `evidence`；平台/连载时间仅网络小说填写
- [x] 4. 预览与批量填充：低置信字段预览中默认不勾选并显示依据；批量填充不自动写入低置信字段
- [x] 5. MiniMax 推理强度默认 low（设置可调高）
- [x] 6. 验证：单测（各格式元数据解析、prompt 构造、置信度过滤）；实测克莱因文集 + 书库 txt/umd/pdf 各一本，网文效果不退化
- [x] 7. 合并到 study 分支

实测（真实 MiniMax，每本 5–9s）：克莱因文集/封神演义(umd)/水浒传/温暖的人皮/吴思三部曲/屠格涅夫文集/柯南(纯图 epub) 均正确；
合集按整套命名；「傲慢与偏见.pdf」正文实为张德芬《遇见未知的自己》，「温暖的人皮」正文署名李西闽（库中作者为焚琴煮鹤）。

# AI 填充扩展：改编作品（单书页预览）— main 分支，完成后合并到 study

- [x] 1. 数据源：豆瓣电影 suggest（电影/剧集/动画）、猫耳 FM 搜索（广播剧）；链接白名单
- [x] 2. AI 只从候选中按编号挑选（不能自行添加），低推理强度；无候选不调 AI；失败返回空
- [x] 3. book_ai_metadata 加 adaptations 列；预览返回 current/suggested；apply 校验后写入（未提交时保留原有）
- [x] 4. 前端：预览弹窗「改编作品」栏（可删除、链接可核对）、详情页展示
- [x] 5. 验证：单测；真实数据源实测（三国演义/傲慢与偏见/鬼吹灯/庆余年/封神演义/温暖的人皮）；浏览器实测预览→应用→详情页
- [x] 6. 合并到 study
- 待定：批量填充是否抓改编（需开关/限速，避免豆瓣反爬）

发现：「《三国演义》（精校版全本）作者：罗贯中.txt」正文实为《诡秘之主》（爱潜水的乌贼）。


# 改编作品封面 + 多级分类 — main 分支，完成后合并到 study（计划：~/.claude/plans/twinkling-booping-boole.md）

- [x] 1. 改编作品封面进入封面候选（豆瓣海报 / 猫耳封面，带角标；白名单扩展；评分仍取书封）
- [x] 2. 分类树工具 + settings 存储 + 前缀筛选 + GET /library/categories + PUT 分类校验
- [x] 3. 设置页分类树编辑（改名批量更新书）
- [x] 4. 旧分类整理：无歧义映射 + AI 批量建议 → 预览确认 → 应用
- [x] 5. AI 填充 prompt 改为从分类树选路径，结果校验
- [x] 6. 前端：书库 cascader 筛选、卡片/详情显示、详情编辑与预览弹窗改 cascader
- [x] 7. 验证：单测全绿；临时库 + 开发服务实测（整理旧分类、筛选、AI 填充封面）；截图
- [x] 8. 合并到 study
- 用户中途要求：分类表编辑放进弹出层（设置页只留摘要卡片）——已改
- 旧的单级分类（如「历史」与新一级分类同名）上线时记入 category_review_ids，确认/修改前都在「待整理」

实测（临时库副本 + 真实 MiniMax）：待整理 10 本 → 西游记/红楼梦/封神演义→中国古典小说，傲慢与偏见/理智与情感/老人与海→外国小说，柯南→漫画，山海经→国学/经典；
改名同步、书库前缀筛选（小说 8 本）、单书预览分类路径 + 改编海报角标均正常。
发现：「理智与情感.txt」正文实为《凡人修仙传》（忘语）——书库第三个错标文件。


# 后台 AI 丰富 + 集中确认 + 错标检测 — main，完成后合并 study（计划：~/.claude/plans/twinkling-booping-boole.md）

- [x] 1. 数据：ai_suggestions 表、books.content_mismatch 列
- [x] 2. prompt：filename_matches / mismatch_reason / confidence.title；错标判定与写入（批量 + 单本预览）
- [x] 3. 批量填充：空字段高置信自动写入不变；其余差异、标签、类似作品、改编作品（限速）进建议；AI_FILL_VERSION → 3
- [x] 4. 采纳服务（复用 applyAiFill）+ 路由（列表 / 采纳 / 忽略 / 错标忽略）+「错标」筛选词
- [x] 5. 前端：待确认页、书库提示条、详情页错标警告、扫描选项说明
- [x] 6. 验证：单测全绿；临时库 + 真实 MiniMax 全库跑一次（3 本错标被标出、合集不误标）、待确认页操作；截图
- [x] 7. 合并 study

实测（临时库 42 本 + 真实 MiniMax）：自动写入 32 本、待确认 41 本；错标 5 本全部属实（三国演义→诡秘之主、红楼梦→宿命之环、
傲慢与偏见→遇见未知的自己、理智与情感→凡人修仙传、西游记→易中天品三国），19 本合集 0 误报。
实测后修正：content_title/content_author（模型在 title 里沿用文件名）、错标时按正文书名查改编作品、短剧初筛收紧到 2021 年后 60 集以上
（2019 年 62 集《封神演义》误判）、要求纯中文（简介夹英文单词）、错标的书默认不勾选。


# 阅读器墨水屏模式 — main，完成后合并 study（计划：~/.claude/plans/twinkling-booping-boole.md）

- [x] 1. 主题 eink：类型、主题列表、纯色配色（无 color-mix）、isEinkTheme
- [x] 2. 关闭动画与视觉效果：html.eink 全局规则、Reader 内墨水屏样式、顶栏不自动隐藏
- [x] 3. 点按翻页：tapZoneAction、pageBy（瞬间跳转、章节边界换章）、键盘同样瞬间跳转、设置说明
- [x] 4. 验证：单测；浏览器模拟墨水屏竖屏实测；截图
- [x] 5. 合并 study

实测（824×1200 竖屏）：点右侧 30ms 内即跳一屏（瞬间）、点左侧翻回、点中间切换菜单、滚动不自动显隐顶栏；
章节翻页模式章末点右侧进入下一章、章首点左侧回上一章；切回靛青后 html.eink 移除、平滑与动画恢复。


# AI 填充分批审核 + 额度暂停续跑 + 采纳后台排队 + 扫描审核拆批 — main，完成后合并 study（计划：~/.claude/plans/toasty-tinkering-shore.md）

- [x] 1. 填充：额度错误识别 + 熔断暂停（不标失败、不盖戳）、scan_tasks paused、force 改为先清戳、ai-fill-status 接口
- [x] 2. 填充每 500 本一批：ai_suggestions.batch_no、批次通知、按批列表 / batches 接口
- [x] 3. 通知：notices 表 + 接口；铃铛显示任务通知、继续填充
- [x] 4. 采纳后台任务：ai_apply_jobs、worker（重启续跑）、apply-jobs 接口；待确认页按批 + 全部采纳转后台
- [x] 5. 扫描审核按 500 本拆批（并查集，重复/系列不跨批）、批次列表显示第 i/n 批
- [x] 6. 进度条显示批次与全库进度、暂停状态；扫描选项「继续填充」
- [x] 7. 验证：单测、tsc/vue-tsc/vitest、临时库实测、截图
- [x] 8. CHANGELOG（需操作：重置失败记录）、合并 study

实测（临时库 42 本 + 真实 MiniMax，批次大小临时改为 5）：铃铛依次收到第 1–11 批通知；中途把 key 改坏 → 连续 10 本出错熔断暂停、
撤销失败标记（修复后 401 第一本即暂停，不标失败）；恢复 key 后「继续填充」从 15/42 续跑到 42/42；待确认页按批切换、
后台采纳完成后铃铛提醒并自动进入下一批；新库审核模式扫描 13 本 → 5/5/3 三批。
实测后修正：并发下批次计数串批（自动写入 6 > 本数 5）→ 处理完才计数、待确认数按批次号统计；熔断撤销的失败不进批次通知；
小批量采纳瞬间完成时页面停在空批次。

# 已审核的书批量填充跳过

- [x] 1. books.ai_reviewed_at：待确认页采纳 / 忽略、单本书页确认填充时记下；按操作日志 ai_suggestion_apply 补记已采纳的书
- [x] 2. 批量填充（含升级后版本号提高）跳过已审核；「重置全部填充记录」同时清掉审核标记；全库进度把已审核计为完成
- [x] 3. 重置确认框文案；CHANGELOG
- [x] 4. 验证：单测、tsc/vue-tsc/vitest；合并 study、重建开发容器

验证：后端 634、前端 159 通过；容器库副本跑迁移，按操作日志补记 37 本（= 采纳过的书数），全库进度 42/42。

# 阅读历史

- [x] 1. reading_history 表（按阅读进度回填）、services/reading-history.ts、/api/history（列表分页、记录、移除、清空）、删书 / 删用户清理
- [x] 2. 阅读器进入即记录；「历史」页（继续阅读、详情、移除、清空、加载更多）；菜单「历史」
- [x] 3. docs/api.md、CHANGELOG
- [x] 4. 验证：jest / vue-tsc / vitest；容器实测（TXT、EPUB、原生 PDF 打开顺序、回到上次位置、移除清空、手机布局）

# 书库管理区 + 手机阅读器底栏 + 点击翻页通用

- [x] 1. LibraryManageCard：平时是标题旁「导入与管理」按钮 + 下拉（扫描导入、AI 填充、待办，角标）；书库为空时展开成大卡片
- [x] 2. 阅读器窄屏：顶栏只留书名与进度，功能按钮移到底栏（与顶栏一起显隐），书架 / 详情进阅读设置
- [x] 3. 阅读设置「点击屏幕」tapPaging（默认开）：所有主题点左右翻页、中间菜单；跨章翻页条件同步
- [x] 4. 验证：vue-tsc / vitest；容器截图（书库宽屏 / 手机；阅读器手机：靛青系、夜间、墨水屏、关闭点击翻页；宽屏不变）
- [x] 5. 墨水屏窄屏去掉纸张左右黑框、隐藏滚动条

# 书页按钮排版 + 不规范 EPUB + 书库卡片误触 + 评分跟随封面（2026-11-12）

- [x] 1. （main）EPUB 尾部目录条目数写错时在内存修正后再打开（《鲸鱼女孩·池塘男孩》），单测
- [x] 2. （main）书库卡片：触屏不显示封面浮层，点卡片进书页；桌面浮层只在悬停时可点、只留「阅读」；删除挪到书页（管理员）
- [x] 3. （main）单本 AI 填充：选豆瓣封面按该书目重取评分（取不到清空），选默认封面清空评分，保持当前封面不动评分
- [x] 4. （main）CHANGELOG；合并 study
- [x] 5. （study）手机书页按钮：导图 / 笔记并排，按钮区不高过封面
- [x] 6. 验证：jest / vue-tsc / vitest；容器实测（打开那本书、手机书库点卡片、书页删除、填充换封面后评分、手机书页截图）

实测（本地开发服务 + 数据库副本）：《鲸鱼女孩·池塘男孩》扫描导入后 15 章正常阅读；手机书库点封面下半部分进书页（浮层 display:none）、
电脑悬停只有「阅读」；书页删除弹确认框（未真删，books/ 是真实目录）；接口实测评分：保持封面 8.1 不变、默认封面清空、换豆瓣封面 3.3→7.6；
study 手机书页按钮区 124px < 封面 147px，320px 宽隐藏导图 / 笔记图标仍放得下。

# 扫描时发现损坏 EPUB（feature/damaged-epub，2026-11-13）

- [x] 1. EPUB 健康检查模块（ok / repaired / damaged / unreadable，15 秒超时）
- [x] 2. 数据库字段 health_check_version / damage_reason、跳过记录表 scan_skipped_files
- [x] 3. 扫描接入：新文件损坏单独待审核；已入库书状态变化直接写库；文件读不了 / 已入库书超时视为本次未检查
- [x] 4. 损坏项单独成批、逐本导入或跳过（未选完 422）；自动模式损坏批次保持待审核
- [x] 5. 问题书籍 ?status=damaged、阅读器 409 说明原因、scan_health 提醒（只留最新一条）
- [x] 6. 前端：审核页「文件损坏」一栏、已自动修正标签、问题书籍「损坏」筛选、阅读器显示原因（瀑布流失败可重试）
- [x] 7. 文档与 CHANGELOG；临时库实测 10 个场景通过
- [x] 验证：jest 727 / vitest 166 / tsc / vue-tsc；终审修复（超时不误判好书、损坏书不当主书、提醒不堆积）
- [x] 合并 main / study（2026-11-15）

# AI 查证（feature/ai-lookup，2026-11-13）

- [x] 1. 豆瓣书目检索与条目页解析，外部检索共用节流（≥3 秒）
- [x] 2. 查证循环（search / open / confirm / no_book，再挑改编；8 次上限、认书 5 次）
- [x] 3. 接入真实检索、开关 `ai_lookup_enabled`（默认开）与兜底
- [x] 4. 单本预览接入查证：书名建议、进度接口 `/:id/ai-fill/progress`、apply 可改书名
- [x] 5. 批量填充接入查证（书名只进待确认，作者与文件名冲突当未确认）
- [x] 6. 设置开关与费用估算（×(1+4)）
- [x] 7. 前端预览弹窗进度与「查证过程」、书名行
- [x] 8. docs/api.md、docs/development.md、CHANGELOG
- [x] 9. 验证：jest 729 / vitest 174 / tsc / vue-tsc；库副本实测（单本预览、错标、关闭开关、批量 4 本、魔戒全集 / 三体全集 / 网文脚本、UI 截图）
- [x] 10. 实测发现的问题待定：每本实测 6～8 次 AI 调用（估算按 4）；检索词带作者名时豆瓣常返回 0 条，魔戒全集未能确认、三体全集确认成单本《三体》；确认书名可能带版本营销用语（已在 5f2746d / d0ac2ae 处理：检索词只写书名、套装保留整套名、确认书名去括号校验、估算改为每本 6 次）
- [x] 11. 合并 main / study（2026-11-15）

# 设置等处加官网指南链接（feature/guide-links）

- [x] `utils/links.ts` 集中定义指南（slug + 标题 + 锚点），新增 `GuideLink.vue`（显示标题 + 「官网免费云服务器、高峰期较慢」小说明）+ 单测
- [x] ① HTTPS 证书卡片说明 → remote-access-https
- [x] ② HTTPS 证书报错提示 → remote-access-https#常见报错
- [x] ③ 安装到桌面弹窗「需要 HTTPS」→ pwa-setup（替换原来指向官网首页的「查看说明」）
- [x] ④ AI 设置 › AI 插件 → ai-providers
- [x] ⑤ 站点公开地址提示 → remote-access-https
- [x] ⑥ 安装到桌面弹窗 iOS / 菜单安装步骤 → pwa-install
- [x] ⑦ 书库目录 → docker-compose 目录映射
- [x] ⑧ 用户菜单加「使用指南」→ 官网 /guides
- [x] 验证：vitest、vue-tsc、浏览器实测外观与链接；CHANGELOG [Unreleased]

# OPDS 书目源（计划：docs/superpowers/plans/2026-11-21-opds.md）

- [x] 1. OPDS 凭据服务与作废规则
- [x] 2. Basic 认证中间件
- [x] 3. 凭据管理接口（自助 + 管理员）
- [x] 4. Atom / OpenSearch XML 生成
- [x] 5. 目录查询
- [x] 6. EPUB 生成器
- [x] 7. 下载解析与转换缓存
- [x] 8. /opds 路由
- [x] 9. 网页端页面与用户管理
- [x] 10. 文档、更新日志与端到端实测
- [x] 验证：后端 jest 全绿 + tsc、前端 vitest + vue-tsc、本地 curl 实测各目录与下载、浏览器查看页面；真实阅读 App 实测待用户在 iPad 上做

# EPUB 兼容性测试集（issue #1 后续，计划见 ~/.claude/plans/declarative-toasting-book.md）

- [x] 1. 公共源文本（3 章，自写文本 + 每章唯一标记）与 `scripts/epub-fixtures/generate.sh`
- [x] 2. 生成真实工具样本：epub4j 4.2.3 / pandoc(EPUB3、EPUB2) / ebooklib / epub-gen-memory / Calibre → `backend/tests/fixtures/epub-tools/`
- [x] 3. `backend/tests/plugins/epub-compat.test.ts`：样本循环 + 人工边界用例
- [x] 4. 失败项逐个查根因修复（实际按「实体解码」「EPUB 解析容错」两个提交），没有需要大改的
- [x] 5. 必要时 HEALTH_CHECK_VERSION 2→3、CHANGELOG [Unreleased]
- [x] 6. 验证：jest 965 全绿（跑两遍）、tsc；源码起临时后端扫描 6 个样本→全部正常入库、阅读接口目录与正文正确（未做：全部样本重新生成后复测）

# 其他格式兼容性（EPUB 收尾后，按顺序各自出计划再做）

- [x] PDF：7 个样本（reportlab CID/TTF/扫描版、Chromium、Calibre、qpdf 两种加密）+ 截断；后端改用 pdfjs-dist 6.4.299（v1.10 取不出不嵌入字体的中文）；前情 / 问书无文字时明确报错。遗留：打开密码 / 截断的 PDF 仍作为正常书入库（归「健康检查扩展」）
- [x] TXT：Calibre / pandoc 真实样本 + so-novel 格式 + 编码 / 换行 / 标题边界（28 项）；修：GB18030 生僻字被写坏、UTF-16 无 BOM、开头大段英文、CR 换行、5 种标题写法（用户选择直接加进规则）。遗留：阅读 App 导出格式没有真实样本
- [x] 健康检查扩展到 TXT / PDF / UMD：book-health.ts（PDF 密码 / 截断 / 无页，UMD 打不开 / 无章节，TXT 空文件），HEALTH_CHECK_VERSION 4，阅读接口按原因提示。遗留：正常 UMD 的检查要等 UMD 样本
- [x] UMD：按规范重写块读取（#/$ 块、#83 偏移分章、#0B 截断补零、#82 封面去飞库 logo、截断/漫画/解压失败给原因）；规范生成器 + umd-compat 21 项
  - 真实样本：books/ 下 6 本 UMD（飞库网等）。修前：脂砚斋 82 章→246 段、易中天 6 章→5 章、每本末章带几千个 NUL；修后全对，其余章节与旧解析逐字一致
  - 遗留：漫画版 UMD 无样本，只报「暂不支持」
- [x] 测试偶发失败：pdf-compat / reader-damaged / book-health「Test environment has been torn down」
  - 根因：parser-pdf 用 new Function 包 import()；jest 同一 worker 依次跑多个测试文件时，V8 缓存同一段 Function 源码（第 2 次编译才入缓存），第 3 个及之后加载 parser-pdf 的文件拿到的函数把 import() 交给已结束的测试文件 → PDF 一字取不出。清 jest 缓存后 worker 分配变化，3/3 复现；最小复现：3 个只含同一句 new Function 的测试文件
  - 修复：importEsm 抽到 src/utils/import-esm.ts（生产不变），jest moduleNameMapper 换成 tests/helpers/import-esm.js（原生 import()）。修后冷缓存全量 3/3 无 PDF 失败，生产构建 node 实测读 PDF 正常
- [x] 测试偶发：encoding-atomic「does not touch UTF-8 files」得到 garbled
  - 根因：encoding.test.ts 就地改写仓库样本、每个用例后 writeFileSync 全部写回；encoding-atomic 并行复制样本时读到写了一半的 utf8-normal.txt（截断在多字节字符中间）
  - 修复：encoding.test.ts 每个用例前把样本复制到临时目录，只改副本；仓库样本只读
- [x] 测试偶发：epub-builder「事件循环不被长时间卡住」maxGap 1221〜1551ms
  - 根因：用墙钟间隔衡量；实测失败时 1.4 秒间隔里进程 CPU 只有 5ms → 全量并行时分不到 CPU，不是代码卡住（ZipWriter 全异步）
  - 修复：改量两次定时器间主线程自己的 CPU 时间（process.threadCpuUsage）；注入 500ms 忙等验证仍能抓到（测得 508ms）
  - 验证：全量 6 次（3 次清缓存）全部 1053/1053
  - [ ] 用户在本地容器里检查

# 大 TXT 打开慢 + 目录问题（《校花的贴身高手》86MB、《剑来》42MB）

- [x] 加载慢：根因是逐行 iconv 解码 + 每行正则（headingKey / 附言）+ 每行切 Buffer。改为按位置处理行、长行（>400 字节）不解码、UTF-8 字节级行首预筛（不像标题的行不解码）。本机 4.1s→0.4s、2.1s→0.2s；容器第一次打开目录 4.1s→0.40s
  - 验证：UTF-8 与转成 GB18030（走完整判断路径）目录逐项一致；书库全部 TXT 新旧对比，差异都是预期内的
- [x] 打开时无反应：useReader.chaptersLoading + 阅读页「正在读取文件…」（3 秒后补「文件较大…」），顶栏读取中不显示「1 / 0」。Chrome 注入 6 秒延迟实测
- [x] 目录：同编号标题按数值比较（第5章=第0005章=第五章）合并且保留第一个，并入的标题行读正文时去掉；标题末尾求票附言 stripTitlePromo；分隔线不算正文（卷名能识别为分卷）；分卷下章节标题去掉卷名前缀；正文首段标题换成目录显示的写法（前端才能隐藏）
  - 新增 8 项测试（parser-txt.test.ts）；后端 1061、前端 192 全绿
  - 追加（用户反馈《剑来》两个第二卷）：卷末说明「第X卷…结束/完结/完」算正文并结束分卷（VOLUME_END_RE、endsVolume）；重复标题取舍改为后一个在章名后多出文字（太极→太极图）才用后一个，以标点开头的水印（，到网址）不算；looksLikeSentence 加「有逗号且以句号结尾」（剑来 1 处、校花 2 处误判的正文句子）
  - 未处理（原文结构）：《校花》第一卷 7000 多章后又有「第一卷 神奇任务」，第二〜十卷是连续的空卷名

# 《鬼吹灯》部 / 卷目录（用户反馈「以前能分出第几部」）

- [x] 核实：1.8.2 / 1.8.3 对这个文件都是平铺（393 / 434 章），不是今天改坏的；原因是「第一部第一卷《精绝古城》」连写、单独一行「第二部」、卷名下带引言都认不出
- [x] PART_PREFIX_RE 拆出分部（同一部只开一次分组）、BARE_PART_RE；目录最多三层 部→卷→章；卷嵌入部的条件：部是连写出来的，或部后的第一个卷从第一卷重新编号（《诡秘之主》部卷同层不受影响）；只在嵌卷的部里放宽「卷名下有引言也算分卷」（其他书放宽会把《理智与情感》里漏了「第」的章节误认成卷）
- [x] 验证：新增 2 项测试；书库对比只有《鬼吹灯》变化
- [x] 《凡人修仙传》（理智与情感.txt）相邻重复章节：1.8.2 起就有（不是回归）。合并比较只比章号（chapterUnitNumber），两标题间只夹 ≤2 行且 ≤40 字的杂行也合并。相邻重复 5→0，其他书不变
  - 原文问题未处理：两套编号（第149章 / 第二百一十九章）交错、第 220〜245 章整段出现两次
- [x] 《凡人修仙传》「第二章 青牛镇」下又一个「第2章」：1.8.0 / 1.8.2 都如此（不是回归）。只有编号、编号不大于前一个带名章节的标题记为候选，全书候选 ≥2 且 ≥10% 才并入上一章（另一套编号成套出现），零星的当打错章号照常成章（校花「第817章」）。凡人 4753→2522，其他书不变
- [ ] AI 整理目录和分章（用户确认范围：目录和分章，不含正文）——设计讨论中

# ⏸ 追更提醒（待用户考虑，暂不做）

- [ ] 扫描时发现同一本书章节变多 → 书架角标「更新 N 章」+ 铃铛提醒
  - 用户顾虑（2026-12-03）：书库大多是下载的整本，追更没有时效性；想好再说

# AI 整理先认标题写法（feat/heading-patterns，2026-12-03 完成）—— 后续事项

- [ ] 逐批判断 MiniMax 请求头超时：《凡人修仙传》两次在第 12 / 15 批（每批 300 行）`UND_ERR_HEADERS_TIMEOUT` 重试 3 次后失败。建议：超时时对半拆批重试、放宽 headersTimeout 或改流式、支持从已完成批次续跑
- [ ] 《凡人修仙传》在网络好时再完整整理一次，与 2463 章的旧整理版对比（认写法这一步已确认补出 0 行）
- [ ] 测试补充：摘要排序 / 「第 N 段」文案 / 15000 截断；stripSamples 用真实摘要输出；blockedFallback 的 ai_pattern 映射；toc-check 状态过滤与版本升级重查；重复 + 目录可疑的问题书籍行
- [ ] 小问题：摘要最后截断可能切断样例行；AI 反馈里的行号比摘要少 1；全书定卷首章无行内卷名时卷标题显示「第N卷 上卷」；书开头带目录块时空章比例偏高可能拒掉正确写法（真书调参时留意）

# 1.11.3：生成强密码 + PDF 适应整页 + 容器非 root（分支 feature/pwd-gen-pdf-fit-nonroot）

起因：飞牛用户反馈（密码规则刁钻、PDF 一页要上下滑）+ 飞牛 FAQ「Web 服务长期以 root 运行不能上架」

- [x] 1. 改密码页加「生成强密码」：16 位、四类字符必含、crypto 随机；填入两栏+明文显示+复制按钮；规则不改
- [x] 2. PDF 适合高度/适合宽度：复用漫画的 imageFit 设置（默认适合高度），PdfPage 按宽高比限制最大宽度（预留 150px）；PDF 下「页面宽度」改叫「页面缩放」
- [x] 3. 容器非 root：docker-entrypoint.sh（设了 PUID/PGID 才 chown /app/data 并 setpriv 降权；未设=现状 root）
- [x] 4. 飞牛 compose 加 PUID=${TRIM_UID} PGID=${TRIM_GID}
- [x] 5. 验证：前端 336 测试绿、vue-tsc/后端 tsc 0；本机镜像：无 PUID=root、1.11.0 root 数据→PUID=1000 属主自动修正+可写（改密码成功）；浏览器实测生成/复制/PDF 两种适配+手机宽度
- [x] 6. 飞牛实测（家里 fnos-test 192.168.100.2，rc1 镜像 dls7788/easy-reader:1.11.3-rc1 仅 amd64）：
  - TRIM_UID/GID 在 compose 可解析（PUID=999 PGID=991），容器 PID1 Uid/Gid=999/991
  - 1.11.2(root)→rc1 手动升级：书库保留、登录/导入可写；root 写的「外部书源」文件所有者变 easy-reader
  - 文件管理器（NAS 用户）可彻底删除导入的书
  - 自定义路径 /vol1/1000/rc-books：未授权→导入「保存失败」；应用设置→访问权限 加该目录(读写)后应用用户可建/写/读/改名
  - 坑：应用中心版不能被手动包覆盖（须先卸载）；卸载保留应用数据
  - 另发现（与本次无关）：受保护 fetch 访问 gutenberg 时好时坏（root 下同样 fetch failed）；fetch.ts run() 把落盘 fs 错误也归成 network「连不上」
- [x] 6b. rc2（入口脚本加「书库对 PUID 不可读写 → 退回 root 并提示」、向导加授权提示+默认密码加粗、fs 错误报「保存失败」不再报「连不上」）飞牛复测：
  - 老用户自定义路径未授权（1.11.2 装 /vol1/1000/rc-books，建书+书架+读到第二章）→ 升级 rc2：日志出退回提示、继续 root；书库/书架/进度/目录与升级前完全一致
  - 再到访问权限加 rc-books(读写) → 重启：无退回提示（以 999 运行），状态仍一致（这一步即默认路径用户走的 chown+降权路径）
  - 结论：升级后用户无感；未授权者只是保持原样 root 运行
  - 后端 npm test 130 套 1603 全绿（npx jest 会有 24 个 pdf 假失败，须用 npm test）
- [x] 6c. 绿联 DH2600（UGOS Pro，项目=compose，按 ugreen-docker 指南的做法，测试项目 er-rc-up / er-rc-new）：
  - 升级：1.11.2 建书+书架+读到第二章 → 改镜像 1.11.3-rc2 重新部署（勾拉取最新镜像）：书库/书架/进度/目录一致，可写；未设 PUID 照旧 root
  - 新装 rc2：首次登录强制改密码页正常，生成强密码填两栏+明文、HTTP 下复制可用（execCommand 兜底），提交后进书库
  - 绿联创建页面提示 PUID=1000 PGID=10：书库属 1000:10 时加上这两行重新部署 → PID1 Uid/Gid=1000/10，数据目录自动改属主，状态一致可写
- [ ] 7. 回复飞牛用户（更正版草稿）

# 发版 1.11.3（看书版 + 学习版 + 官网 + 商店）

- [x] 删除绿联测试项目 er-rc-up / er-rc-new（含文件夹）
- [x] 看书版：release/1.11.3 合并分支 → CHANGELOG/版本号/release-notes → bump.sh --build（飞牛 compose 镜像 1.11.3）→ 测试 → main ff → tag v1.11.3 → push
- [x] 学习版：study worktree 合并 → 版本号/CHANGELOG → 测试 → tag study-v1.11.3 → push
- [x] 官网：同步两份更新日志 + 指南改动（docker-compose / promo-app-stores）→ push（自动部署）→ IndexNow
- [x] CasaOS PR #1198 分支更新到 1.11.3
- [x] 等 CI 镜像 1.11.3 双架构就绪 → 飞牛开发者平台上传 x86/arm fpk 并提交审核（12-06 10:2x 提交，审核中）
- [ ] 飞牛 1.11.3 审核通过后：回复飞牛用户（密码规则保留+生成强密码、PDF 适合高度）

# AI 额度订阅（暂缓：等用户多了再开发）

方向（12-06 定）：程序仍 MIT 免费；提供 AI 中转服务，用户不用自己申请 DeepSeek / MiniMax 的 API Key，买了就能用（按月或额度包），赚 token 差价。收费点放在 AI 和学习功能，不放在找书、看书上。

- [ ] 开工条件：匿名使用统计里的活跃实例到几千（12-06：Docker Hub 拉取看书版约 3.4 万、学习版约 9 千次，含重复拉取；飞牛累计安装 111）
- [ ] 先加赞助入口（爱发电 / GitHub Sponsors / 微信赞赏）试探付费意愿（待用户定）
- [ ] 平时积累 AI 用量场景：发现「用 AI 更方便」的功能点就提给用户，同意后加进应用
- [ ] 届时出方案：中转架构、额度计量与防滥用、成本测算、定价、小范围试点

## 候选 AI 功能：人物卡 / 事件卡 / 地点卡（看书版，12-06 用户认可）

长篇网文读到几百章容易忘「这人是谁、这事怎么回事、这地方在哪」。阅读时点一下名字，AI 只根据**已读章节**给出卡片，不剧透。使用频繁、单次消耗不大，适合将来按额度收费。

- [ ] 人物卡：身份、和主角及其他人物的关系、到当前章为止的主要经历、首次出场章节（可跳转）
- [ ] 事件卡：起因、经过、结果（只到当前章）、涉及的人物和地点、相关章节
- [ ] 地点卡：所属势力或区域、发生过的事件、出现过的人物、首次出现章节
- [ ] 待设计：怎么识别名字（AI 抽取实体建索引，还是用户划选后查询）；按「书 + 已读到的章节」缓存结果，避免重复消耗；三种卡片互相跳转；和已有的前情提要、问书怎么共用上下文
- [ ] 待评估：长书的 token 成本（全书建索引 vs 按需查询）、本地模型（Ollama）能否胜任

## 候选 AI 功能：划线自动出复习题（学习版，12-06 用户认可）

把用户的划线和批注变成复习题，按间隔复习的节奏推送（主动回忆 + 间隔复习，竞品对比文档里提过的学习版核心特色）。让学习版有自己的特色，用量也稳定，适合将来按额度收费。

- [ ] 出题：根据划线原文 + 批注 + 上下文，生成问答题 / 填空题 / 选择题，答案附原文出处（可跳回书中位置）
- [ ] 复习：按间隔复习安排（如 1、3、7、15 天），用户自评「记得 / 模糊 / 忘了」调整下次时间；每日复习入口和数量提醒
- [ ] 待设计：什么时候出题（划线后自动 / 用户手动 / 每天批量）；题目可编辑、可删除；和已有的笔记整理、学习导图怎么衔接；题目按书和章节归类
- [ ] 待评估：每条划线出题的 token 消耗、批量出题降成本、本地模型能否胜任

# ⏸ 飞牛版更新提醒开关（下次飞牛上传大版本时一起做，12-07 用户确认）

背景：修订版（如 1.11.4）不上传飞牛（审核太慢，只发大版本），但站内更新检查读 GitHub 的 CHANGELOG，飞牛用户铃铛里会看到「有新版本」，应用中心却没有更新可装（飞牛 compose 镜像固定为上传时的版本）。

- [x] 飞牛 compose（deploy/stores/fnos/easy-reader/app/docker/docker-compose.yaml）加环境变量，标明「应用中心安装」（变量名待定，如 `INSTALL_CHANNEL=fnos`）
- [x] 更新检查（backend/src/services/update-check.ts + NotificationBell.vue / Settings.vue）：有这个变量时修订版不提醒；大版本提醒文案改成「请在飞牛应用中心更新」，不出现 docker 命令
- [x] 测试：有 / 无该变量两种情况的提醒结果（单测）（12-08 定名 INSTALL_CHANNEL=fnos，随 1.11.5 上传）
- [x] 飞牛测试机装新包实测铃铛（12-08 测试机 1.11.0→1.11.5 覆盖升级，channel=fnos、无误报；已提交审核）
- [x] 安装向导书库目录加提示「只选专门放书的文件夹」（12-08 已改 wizard/install，随大版本上传生效）
- [ ] 随下一个飞牛大版本一起上传（manifest / compose 版本号照常改）

# 飞牛用户反馈修正（12-08，分支 fix/fnos-feedback-20261208，目标修订版 1.11.5）

反馈原文：①强密码要求太严 ②PDF 一页太长 ③超过 100MB 的 PDF 打不开（目录能出来）④全屏时每页固定 24 本，最后一行空着

- [x] ① 改密码页加「使用简单密码」选项：勾选时弹警告说明坏处，同意后只要求「至少 8 位、不能是 admin123、两次一致」；不勾仍是强密码。后端 /auth/password 加 allowWeak 参数，各自用对应规则校验（管理员重置别人密码仍只收强密码）
- [ ] ② 不改代码：回复里说明阅读设置「PDF 页面 → 适合高度 / 适合宽度」（新版本才有）
- [x] ③ PDF 改分段读取：后端 /reader/:id/raw 支持 Range（206）；前端用 pdf.js PDFDataRangeTransport 经 axios 按需取片段（沿用令牌续期），disableAutoFetch；服务器不支持 Range 时退回整本下载。iframe 原生模式整本下载取消 30 秒超时
- [x] ④ 书库每页数量按每行能放几本取「约 24 本且排满整行」，窗口变宽变窄时按当前第一本书换算页码重新取
- [x] 测试：后端（密码规则、/auth/password allowWeak、raw Range 206/416）、前端（规则工具、分页计算、Range 解析）；本机容器实测 100MB+ PDF、改密码、书库全屏
  - 实测：130MB/130 页 PDF 打开只下 9.5MB（64KB 片段；256KB 时 35MB），跳第 100 页再取 1 个请求；简单密码 123456 改后可登录；书库 10 列 30 本 / 7 列 28 本 / 3 列 24 本均整行
  - 未实测：iframe 原生 PDF 模式（只是取消 30 秒超时）
- [ ] 回复飞牛用户（含②的说明）
