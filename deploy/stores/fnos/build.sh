#!/bin/bash
# 打飞牛 fnOS 安装包（官方 fnpack 签名）：deploy/stores/fnos/dist/easy-reader_<版本>_{x86,arm}.fpk
# 用法：bash deploy/stores/fnos/build.sh            # 签名包，可提交上架
#       bash deploy/stores/fnos/build.sh --nosign   # 无签名包，只能本地调试
# 前提：已装 fnpack（https://developer.fnnas.com/docs/cli/fnpack/）；
#       签名私钥和证书在 $FNOS_SIGN_DIR（默认 ~/.fnos-signing）下的 developer.key / developer.crt，不进库
# 发版时先改 easy-reader/manifest 的 version、changelog 和 app/docker/docker-compose.yaml 的镜像 tag
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/easy-reader"
DIST="$HERE/dist"
SIGN_DIR="${FNOS_SIGN_DIR:-$HOME/.fnos-signing}"

command -v fnpack >/dev/null || { echo "找不到 fnpack，先按 https://developer.fnnas.com/docs/cli/fnpack/ 安装" >&2; exit 1; }

if [ "${1:-}" = "--nosign" ]; then
    SIGN_ARGS=(--nosign)
else
    for f in developer.key developer.crt; do
        [ -f "$SIGN_DIR/$f" ] || { echo "缺少签名文件：$SIGN_DIR/$f（本地调试可加 --nosign）" >&2; exit 1; }
    done
    SIGN_ARGS=(--key "$SIGN_DIR/developer.key" --cert "$SIGN_DIR/developer.crt")
fi

manifest_get() { grep "^$1[[:space:]]*=" "$SRC/manifest" | head -1 | cut -d= -f2- | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'; }

APPNAME="$(manifest_get appname)"
VERSION="$(manifest_get version)"
IMAGE_TAG="$(grep -E '^\s*image:' "$SRC/app/docker/docker-compose.yaml" | head -1 | awk -F: '{print $NF}' | tr -d ' ')"
[ "$VERSION" = "$IMAGE_TAG" ] || { echo "版本不一致：manifest=$VERSION，compose 镜像 tag=$IMAGE_TAG" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$DIST"

# manifest 的 platform 只能填一个值，所以每个平台复制一份源目录单独打包；checksum 由 fnpack 填
for PLATFORM in x86 arm; do
    PKG="$WORK/$PLATFORM/$APPNAME"
    mkdir -p "$(dirname "$PKG")"
    cp -a "$SRC" "$PKG"
    chmod 755 "$PKG"/cmd/*
    sed -i "s/^platform[[:space:]]*=.*/platform        = ${PLATFORM}/" "$PKG/manifest"
    (cd "$PKG" && fnpack build "${SIGN_ARGS[@]}" >/dev/null)
    OUT="$DIST/${APPNAME}_${VERSION}_${PLATFORM}.fpk"
    mv "$PKG/$APPNAME.fpk" "$OUT"
    echo "已生成：$OUT ($(du -h "$OUT" | cut -f1))"
done
