## Changed

- **测试模型左栏「生成中」徽标收成圆点（#6464）**：原「● N 生成中」的「生成中」三字在窄左栏占横向空间、把模型名与计数挤得更紧 —— `GeneratingBadge` 可见只剩一颗呼吸圆点（分组级再带一个数量数字），「生成中」语义收进 `aria-label`（读屏仍念得出）。落点 `src/components/workshop/ModelTestTree.tsx`。
