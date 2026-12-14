## Changed

- **「全规则档」B 批第二段：`no-shadow` 清 59 处 / 44 份**（125 → 66 处，69 → 25 份）。
  `src/` 非测试件与 `scripts/` 全部清零，`src/` 下的用例文件顺带清掉。
- 口径是「只改名、不挪代码」：回调参数（`(freeMemory: boolean)` → `unloadCache`、
  `find((PORT_ROLES) => …)` → `candidate`）、局部中间量（`const detail` → `taskDetail`）、
  catch 绑定（`error` → `finalizeError` / `error_`）。**对象简写必须点名**
  （`{ freeMemory: unloadCache }`、`path: rawPath`、`log: steps`），否则语义会静默变。
- 剩 25 份 / 66 处：`tests/`、e2e、`tools/` 里「`describe` 内重复声明同名 const」的形态，
  加 `scripts/ship/ship-platform.mjs` 一处（改名会多占 3 行、撞 900 行 infra 闸）。
