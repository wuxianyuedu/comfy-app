## Changed

- 类型读数两条口径落执行者：`tests/ts-nocheck-ledger.test.ts` 在真仓正控里断言「带 @ts-nocheck 份数 = 台账条数」，并在头注写明 SELF_FILES 里带标记的 2 份（判据自身与共享读取件）是多出的来源，差 2 不是缺口。
- 新增 `tests/as-unknown-as-readout.test.ts`：AST 按处统计 `src` 非测试代码的 `as unknown as`，同时报处数与文件数（当前 0 处 / 0 文件；文本 grep 的 14 处 / 12 文件全是注释提及）；§19.2 第 7 条与 §19.3 行改为按处计、只减不增。
