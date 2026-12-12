## Changed

- **「全规则档」B 批第一块：两条小件清 88 处**（`no-dynamic-delete` 53/63、
  `use-unknown-in-catch-callback-variable` 35/36）。
  - `typescript/no-dynamic-delete` → `Reflect.deleteProperty(obj, key)`：规则文档给的替代形态，语义
    逐字等价。唯一注意点：`delete (globalThis as X)[KEY]` 的外层断言要去掉 —— Reflect 收到的是一个
    「值」而不是对象。
  - `typescript/use-unknown-in-catch-callback-variable` → 拒绝回调参数标 `unknown`：TS 侧直接
    `(error: unknown)`（体内按 `instanceof Error` / `isPlainRecord` / `isRecord` 收窄）；`.mjs` / `.cjs`
    没有类型语法，改用 JSDoc `@param {unknown}`（`async (error)` 上的行内注释不算参数类型注解，
    得挂到 `catch(` 的参数位置上）。
- **余 11 处不是漏掉，是撞到了两条硬闸**，并入「拆文件」那一批一起做：
  - 10 处在 **R5 收缩棘轮**文件里（>500 行，碰一次就得再缩 30 行）：`WorkflowStores` 2、
    `WorkflowLibraryList` 2、`use-custom-nodes-settings` 1、`use-workflow-actions` 1 /
    `ShotStudio`、`VideoStudio`、`raw-overrides`、`workflow-param-mapping` 各 1；
  - 1 处在 `scripts/dev-launcher.mjs`：该脚本已顶在 `scripts/**` 900 行硬闸（899/900），
    JSDoc 会把 `.catch` 的参数挤成多行、必然越线。
- **顺带抽了一个纯函数出口 `src/lib/omit-key.ts`**：6 处「从 Record 里摘掉一个键」原本落在
  `setState` 的函数式 updater 里，`Reflect.deleteProperty(...)` 作裸调用语句会被
  `check-react-updater-purity` 拦下（updater 必须是纯函数、不许副作用调用语句）。收成
  `omitKey(prev, key)` 之后，updater 变成**返回表达式**而不是裸调用语句，两个判据同时成立；
  语义仍是「入参不动、返回去掉该键的浅拷贝」。该文件登记进 `DOMAIN_EXEMPT`（消费方横跨
  设置页 / 画布生成 / 参考图库 / 动态表单 / 节流进度五个域）。
- 顺带收掉一份重复：5 份 tRPC 用例各自的 `codeOf` / `envelope` 改指向 `tests/helpers/trpc.ts` 的
  `trpcErrorCode`（复用它已写好的 `errorEnvelope` 收窄）；`fetch-daily-shell.test.ts` 三个「期望抛错」
  用例加了一处 `expectError(unknown): Error` 小件。
- 两条规则**暂不进**「已清零规则集」闸（没清完），残余名单留在挂账模块里，各写清为什么卡住。

## Fixed

- **`scripts/ship/ship-merge-state.mjs` 的 `git diff --name-only` 补 `-c core.quotePath=false`**
  （#6511 引入、master 上 `tests/git-path-quoting.test.ts` 一直红）：这一跳的输出是文件路径，
  默认的 C 风格转义会把中文路径折成 `"\346\226\207..."`，下游 `raw.split` 拿到的不是路径。
  本单 CI 被这条历史红挡住，顺带修掉。
