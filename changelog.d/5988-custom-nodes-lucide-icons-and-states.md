## Fixed

- 自定义节点弹窗的图标统一到 `lucide-react`（#5988 P2，§3.16.2 第 11 条）：同一屏此前混用 lucide（触发器 `PackagePlus`）与手写 / emoji 符号——「只读」徽标 `🔒`、父级目录 `📁`、主操作 `▶`、状态位 `✓ / ↻ / ⚠`。现分别换成 `Lock / Folder / Play / CheckCircle2 / RefreshCw / AlertTriangle`，统一 `size-4`、沿用 lucide 默认线宽；`ROW_STATE_PRESET` 的 `StatusBadge` 文案也去掉行首 `✓ / ↻`（状态由徽标配色表达）。
- 扫描失败就地给重试出口（#5988 P3，§3.16.2 第 8 条）：目录卡底部的 `saveErr`（「扫描失败：<原因>」）此前只有「⚠ + 原文」，旁边虽有「解析全部」却没引导过去；现改成「扫描失败：<原因>。检查 ComfyUI 安装路径后点『解析全部』重试。」并把符号换成 `AlertTriangle`。
- 目录内空态补下一步（#5988 P3）：展开后无子包时，除「没有发现包含 NODE_CLASS_MAPPINGS 的子包」外再给可操作出口——「该目录没有可被解析器识别的节点声明，可跳过；或点上方『解析本目录』重新扫描」。
