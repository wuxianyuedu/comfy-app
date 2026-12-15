## Changed

- **「全规则档」B 批第三块：`no-shadow` 清 50 处 / 33 份**（挂账 184 处 / 110 份 → 134 处 / 77 份）。
  只动 ≤500 行的文件 —— 在 >500 行的文件里改名也会撞 R5「本次须净瘦 30 行」，那一半归拆文件批。
  三类形态，改名一律「内层换更具体的名字，外层保持原样」：
  - **`setState` 函数式 updater 的回调参数与外层 `prev` 同名**（`prev => prev.map(prev => …)`）：
    内层改 `item` / `shot`。
  - **`map` / `filter` / `find` 回调参数遮蔽同名集合或常量**（`list.map((list) => …)`、
    `presets.find((preset) => …)`、`modelTagLib.filter((modelTagLib) => …)`）：回调参数改
    `row` / `option` / `tag` / `candidate`。
  - **`vi.hoisted` 工厂里的局部名与外层解构同名**（`const { holders } = vi.hoisted(() => {
    const holders = … })`）：工厂内改名、返回值键保持原名，导出面与用例正文不变。
- **顺带说清一处真缺陷**（`use-dev-server-liveness.ts`）：`isPreviousRunExit(record,
  probe.currentRunId)` 里的 `probe` 一直指**被遮蔽的那个局部 fetch 结果**（外层还有一个
  `probe` 是探活 useCallback）—— 改名之后这句话才第一次读得出「读的是谁的 runId」。
- 余 134 处 / 77 份；其中 110 处在 >500 行文件里，与 `max-depth` 剩余的大件同批（拆文件）。
