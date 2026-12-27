## Changed

- `tests/ship.test.ts` **第二批分片**：再搬 15 个 describe（78 条用例）进 `tests/ship/` 下 4 份（`close-issues` / `close-issue-flags` / `clean-branch-and-readings` / `issue-item-shapes-and-tags`，最大 419 行）。用例体逐行搬移、不重排。
- 夹具补齐：`fragRoot`（碎片临时根）与 `FakeResult`（假执行者结果类型）也抽进 `tests/helpers/ship-fixtures.ts` —— 它们原先定义在某一段的尾部、却被别的段使用，拆开后必须共享（否则 `ReferenceError` / `no-unsafe-return`）。
- 主文件 11220 → 9868 行（只减不增）。用例数守恒：541 = 186（`tests/ship/` 8 份）+ 355（主文件）。
- 数据里的 `#` 号（`#408-b.md` 这类碎片名）改运行时拼接 `const H = "#"`；对象字面量的 key 用 `\\408-b.md\: …` 时必须写成计算属性 `[\…\]: …`。
