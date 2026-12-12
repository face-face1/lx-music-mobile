#!/usr/bin/env bash
#
# 同步官方上游更新到当前分支（lx-music-mobile fork 专用）
#
# 用法:
#   ./sync-upstream.sh            拉取官方 master 并合并到当前分支
#   ./sync-upstream.sh --check    只查看官方新增提交，不做合并
#
set -euo pipefail

UPSTREAM_URL=https://github.com/lyswhut/lx-music-mobile.git
UPSTREAM_REF=upstream/master

cd "$(git rev-parse --show-toplevel)"

git remote get-url upstream >/dev/null 2>&1 || git remote add upstream "$UPSTREAM_URL"

# 不要加 --tags：fork 的 v1.9.x tag 指向自己的发布提交，
# 与官方同名 tag 冲突，拉取会报 "would clobber existing tag"
echo "==> 拉取官方更新"
git fetch --prune upstream master

BEHIND=$(git rev-list --count "HEAD..$UPSTREAM_REF")
if [ "$BEHIND" -eq 0 ]; then
  echo "==> 已包含官方全部更新，无需合并"
  exit 0
fi

echo "==> 官方领先 $BEHIND 个提交："
git log --oneline --no-decorate "HEAD..$UPSTREAM_REF"

if [ "${1:-}" = "--check" ]; then
  echo "==> 仅检查模式，未做合并"
  exit 0
fi

echo "==> 开始合并"
if ! git merge --no-edit "$UPSTREAM_REF"; then
  cat <<'EOF'

!! 合并产生冲突。本 fork 常见冲突及处理方式：

  src/utils/musicSdk/wy/songList.js
      保留 fork 的 v3 直连（https://music.163.com/api/v3/playlist/detail）。
      官方的 eapiRequest 与它都是修 /api/linux/forward 502，已验证可用的实现不要换。

  publish/version.json
      保留 fork 的版本号与说明，把官方修复条目并入 desc；
      history 里不要出现重复的版本号。

  .github/workflows/release.yml
      保留 workflow_dispatch 与 permissions: contents: write，其余跟随官方。

解决冲突后:
  git add -A && git commit --no-edit
EOF
  exit 1
fi

cat <<'EOF'

==> 合并完成。发布前需要更新版本号：
  package.json           version / versionCode (+1)
  package-lock.json      version（两处，与 package.json 保持一致）
  publish/version.json   version / desc / history
  publish/changeLog.md   本次 Release 正文
  CHANGELOG.md           新增对应版本段落

推送 master 会自动触发 CI 出包，并创建 tag 与 GitHub Release。
EOF
