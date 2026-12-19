## Fixed

- **模式契约影响面清单同名使用方的重复 key**：`ContractImpactPanel` 用工作流/模型**名字**当 React key，而不同来源的工作流可同名（磁盘 + 官方内置都叫 `image_minimax_h3_image_t2i`），`workflowNames` 出现重复项 → React 报 `Encountered two children with the same key`，并可能重复/遗漏子节点。现在 key 加上 index（`w-${name}-${i}` / `m-${name}-${i}`），每个使用方各占一行、与顶部计数一致；**不去重**（去重会静默少列一个同名使用方）。`Disclosure` 用 `hiddenUntilFound`、折叠时 children 仍在 DOM，故不展开也会触发——一并加测试钉住同名场景不报 same key。
