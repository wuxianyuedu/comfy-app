## Fixed

- 每日全量 E2E 的 7 条首页用例（`smoke` / `critical-flows` ×2 / `project-context-refresh` ×2 / `runtime-budget` / `theme-token-consumers`）红在 `waiting for getByRole('button', { name: '新建画布项目' })` 到超时：#6367 把首页入口文案按词表收敛成「新建项目」时只改了 `src` 与单测，e2e 锚点没跟上。锚点改为取推荐词并一律收窄到 `[data-view="home"]` 子树（侧栏底部也有一枚「新建项目」，全页 `.first()` 会先命中它）；新增 `tests/e2e-home-anchor-copy.test.ts` 把「锚点文案 = 词表推荐词 + 仍在产品源码里」钉进单测档，改文案那一笔当场红，不再等每日档才发现（#6397）。
