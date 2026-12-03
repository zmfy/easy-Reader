# 应用商店上架

| 目录 | 商店 | 状态 |
|---|---|---|
| `common/` | 各商店共用素材（元数据、compose、文案、图标、截图） | ✅ |
| `unraid/` | Unraid Community Applications | ✅ 2026-12-03 已提交并自动批准（仓库 zmfy/unraid-templates，商店显示名 zmfy's Repository） |
| `casaos/` | CasaOS / ZimaOS 应用商店 | 草稿，待提交 |

**前提**：模板里的图标、截图引用的是本仓库 `main` 分支的 raw 链接（`deploy/stores/common/...`），**先把 `deploy/stores/` 推到 GitHub** 再去提交。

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
4. 官方 PR 可能排队较久，可以同时把同一份 compose 提给第三方商店 BigBear CasaOS。

模板要点：
- `x-casaos.id` 用官网域名反写：`uk.ucool.easyreader`。
- 图标、截图的链接写的是官方仓库的 jsDelivr 地址（`IceWhaleTech/CasaOS-AppStore@main/Apps/EasyReader/...`），合并之前打不开是正常的，官方的应用都这么写。
- 书库目录：`/DATA/Media/Books`；数据目录：`/DATA/AppData/$AppID/data`。
- 镜像是**固定版本**（`1.10.3`），商店靠 `version` 判断升级 → **每次发版要提 PR 更新** `image`、`version`、`update_at`、`release_notes`。

## 已做的验证（2026-12-03）

- Unraid XML、`ca_profile.xml` 格式正确；按模板参数启动容器，首页 200、`/health` 正常。
- CasaOS：按官方校验脚本（`.github/actions/validate-compose`）的规则检查了 `name`、`id` 的格式和 `docker compose config -q`，均通过；按模板启动的容器健康检查为 healthy。
- 两者都是用本地构建的镜像代替 Docker Hub 镜像测试的。没有在真实的 Unraid / CasaOS 系统上安装过，提交前最好在真机上装一次。
