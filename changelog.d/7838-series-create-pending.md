## Fixed

- **新建系列 / 角色增加提交中禁用**：暴露 `createSeriesPending` / `createCharacterPending`，提交中按钮禁用并显示「创建中…」，成功后才清空输入，失败保留输入便于重试。
