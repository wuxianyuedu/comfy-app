## Changed

- **「全规则档」A 批第一块：7 条纯语法类存量清零（48 处）**。#6455 把 35 条有存量的规则
  按逐字路径挂账之后，清账按台账 §4.5 分 A/B/C/D 分批走；这一块挑「不动行为、只补语法」的
  那一组，规则本体一直开着，清完即回判决面（新增代码从下一笔提交起就必须遵守）：
  `no-implicit-coercion` 1、`import/export` 2、`default-case` 6、`react/button-has-type` 19、
  `no-script-url` 12、`typescript/no-invalid-void-type` 4、`unicorn/no-document-cookie` 4。
  挂账名单相应从 35 条减到 28 条（`scripts/lib/oxlint-full-ruleset-stock/` 删 7 份数据文件，
  `tests/oxlint-full-ruleset-stock.test.ts` 的 `LEDGERED_RULES` 跟着改）。
- **7 条同批登记进「已清零规则集」闸**（`scripts/gates/check-oxlint-zero-rules.mjs` 的
  `ZERO_RULES` 41 → 48 条）：清完的规则再被带回来，那条闸当场红 —— 台账里「每清零一条就往
  清单加一行」的口径第一次落到本批上。
- **顺手修掉该闸的一个真缺陷**：namespace 推导写的是 `rule.slice(0, rule.indexOf("/"))`，
  而 eslint 核心规则在清单里是**裸名**（`default-case` / `no-script-url`，没有 `/`）——
  `indexOf` 返回 -1 时它截掉最后一个字符，生成 `plugins: ["default-cas", …]`，探针配置
  当场 `Unknown plugin`、闸退 2。改成 `namespaceOf()`（无 `/` 一律算 `eslint`），两处调用
  （`requiredNativePlugins` / `assertEveryRuleRegistered`）共用。
- `default-case` 的 6 处不是「补个空 default」：`ProductionStage` / `AgentAction["kind"]` /
  `ExtractLogEntry["kind"]` / `LivenessPhase` 都是闭集合，默认分支写成**带值的抛错**
  （类型上是 `never`，漏接新成员时当场炸而不是被算成「未完成 / 已成功」）；唯一例外是
  `controlForInputType` 降级成 `text`（契约新增输入类型时行还在、能填，不静默变成没有控件）。
- `no-script-url` 的 12 处全在测试夹具里（`javascript:` 就是被测对象：清洗、协议白名单、
  外链过滤），按既有「台账禁用」形态逐行写理由，不改写成拼接字符串来躲规则。
- `unicorn/no-document-cookie`：适配器那个唯一写入口留一行带理由的禁用；`sidebar-auto-collapse`
  用例改用产品自己的 `writeCookieItem` 造前置状态，不再直接摸宿主的 cookie。

## Verified

- `pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0；`check-oxlint-zero-rules` 48 条 0 命中。
- 正控：新建 `console.log` + `v!.a` 文件仍当场报 `eslint(no-console)` + `typescript/no-non-null-assertion`。
- `pnpm typecheck` 0；受影响用例 12 份 156 条 + 11 份 242 条全绿。
