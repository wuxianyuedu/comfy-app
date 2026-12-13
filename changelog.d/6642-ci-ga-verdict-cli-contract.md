## Added

- **GA 判决回读的进程级契约**（ISSUE #6642）：承 #6634 / #6639 把「22 个模块的出口没有一处零断言」
  补齐之后，剩下的是**进程入口那一层**——`process.argv.slice(2)` 怎么切、`process.env` 怎么读、
  `main()` 的返回值怎么变成退出码、以及脚本尾部那道 `invokedDirectly` 守卫，全都零断言
  （既有用例一律 `import { main }` 注入 `argv` / `fetchImpl` / `sleep`，永远走不到入口）。
  新增 `tests/ci-ga-verdict-cli-contract.test.ts`（3 条）真起子进程、本机起桩平台：前提全缺 /
  只缺令牌都要退 `2` 并**逐条**念出缺哪一项、`--dry-run` 只回显 URL，三档一律**零请求**
  （用桩平台记录下来断言，不是形状断言）。绿 / 红两档明写不做——它们不必然立即收工
  （归属链 403 ⇒ `ownersDenied` 等满预算），要先做完整平台 mock，单独立案。
