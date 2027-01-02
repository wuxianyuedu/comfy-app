## Fixed

- **Dialog 默认关闭按钮文案仍是英文 Close**：`DialogContent` 内置关闭按钮可访问名改为「关闭」，
  `DialogFooter showCloseButton` 可见按钮文案同步改为「关闭」。
- 用例：`dialog.test.tsx` 断言默认关闭按钮名称为「关闭」而非 `Close`，并同步调用点测试。
