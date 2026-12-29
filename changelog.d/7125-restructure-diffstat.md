## Changed

- **按子域改结构（不是搬文件）**：`tests/ship.test.ts` 里 819 行的 `PR 正文：diffstat…` describe 拆成 4 个**并列** describe，各自成文件（`pr-body-diffstat-1..4`，最大 397 行）：
  ① 摘要形态与上限 ② 分页扫与冲突回读 ③ 正文写入与平台错误 ④ `base.ref` 缺失时的读数。
  名字保留原前缀（`PR 正文：diffstat 是摘要而不是清单（…）`），日志与 `-t` 仍可 grep。
- 主文件 3058 → 2347 行。用例数守恒：541 = 474（`tests/ship/` 36 份）+ 67（主文件）。
- **守恒核对方式换了**：describe 改名后 `ancestorTitles` 会变，所以改用 `vitest --reporter=json` 取「it 名集合」逐条比对（归一化掉 `（ISSUE #NNNN）` 这类已被清号替换的括号段），37 条全部对上。
- 这一步同时证实了先前三次「切分丢用例」的结论：按行/按节点切会让段落重叠；**改结构**（提升为并列 describe）没有这个问题。
