## Fixed

- **深色主题选中态与内容卡发脏/看不清**：装饰库 / 服饰库 / 特效库等内容卡此前用 `Toggle variant="chip"`（`bg-transparent`）直接坐在近黑页面底上，整片像纯黑描边框、浅灰文字压在近黑上眩光发虚；各处「选中」底用的 `--color-selection-tone` 是淡紫 tint，表面档抬亮后压在近黑上读着发脏；工坊表单的组合控件盒 `DimensionControl` 也带 `bg-primary/4` 淡紫底（与已改的 `AspectMegapixelControl` 同款）。本次：内容卡补 `bg-card`；深色 `--color-selection-tone` 从淡紫 tint 改中性灰 tint（保持「一点点」分隔与 ≤1.35 本意，选中信号仍靠紫框），一处生效覆盖菜单项 / 工作流行 / 字段 / segment / toggle chip；`SelectChip` 选中底改更实的 `bg-ink/10` 中性灰（不再淡紫，且避开 `bg-surface-2` 在浅色下与行头同值发虚的坑）；`DimensionControl` 组合盒改中性 `bg-surface-2`。同步 9 处 SelectChip 选中类串断言。
