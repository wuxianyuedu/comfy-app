## Fixed

- **角色卡缺 `positivePrompt` 不再让工坊角色段崩溃（ISSUE #5527）**：旧草稿 / 外部写入的角色可能没有该字段，按空串处理，只是「不可生成」，不再抛 `Cannot read properties of undefined (reading 'trim')`。
