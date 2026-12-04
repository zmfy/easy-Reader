#!/bin/bash
# 发版时一次改好各应用商店模板的版本号和更新说明
# 用法：bash deploy/stores/bump.sh X.Y.Z [--build]
#   --build  改完顺便打飞牛 fpk（deploy/stores/fnos/build.sh）
#
# 改动的文件：
#   common/app-meta.yml、common/docker-compose.yml            版本号、镜像 tag
#   casaos/Apps/EasyReader/docker-compose.yml                 镜像 tag、version、update_at、release_notes（中英）
#   fnos/easy-reader/manifest、app/docker/docker-compose.yaml version、changelog、镜像 tag
# Unraid 模板用 latest，不用改。
#
# 更新说明来源：
#   release-notes/X.Y.Z.md（推荐，商店里显示的短句）：
#       zh:
#       - 离线阅读：……
#       en:
#       - Offline reading: ...
#   没有这个文件时：中文从 CHANGELOG.md 的「## [X.Y.Z]」节自动摘要（每条取模块名 + 第一句），
#   英文只放更新日志链接，并提示补写。
# 日期取 CHANGELOG.md 里该版本节标题上的日期。可以重复运行，结果相同。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

VERSION="${1:-}"
BUILD=0
[ "${2:-}" = "--build" ] && BUILD=1
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "用法：bash deploy/stores/bump.sh X.Y.Z [--build]" >&2; exit 1; }

python3 - "$ROOT" "$VERSION" <<'PY'
import re, sys
from pathlib import Path

root, ver = Path(sys.argv[1]), sys.argv[2]
stores = root / 'deploy/stores'

def read(p): return p.read_text(encoding='utf-8')
def write(p, s): p.write_text(s, encoding='utf-8')

def sub_once(text, pattern, repl, path, flags=0):
    new, n = re.subn(pattern, repl, text, count=1, flags=flags)
    if n != 1:
        sys.exit(f'找不到要改的位置：{path} /{pattern}/')
    return new

# ---- CHANGELOG 里这个版本的节 ----
cl = read(root / 'CHANGELOG.md')
m = re.search(r'^## \[' + re.escape(ver) + r'\] - (\d{4}-\d{2}-\d{2})\n(.*?)(?=^## \[|\Z)', cl, re.S | re.M)
if not m:
    sys.exit(f'CHANGELOG.md 里没有「## [{ver}] - 日期」这一节，先写更新日志再运行')
date, section = m.group(1), m.group(2)

# ---- 更新说明 ----
warn = []
notes_file = stores / 'release-notes' / f'{ver}.md'
zh, en = [], []
if notes_file.exists():
    cur = None
    for line in read(notes_file).splitlines():
        s = line.strip()
        if s in ('zh:', 'en:'):
            cur = zh if s == 'zh:' else en
        elif s.startswith('- ') and cur is not None:
            cur.append(s[2:].strip())
if not zh:
    for item in re.findall(r'^- (.+)$', section, re.M):
        item = item.replace('【需操作】', '')
        mm = re.match(r'\*\*(.+?)\*\*[：:]\s*(.*)', item)
        head, body = (mm.group(1), mm.group(2)) if mm else ('', item)
        first = re.split(r'[。；]', body)[0]
        if len(first) > 40:   # 太长就在逗号处截断
            cut = first[:40]
            first = cut[:cut.rfind('，')] if '，' in cut else cut
        zh.append(f'{head}：{first}' if head else first)
    warn.append(f'中文更新说明是从 CHANGELOG 自动摘要的，建议写进 {notes_file.relative_to(root)} 润色')
if not zh:
    sys.exit(f'CHANGELOG.md 的 [{ver}] 节里没有条目')
if not en:
    en = ['See the changelog: https://easyreader.ucool.uk/changelog']
    warn.append(f'没有英文更新说明，CasaOS 里先放更新日志链接；在 {notes_file.relative_to(root)} 的 en: 下补写后重新运行')
for s in zh + en:
    if '"' in s or '\n' in s:
        sys.exit(f'更新说明里不能有双引号或换行：{s}')

changed = []
def update(rel, fn):
    p = stores / rel
    old = read(p)
    new = fn(old, p)
    if new != old:
        write(p, new)
        changed.append(rel)

# ---- common ----
update('common/app-meta.yml', lambda t, p: sub_once(t, r'^version: .*$', f'version: {ver}', p, re.M))
update('common/docker-compose.yml', lambda t, p: sub_once(t, r'(image: dls7788/easy-reader:)\S+', r'\g<1>' + ver, p))

# ---- CasaOS ----
def casaos(t, p):
    t = sub_once(t, r'(image: dls7788/easy-reader:)\S+', r'\g<1>' + ver, p)
    t = sub_once(t, r'^(  version: )".*"$', rf'\g<1>"{ver}"', p, re.M)
    t = sub_once(t, r'^(  update_at: )".*"$', rf'\g<1>"{date}"', p, re.M)
    block = '  release_notes:\n    en_US: |-\n' + ''.join(f'      - {s}\n' for s in en) \
          + '    zh_CN: |-\n' + ''.join(f'      - {s}\n' for s in zh)
    t = sub_once(t, r'^  release_notes:\n(?:    .*\n|\n)*?(?=^  \S)', lambda _: block, p, re.M)
    return t
update('casaos/Apps/EasyReader/docker-compose.yml', casaos)

# ---- 飞牛 ----
def fnos_manifest(t, p):
    t = sub_once(t, r'^(version\s*=\s*).*$', r'\g<1>' + ver, p, re.M)
    line = '；'.join(zh)
    return sub_once(t, r'^(changelog\s*=\s*).*$', lambda mm: mm.group(1) + line, p, re.M)
update('fnos/easy-reader/manifest', fnos_manifest)
update('fnos/easy-reader/app/docker/docker-compose.yaml',
       lambda t, p: sub_once(t, r'(image: dls7788/easy-reader:)\S+', r'\g<1>' + ver, p))

print(f'版本 {ver}（{date}）')
print('已修改：' + ('、'.join(changed) if changed else '无（已经是这个版本）'))
for w in warn:
    print('注意：' + w)
PY

if command -v docker >/dev/null 2>&1; then
    AppID=easy-reader TZ=Asia/Shanghai docker compose -f "$HERE/casaos/Apps/EasyReader/docker-compose.yml" config -q \
        && echo "CasaOS compose 校验通过"
fi

if [ "$BUILD" = 1 ]; then
    bash "$HERE/fnos/build.sh"
fi

cat <<EOF

接下来：
  - CasaOS：在 ~/projects/CasaOS-AppStore 从 upstream/main 新建分支，把 casaos/Apps/EasyReader/docker-compose.yml 拷过去，推 fork 后提 PR
  - 飞牛：bash deploy/stores/fnos/build.sh（或加 --build），把 dist/ 里的 fpk 上传到开发者平台
EOF
