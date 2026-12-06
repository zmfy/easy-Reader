#!/bin/sh
# 容器入口：设了 PUID（可选 PGID）时以该用户运行服务，不设则和以前一样以 root 运行。
# 飞牛等 NAS 要求服务不以 root 长期运行，并且书库里新建的文件要归应用用户所有，否则在文件管理器里改不了、删不了。
set -e

case "${PUID:-}" in
  ''|0) exec "$@" ;;
  *[!0-9]*) echo "PUID 必须是数字：$PUID" >&2; exit 1 ;;
esac
PGID="${PGID:-$PUID}"
case "$PGID" in
  *[!0-9]*|'') echo "PGID 必须是数字：$PGID" >&2; exit 1 ;;
esac

if [ "$(id -u)" = "0" ]; then
  DATA="${DATA_DIR:-/app/data}"
  BOOKS="${BOOKS_DIR:-/app/books}"
  mkdir -p "$DATA"
  # 旧版以 root 运行时写下的文件：只修正属主不对的（数据目录全部；书库里只修程序自己建的「外部书源」，不碰用户的书）
  for dir in "$DATA" "$BOOKS/外部书源"; do
    [ -d "$dir" ] || continue
    find "$dir" \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown -h "$PUID:$PGID" {} +
  done
  # 书库目录该用户读写不了（如飞牛上填了自定义路径但没授权）：保持以前的 root 运行，升级后照常能用
  if ! setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- sh -c 'test -r "$1" && test -w "$1" && test -x "$1"' _ "$BOOKS"; then
    echo "书库目录 $BOOKS 对 UID $PUID 不可读写，继续以 root 运行。飞牛：在「应用中心 → 简单书房 → 应用设置 → 访问权限」添加该文件夹（读写）后重启应用，即可改为应用用户运行" >&2
    exec "$@"
  fi
  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- "$@"
fi

# 已经用 docker run --user 等方式以非 root 启动：无法切换用户，直接运行
exec "$@"
