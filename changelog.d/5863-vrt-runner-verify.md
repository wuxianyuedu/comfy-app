## Changed

- `scripts/devtools/vrt.mjs` 文件头补「触发面」边界说明：VRT 复验不在自己的 PR 上跑（`pull_request` 不认 base 分支上还不存在的 workflow），复验落在合并后的 `master` push 或下一次改到 VRT 本体的 PR 上。
- 借这一笔在 PR 上真实触发一次 `vrt-stability`，把 runner 侧读数回写评估文档。
