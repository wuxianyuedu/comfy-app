## Changed

- **「全规则档」A 批第二块：5 条行为面存量清零（36 处）**。挂账名单 28 → 23 条：
  - `no-param-reassign` 18 处**真改写**：两个游标函数（`skipJsxString` / `skipJsxBraceExpr` /
    `skipBraces`）把入参改成起点、游标落局部 `let`；`base-check` 的 `argv`、`ts-nocheck` 台账的
    `verdict`、`force-ipv4-dns` 的 `options` / `callback`、sidebar 的 `tooltip` 都是
    「归一化结果落局部常量，入参只读」。
  - `react/no-danger` 3 处收成**单一注入点**：新增 `src/components/ui/trusted-html.tsx`，
    文件头写明输入契约（只能传 `markdownToHtml` → DOMPurify → 白名单的产物）与「为什么不再消毒
    一遍」；三处 `dangerouslySetInnerHTML` 换成 `<TrustedHtml html=… />`，规则只剩这一处台账禁用。
  - `no-eval` 4 处收成**一份执行夹具**：新增 `tests/helpers/page-script.ts`（`pageScript` +
    `evaluatePageScript`），四份 splash 用例共用；`window.eval` 只在那里出现一次，并写清
    「被测对象就是页面自身的内联脚本、jsdom 里没有第二种执行路径」。
  - `react/no-clone-element` 2 处（`hint` 的可访问名合并、`form-rhf` 的 FormControl 字段合并）与
    `react/globals` 9 处（全是测试探针把 controller / setter 挂到模块作用域）逐行台账禁用，
    理由写在调用点 —— 这两族要「清零」得改公共 API 或换掉测试台形态，不在清账批里假装改写。
- 5 条同批登记进「已清零规则集」闸（`ZERO_RULES` 48 → 53 条），回潮当场红。
- 台账 §4.2 记清账进度、§4.5 的 A 批行改为「已清 12 条 / 84 处、剩 7 条」。

## Verified

- `pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0；`check-oxlint-zero-rules` 53 条 0 命中。
- `pnpm typecheck` 0；受影响用例（splash 4 份 / hint / form-rhf / sidebar / trusted-html 调用点）全绿。
