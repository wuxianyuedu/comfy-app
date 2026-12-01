## Changed

- **退役 `scripts/devtools/repair-imports.cjs`，判定归新的 `check-unreachable-imports.cjs`**
  （ISSUE #5441 / 规范 §12.7.1）：那份脚本自称「一次性」，实际是一整套「跑 tsc → 解析
  `TS2307` → 试四候选深度 → 改写 import」，于是既不在类型判决面（自带 `@ts-nocheck`）、
  也不在门禁链的盘点里 —— **两份账上都不存在**。新判据只报不改、接在 pre-commit 的 D 组
  「断链 import(硬闸)」，与循环依赖判据共用 `scripts/gates/scan/module-graph.mjs`
  这一份模块图解析口径（`lib-node-only-scan.mjs` 一并搬进 `scripts/gates/scan/` 并改为消费它）。
  「自动改写」那一半**没有自动化执行者**：一次性的那轮已做完，要长期做属于新能力，先立单评估。
- **`check-gate-executors.cjs` 多一条 ⑤：`notGates` 登记面**（同号）：`scripts/` 下每份
  `.cjs` / `.mjs` 只要不在判据表里，就要在 `.gate-executor-ledger.json` 的 `notGates` 里
  登记「它是什么 + 为什么不是判据」；孤儿条目、以及「登记了却其实在判据表里」都红。
  「哪些文件不是判据」从散文举例变成可指出的位置（落地时 372 份逐条点名）。
- **`tests/helpers/gate-repo.ts` 的自动依赖补齐认子目录说明符**（同号）：
  `import("./scan/module-graph.mjs")` 这一形此前一个也匹配不到，缺件的读数是
  `MODULE_NOT_FOUND`，看起来像判据坏了。
