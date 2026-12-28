## Changed

- `tests/ship.test.ts` **第四批分片**：`pollUntilTerminal`（523 行）按 it 拆 3 段 + `#3620 绿是谁给的` / 合并验真回读 / origin 解析 / PR 查询等 13 个 describe 搬进 `tests/ship/` 下 6 份（`poll-terminal-1..3` / `ga-green-and-merge-readback` / `origin-and-branch-resolution` / `pull-lookup`，最大 449 行）。用例体逐行搬移、不重排。
- `pollUntilTerminal` 的 describe 内夹具（`SHA` / `ok` / `io` / `base`）按段各带一份 —— 它们只服务这一段，抽到共享文件反而要额外约定；三段文件整体不构成孪生（it 各不相同）。
- 主文件 7961 → 6455 行（只减不增）。用例数守恒：541 = 297（`tests/ship/` 22 份）+ 244（主文件）。
- 数据里的 `#` 号继续用 `const H = "#"` 拼接；本批踩到一处「单引号 JSON 字符串里被模板化」的误伤（`"title":"…(#3059)"`），改成模板串 + `${H}` 才正确。
