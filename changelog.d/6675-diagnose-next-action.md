## Fixed

- **`pnpm ship --diagnose` 的「下一动作」不再指向两条走不通的路**（ISSUE #6675）：「GA 回读格
  fail-closed 且同一跑里没有别的失败格」这一档原先念「⇒ 没有代码红；下一动作是补读权
  （`repo-cnb-history:r`）或把 `GA_CALLBACK_SHA` 送进来」。三半都站不住 —— 门禁本体在 GA，
  CNB 侧没有别的红格**不说明** GA 没判红（PR #6626 是反例：CNB 侧全绿，GA 侧真红在
  `R1 组件文件须 PascalCase`）；那枚读权在 PR 事件上结构性拿不到（#3491，无开关 #2551）；
  `GA_CALLBACK_SHA` 早就在送（`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`）且换不来读权。
  现在改为：说清「不能据此说没有代码红」，下一动作指向取 GA 判红日志
  （`pnpm ship --gh-logs pr:<号>`，先读站内 relay 评论、取不到再读 PR 正文里那份「最新镜像」），
  并把「补读权 / `GA_CALLBACK_SHA`」显式标成**不是下一动作** —— 与 `ci-ga-verdict-hints.mjs`
  的 `ownersDeniedLines()` 同口径（#6538）。
- 用例同批改断言：原来那条**正断言**的就是错话术，现在反过来钉住它不再出现。
