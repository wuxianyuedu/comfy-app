## Fixed

- **深色主题表面色改中性族，去掉整站蓝紫调**（ISSUE #5405 / #5406）：此前深色档的表面阶梯取自品牌紫 260° 那一族，页面底 `#0a0a0f`、卡片 `#16161c`、控件 `#2e2e3a`、侧栏 `#0f0f16` 的 R−B 偏移从 −5 一路到 −12，正文面被用户判为「一片偏紫、看不清」，与系统原生标题栏（中性灰）不同族。
  - `src/app/globals.css` 的 `.dark` 块里所有结构性表面 token（页面底 / 卡片 / 卡片内行 / 控件 / 极浅表面 / 画布 / 深面板 / 侧栏 / 导航三态 / 节点 / 边框）统一改中性灰，R−B 绝对值收到 ≤3；品牌紫只留在 primary / accent / 选中态指示条。
  - 各档之间的 WCAG 对比度阶梯原样保留（卡片/行 1.16、卡片/控件 1.35、侧栏悬停 1.34 / 选中 1.85），`tests/surface-ladder-contrast.test.ts` / `sidebar-state-contrast.test.ts` / `settings-surface-contrast.test.ts` / `theme-dark-token-cascade.test.ts` 的钉值同步复算。
  - 新增 `tests/surface-neutrality.test.ts`：从编译产物真解析每一档表面 token 的 R−B 并断言 ≤3（带负控制），染回蓝紫会当场红；`docs/DESIGN.md` 语义角色表与 CSS 注释里的读数同批更新。
