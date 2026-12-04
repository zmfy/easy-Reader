# 应用商店上架

| 目录 | 商店 | 状态 |
|---|---|---|
| `common/` | 各商店共用素材（元数据、compose、文案、图标、截图） | ✅ |
| `unraid/` | Unraid Community Applications | ✅ 2026-12-03 已提交并自动批准（仓库 zmfy/unraid-templates，商店显示名 zmfy's Repository） |
| `casaos/` | CasaOS / ZimaOS 应用商店 | ✅ 2026-12-03 已提 PR [#1198](https://github.com/IceWhaleTech/CasaOS-AppStore/pull/1198)（已更新到 1.11.0），等审核 |
| — | BigBear CasaOS（第三方商店） | ❌ 跳过：作者已把仓库设为私有（GitHub 404），无法投稿 |
| `fnos/` | 飞牛 fnOS：官方应用中心 + 社区商店 conversun/fnos-apps | 🟡 官方包已在 fnOS 实机测过（安装/启停/升级/卸载），待上传开发者平台；社区包待实测后提 PR |

**前提**：模板里的图标、截图引用的是本仓库 `main` 分支的 raw 链接（`deploy/stores/common/...`），**先把 `deploy/stores/` 推到 GitHub** 再去提交。

## 发版时

CHANGELOG 写好新版本的节之后，运行：

```bash
bash deploy/stores/bump.sh X.Y.Z          # 加 --build 顺便打飞牛 fpk
```

它会一次改好 `common/`、CasaOS compose（镜像、`version`、`update_at`、中英文 `release_notes`）、飞牛 manifest（`version`、`changelog`）和飞牛 compose 的镜像 tag，可以重复运行。商店里显示的更新说明写在 `release-notes/X.Y.Z.md`（`zh:`、`en:` 下各几条短句）；没有这个文件时，中文从 CHANGELOG 自动摘要、英文只放更新日志链接，脚本会提示补写。

改完以后还要手动做的：CasaOS 推 fork 提 PR（见下），飞牛到开发者平台上传 fpk。Unraid、fnos-apps 社区商店不用管。


---

## Unraid

商店要求仓库**根目录**有 `ca_profile.xml` 和 `LICENSE`，所以单独建一个公开仓库，把 `unraid/` 的内容放在仓库根目录。

1. 在 GitHub 建公开仓库 **`zmfy/unraid-templates`**（换名字的话，同步改 `templates/easy-reader.xml` 里的 `<TemplateURL>`）。
2. 把 `unraid/` 下的 `LICENSE`、`ca_profile.xml`、`templates/easy-reader.xml` 推到该仓库的 `main`。
3. （推荐）在 Unraid 论坛开一个支持帖，把链接填进 `ca_profile.xml` 的 `<Forum>` 和模板的 `<Support>`（目前先用 GitHub Issues）。
4. 打开 <https://ca.unraid.net/submit/new>，用 Unraid 账号登录，填仓库地址，依次跑 **Validate** 和 **Scan**，有问题改完重新提交。

模板要点：
- 镜像用 `latest`（Unraid 用户习惯在 Docker 页「有更新」一键升级），**发版时不用改模板**。
- 分类填的是 `MediaServer:Books`。官方建议用 Apps 里的 Application Categorizer 插件确认分类，提交时如果校验报错就按提示改。
- 端口 8080→3000；HTTPS（8443→3443）、`JWT_SECRET`（掩码显示）、`TRUST_PROXY`、`USAGE_STATS` 放在「高级」里。

## CasaOS / ZimaOS

1. Fork <https://github.com/IceWhaleTech/CasaOS-AppStore>，新建分支。
2. 把 `casaos/Apps/EasyReader/` 整个复制到 fork 仓库的 `Apps/EasyReader/`（compose、`icon.png`、`thumbnail.png`、`screenshot-1〜3.png`）。
3. 提 PR，说明「新应用」以及验证方法（例：「在 CasaOS 上自定义安装测试过，`docker compose config -q` 通过」）。CI 会检查 `name`、`x-casaos.id` 的格式和 `docker compose config`。
4. 官方 PR 可能排队较久。（第三方商店 BigBear CasaOS 原本也能投，但 2026-12 起作者已把仓库设为私有，暂时投不了。）

模板要点：
- `x-casaos.id` 用官网域名反写：`uk.ucool.easyreader`。
- 图标、截图的链接写的是官方仓库的 jsDelivr 地址（`IceWhaleTech/CasaOS-AppStore@main/Apps/EasyReader/...`），合并之前打不开是正常的，官方的应用都这么写。
- 书库目录：`/DATA/Media/Books`；数据目录：`/DATA/AppData/$AppID/data`。
- 镜像是**固定版本**，商店靠 `version` 判断升级 → **每次发版要提 PR**：`bump.sh` 改好本目录的 compose 后，在 `~/projects/CasaOS-AppStore` 从 `upstream/main` 新建分支，把 `Apps/EasyReader/docker-compose.yml` 拷过去，推 fork 后提 PR。

## 飞牛 fnOS

有两个渠道，要的东西不一样：

| 渠道 | 提交什么 | 在哪 |
|---|---|---|
| **官方应用中心** | 用开发者证书签名的 `.fpk`（x86、arm 各一个） | 本目录 `fnos/`，`bash deploy/stores/fnos/build.sh` 用官方 `fnpack` 签名打包到 `fnos/dist/`（不进库） |
| **社区商店** [conversun/fnos-apps](https://github.com/conversun/fnos-apps) | 源目录 `apps/easy-reader/` + `scripts/apps/easy-reader/`，由它的 CI 打包、每天跟上游版本 | 本机 `~/projects/fnos-apps`，分支 `add-easy-reader`（已本地提交，未推送） |

`fnos/easy-reader/` 的结构（fpk = tar.gz）：

- `manifest`：应用信息。`platform` 只能填一个值，所以 x86、arm 各出一个包；`checksum` 由 fnpack 打包时填。
- `config/resource`：只用官方文档里有的 `data-share`、`docker-project`。社区包常见的 `port-config` + `.sc` 不在官方文档里，fnpack 也不会把 `.sc` 打进包，所以不用（实测去掉后 8380 照常访问）。
- `app/docker/docker-compose.yaml`：端口 `${TRIM_SERVICE_PORT}`（manifest 的 `service_port`，**8380**，避开 8080 的常见冲突），数据 `${TRIM_PKGVAR}/data`，书库 `${wizard_books_dir:-${TRIM_DATA_SHARE_PATHS:-${TRIM_PKGVAR}/books}}`（向导填的路径 > 数据共享目录「应用文件/EasyReader」> 应用数据目录下的 books）。**应用中心自己解析 compose、不读 `docker/.env`**，所以变量直接写在 compose 里；向导变量升级后仍保留。
- `cmd/`：生命周期脚本，除 `main`（只报告容器状态）外都是 `exit 0`。实测：`install_callback` 在容器创建**之后**才跑，脚本以应用用户（非 root）运行、碰不到 docker.sock；启停只 stop/start 不重建容器，只有升级会按新 compose 重建——所以别指望在回调里改 compose/.env 来影响挂载。
- `wizard/install`：安装向导（默认账号提示 + 书库目录）。没有做「卸载时清除数据」：容器以 root 写文件，应用用户删不掉，保持系统默认（卸载保留数据）。
- 图标：`ICON.PNG` 64、`ICON_256.PNG` 256，官方要求正方形直角，由 `common/icons/icon-maskable-512.png` 裁切缩放。

**发版时**：`bump.sh X.Y.Z --build` 改好版本号、更新说明并出包（build.sh 会检查 manifest 和镜像 tag 一致）→ 到开发者平台上传新包。社区商店的 CI 自动跟上游 release（只认 `vX.Y.Z`，不认 `study-v*`），不用管。

**投稿前还差**：

1. ~~官方包实机测试~~ ✅ 2026-12-03 在 PVE 上的 fnOS 虚拟机测过：向导留空 / 填路径、打开网页、启停、1.10.3→1.11.0 升级（书库和登录保留）、卸载（数据保留）。社区包（同 appname，要先卸载官方包）还没在 fnOS 上装过。
2. 社区商店：在 fnOS 上跑 fnos-apps 的 L1〜L3 测试（`scripts/test/static-check.sh easy-reader`、`verify-fpk.sh`、`run-fpk-tests.sh`；L1 需要 `jq`），fork 后推分支、提 PR，PR 里贴测试输出。
3. 官方应用中心（2026-12-04）：开发者账号已激活；证书已签发（有效期到 2027-12-04，私钥和证书在本机 `~/.fnos-signing/`，不进库，换机器要自己带过去）；已创建应用（包名 `easy-reader`）并上传 1.11.0 的 x86、arm 签名包，解析通过；签名包已在 fnOS 实机重新装过（手动安装仍提示「未知发布者」；同版本不能覆盖安装，要先卸载）。12-04 已上传 8 张商店截图（`fnos/store-screenshots/`，演示环境公版名著）并提交审核，状态「审核中」（结果会发邮件）；审核通过后要在开发者中心手动点「发布上线」。

## 已做的验证（2026-12-03）

- Unraid XML、`ca_profile.xml` 格式正确；按模板参数启动容器，首页 200、`/health` 正常。
- CasaOS：按官方校验脚本（`.github/actions/validate-compose`）的规则检查了 `name`、`id` 的格式和 `docker compose config -q`，均通过；按模板启动的容器健康检查为 healthy。
- 飞牛官方包：fnOS 实机测试见上。安装指南用的截图在 `fnos/guide/`。
- 飞牛：两个 fpk 结构、manifest（platform、checksum）检查通过；用模拟的 TRIM_* 环境变量跑了 install/upgrade 回调和 status，compose 实际启动后首页、`/health` 均 200。fnos-apps 侧用它的 `build-fpk.sh` 成功出包，脚本语法、JSON 检查通过；L1 static-check 因本机没有 jq 未跑。
- 都是用本地构建的镜像代替 Docker Hub 镜像测试的。没有在真实的 Unraid / CasaOS 系统上安装过，提交前最好在真机上装一次。
