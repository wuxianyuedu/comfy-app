## Fixed

- 角色提取提示词与解析器字段对齐：新建 `character-extract-prompt.ts` 作为单一出处，字段清单（含 `temperament` 与 `styleTags`）在 zod schema 声明一次，提示词示例与说明由 schema 生成；界面提取、MCP / 编排器与自主 run 共用同一份消息与 schema。
- 自主 run 的 `execCharacters` 改为按 schema 透传提取结果，不再写死 `ageGender` / `temperament` / `styleTags`。
- 动画项目（`type: "animation"`）的角色提取追加外貌口径，要求 `appearance` 逐项写明发色、发型、瞳色、体型、标志性服饰，与角色库特征标签提取器对齐，可解析出发色与瞳色。
