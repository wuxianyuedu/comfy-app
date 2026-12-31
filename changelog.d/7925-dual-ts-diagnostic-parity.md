## Added

- **两套 TypeScript 编译器的诊断差集有了复算入口**（`pnpm check:dual-ts-parity`，
  `scripts/gates/dual-ts-parity.mjs`）。本仓 devDependencies 里
  `@typescript/native`（TS7 native，`tsc --noEmit` 走的那条主面）与 `typescript`
  （`@typescript/typescript6` 别名，oxlint 的 typescript 侧解析用）是两份不同的
  编译器 —— 此前「`tsc` 绿」没写清是哪一套、也没人证明另一套同样绿。本入口把两套
  各跑一遍同一份 tsconfig，比 `(文件, 行, TS 码)` 的对称差集：退 0 等价 / 退 1 差集
  非空并逐条点名 / 退 2 没跑起来（退 2 不算绿）。
- 同批登记：`package.json` 的 `check:dual-ts-parity`、`quality-gate.mjs` 的
  `dualTscParity`（`run: false`）、`quality-gate.ps1` 同名一项（`Run = $false`）、
  `.gate-executor-ledger.json` 的 `onDemand` 与 `.on-demand-duties.json` 两行；规范
  见 `docs/standards/13-提交与-code-review.md` §13.5.14.3。

## Fixed

- **首次全量双编译器对比量出 12 处差集（全是另一套独有的诊断），已清零**：11 处
  `TS2345` / `TS2322`「索引签名缺失在 `{}` 上」（`const files = {}` / `const winners = {}`
  后续按 key 写，TS7 从后续写入推形状、TS6 不给 `{}` 补索引签名）与 1 处 `TS1003`
  （JSDoc 块里裸露的 `@/` 被 TS6 当 `@` 标签起头）。修法都不改行为：前者把 `{}` 写成
  `/** @type {Record<string, …>} */`，后者把那个写法包进反引号。修完两套对主
  `tsconfig.json` 与 `tsconfig.scripts.json` 均给出同一份结论（差集 0）。
- 新增规则自测 `tests/dual-ts-parity.test.ts`（差集按位置 + TS 码数、退出码三态、
  别名按 `bin` 键解析）。
