## Fixed

- **代码成片工作台成本估算忽略线稿预设默认**：`CodeFilmWorkspace` 原先只读 `render.lineStyle.opacity/width` 原始字段，`presetRef`（`manga_ink` / `sketch`）未展开，镜头卡按干净档秒数显示；现改走 `budgetFactorsForLineStyle`（复用 `resolveLineStyle` 的预设展开），预设的宽 / 透明度真正进入 `estimateShotRenderCost`，并补纯逻辑用例钉住 `manga_ink` / `sketch` → 增强档、无 `lineStyle` → 干净档。
