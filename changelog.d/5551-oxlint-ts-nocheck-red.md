## Fixed

- `tests/ts-nocheck-ledger.test.ts` 的两处 `no-unsafe-type-assertion` 存量红（ISSUE #5551，
  随 `#5537` 落进 master）：`loaded as unknown as JudgeModule` 换成**真守卫**
  `isJudgeModule()`（`typeof` 收窄不算断言，判据逐字段写出 ⇒ 判据改导出面时编译期就红），
  `JSON.parse` 的 `as {files: …}` 换成 `~/lib/is-record` 的 `asRecord()` + 逐元素取 `path`。
  同批补两条用例钉「核不过要抛」——没有它们，守卫判成什么都不影响任何用例。
