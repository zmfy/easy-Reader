# 应用商店通用素材

上架 Unraid / CasaOS / 1Panel / 飞牛等应用商店时共用的素材。各商店的模板都从这里取，**不要在各模板里各写一份不同的描述**。

| 文件 | 用途 |
|---|---|
| `app-meta.yml` | 元数据的唯一来源：名称、版本、镜像、端口、卷、环境变量、链接、分类 |
| `docker-compose.yml` | 标准 compose（固定版本号），各商店模板以它为底稿 |
| `description.md` | 中英文文案：一句话 / 一段话 / 功能要点 / 安装后提示 / 截图说明 |
| `icons/logo.svg` | 矢量 Logo |
| `icons/icon-512.png` | 512×512，CasaOS / Unraid / 飞牛等 |
| `icons/logo-180.png` | 180×180，1Panel（要求约 180×180） |
| `icons/icon-192.png`、`icons/icon-maskable-512.png` | 备用（圆角裁切的平台用 maskable） |
| `screenshots/01〜08-*.png` | 截图，1600×1000（手机图 780×1688），均使用公版书 |

## 发版时要做的

1. 改 `app-meta.yml` 的 `version` 和 `docker-compose.yml` 的镜像 tag。
2. 各商店模板里的版本号同步改掉（模板做出来以后，再考虑用脚本一次改完）。

## 注意

- 截图来自官网（`easyReader-site/frontend/public/screenshots/`），界面大改时一起更新。
- 截图里的书封面是豆瓣上的出版社封面，商店审核一般没问题；如果被要求换，改用默认封面重截。
- 09〜12 是「TXT 目录 AI 整理」的截图（2026-12-03 用 1.10.3 + MiniMax 实际跑出来的结果）。样本是 `docs/西游记.txt`（公版）的副本，用 `tools/make_messy_xyj.py` 只改了 100 个标题行、正文一字未动：去掉「上卷 / 下卷」前缀，第 13～40 回改成「13、」这种阅读器规则认不出的编号。对外宣传时**不要说成是网上下载的原样文件**，可以说「模拟常见的混乱目录」。
- 重截方法：用 `make_messy_xyj.py` 生成样本 → 临时容器（`USAGE_STATS=off`）扫描导入 → 阅读器目录抽屉「目录不对？让 AI 整理」→ 审核页执行 → 用 1 倍缩放的无头 Chrome 截图（日常用的 Chrome 页面缩放是 80%，细线条图标会画坏）。
- 发现的问题：`docs/西游记.txt` 原样的「上卷 第一回…」格式，阅读器的章节规则和 AI 整理的候选行规则（`txt-organize/candidates.ts`，要求行首是「第」等）**都认不出**，整本书只能被切成 15 个「第 N 段」。真实书源里「上卷 / 下卷 / 中卷 + 第X回」的写法不少，值得另外修。
