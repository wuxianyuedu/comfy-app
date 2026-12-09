## Fixed

- `pnpm screenshot <路由>` 的第一个位置参数此前被直接当 Next 路由 `page.goto()`，而本仓多数「屏」是 `/workspace` 上切 view（`WorkspaceViewStack` 按 `NavItems` 的 view id 切组件），于是 `pnpm screenshot works` 拍到的是 `/works` 上的 404 空态 —— 而 404 页看起来「渲染正常」、读数一句不红。现在脚本对已知侧栏 view 名 / 侧栏项名在起应用之前就拒绝（退 2），并把它认出的可复跑形状（`/workspace --click "button:has-text('<侧栏项名>')"`）念出来；名字表与新模块 `scripts/screenshot-view-routes.mjs` 是唯一出处，与 `NavItems.tsx` 由 `tests/screenshot-view-routes.test.ts` 逐项对账。`--help` 与 `docs/guides/ui-screenshot.md` 同步点明「侧栏 view 名不是路由」并给出非路由屏的现成命令（#6394）。
