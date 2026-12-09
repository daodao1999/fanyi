#!/usr/bin/env bash
# 构建 Chrome/Edge 与 Firefox 两个版本的扩展目录和压缩包
set -euo pipefail

cd "$(dirname "$0")"

echo "==> 生成图标"
python3 tools/make_icons.py

echo "==> 校验 manifest JSON"
python3 - <<'PY'
import json, pathlib, sys
for p in ("src/manifest.chrome.json", "src/manifest.firefox.json"):
    json.loads(pathlib.Path(p).read_text(encoding="utf-8"))
    print("  ok", p)
PY

echo "==> 组装 dist"
rm -rf dist
mkdir -p dist/chrome dist/firefox

cp -r src/. dist/chrome/
cp -r src/. dist/firefox/

rm -f dist/chrome/manifest.*.json dist/firefox/manifest.*.json
cp src/manifest.chrome.json  dist/chrome/manifest.json
cp src/manifest.firefox.json dist/firefox/manifest.json

echo "==> 打包 zip"
( cd dist/chrome  && zip -qr ../fanyi-chrome.zip  . )
( cd dist/firefox && zip -qr ../fanyi-firefox.zip . )

cp dist/fanyi-firefox.zip dist/fanyi-firefox.xpi

echo
echo "构建完成："
echo "  Chrome / Edge : dist/chrome/          (加载已解压的扩展)"
echo "  Firefox       : dist/firefox/         (临时载入 manifest.json)"
echo "  压缩包        : dist/fanyi-chrome.zip"
echo "                  dist/fanyi-firefox.zip / .xpi"
