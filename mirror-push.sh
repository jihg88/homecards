#!/usr/bin/env bash
# 把 GitHub 仓库（origin）的 main 与所有 tag 镜像推送到 Gitee（remote 名 mirror）
set -e
cd "$(dirname "$0")"

if ! git remote get-url mirror >/dev/null 2>&1; then
  echo "尚未配置 Gitee 镜像远程。请先执行："
  echo "  git remote add mirror https://gitee.com/<你的用户名>/<仓库名>.git"
  exit 1
fi

echo "==> 推送 main 分支到 Gitee..."
git push mirror main

echo "==> 推送所有 tag 到 Gitee..."
git push mirror --tags

echo "==> 镜像完成。"
echo "提示：Release 附件（exe/apk）不会自动同步，请从 GitHub Release 下载后手动上传到 Gitee 发行版。"
