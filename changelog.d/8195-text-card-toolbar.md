## Fixed

- **文本结果卡工具条死按钮与「下载」实为复制**：移除无行为的 `A-` / `A+` / `编辑` 占位按钮；
  保留的复制动作改名「复制文本」并换成对应图标，文案与行为一致。
- 用例：`src/components/studio/project-canvas/CanvasNode/ResultCard.test.tsx` 断言死按钮
  不存在、点击「复制文本」写入剪贴板。
