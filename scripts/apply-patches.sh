#!/usr/bin/env bash
# 把 patches/*.patch 按顺序套到当前检出上。
# 上游发布新版本后：git fetch upstream && git merge upstream/main，再跑一次本脚本，
# fork 的改动就回来了（冲突时脚本会停下并把 git apply 的报错打出来）。
#
#   scripts/apply-patches.sh          套用补丁
#   scripts/apply-patches.sh check    只检查能不能套上，不改文件
#   scripts/apply-patches.sh revert   反向撤销已套用的补丁
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

mode=${1:-apply}
case "$mode" in
  apply|check|revert) ;;
  *) echo "用法: $0 [apply|check|revert]" >&2; exit 2 ;;
esac

shopt -s nullglob
patches=(patches/*.patch)
if [ ${#patches[@]} -eq 0 ]; then
  echo "patches/ 里没有 .patch 文件" >&2
  exit 1
fi

# 只拦已跟踪文件的改动；未跟踪文件（例如刚拷进来的补丁本身）不影响 git apply
if [ -d .git ] && [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "工作区有未提交的改动，先提交或 stash 再套补丁" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

err=$(mktemp)
trap 'rm -f "$err"' EXIT

for p in "${patches[@]}"; do
  printf '%-6s %s ... ' "$mode" "$p"
  case "$mode" in
    check)  if git apply --check "$p" 2>"$err"; then echo ok; else echo fail; cat "$err" >&2; exit 1; fi ;;
    revert) if git apply -R "$p" 2>"$err"; then echo ok; else echo fail; cat "$err" >&2; exit 1; fi ;;
    apply)
      if git apply "$p" 2>"$err"; then
        echo ok
      elif git apply --3way "$p" 2>/dev/null; then
        echo 'ok (3way)'
      else
        echo fail
        cat "$err" >&2
        exit 1
      fi
      ;;
  esac
done

if [ "$mode" = "check" ]; then
  echo "补丁可以套上"
fi
