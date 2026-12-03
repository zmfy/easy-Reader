#!/bin/bash
# 打飞牛 fnOS 安装包：deploy/stores/fnos/dist/easy-reader_<版本>_{x86,arm}.fpk
# 用法：bash deploy/stores/fnos/build.sh
# 发版时先改 easy-reader/manifest 的 version、changelog 和 app/docker/docker-compose.yaml 的镜像 tag
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/easy-reader"
DIST="$HERE/dist"

manifest_get() { grep "^$1[[:space:]]*=" "$SRC/manifest" | head -1 | cut -d= -f2- | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'; }

APPNAME="$(manifest_get appname)"
VERSION="$(manifest_get version)"
IMAGE_TAG="$(grep -E '^\s*image:' "$SRC/app/docker/docker-compose.yaml" | head -1 | awk -F: '{print $NF}' | tr -d ' ')"
[ "$VERSION" = "$IMAGE_TAG" ] || { echo "版本不一致：manifest=$VERSION，compose 镜像 tag=$IMAGE_TAG" >&2; exit 1; }

for f in manifest ICON.PNG ICON_256.PNG config/privilege config/resource cmd/main app/docker/docker-compose.yaml app/ui/config; do
    [ -e "$SRC/$f" ] || { echo "缺少文件：$f" >&2; exit 1; }
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PKG="$WORK/pkg"
mkdir -p "$PKG" "$DIST"

# app.tgz：安装后解压到应用目录（docker/ 给 compose，ui/ 给桌面入口）
tar -C "$SRC/app" -czf "$PKG/app.tgz" --owner=0 --group=0 docker ui
CHECKSUM="$(md5sum "$PKG/app.tgz" | cut -d' ' -f1)"

cp -a "$SRC/cmd" "$SRC/config" "$SRC/wizard" "$SRC/app/ui" "$PKG/"
cp "$SRC"/ICON.PNG "$SRC"/ICON_256.PNG "$SRC"/*.sc "$PKG/"
chmod 755 "$PKG"/cmd/*

for PLATFORM in x86 arm; do
    sed -e "s/^platform[[:space:]]*=.*/platform        = ${PLATFORM}/" \
        -e "s/^checksum[[:space:]]*=.*/checksum        = ${CHECKSUM}/" \
        "$SRC/manifest" > "$PKG/manifest"
    OUT="$DIST/${APPNAME}_${VERSION}_${PLATFORM}.fpk"
    (cd "$PKG" && tar -czf "$OUT" --owner=0 --group=0 *)
    echo "已生成：$OUT ($(du -h "$OUT" | cut -f1))"
done
