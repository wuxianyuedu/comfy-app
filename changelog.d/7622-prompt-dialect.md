## Added

- **生图 / 生视频提示词按模型方言编译**：给人审的镜头指令单保留中文十段；送给模型的一份按方言生成——`tag` 系模型输出英文 tag（质量前缀 + 画风触发词前置 + 主体 / 动作 / 构图 / 光线），`natural` 系模型输出英文短句，`video` 只保留画面可见信息。画幅、声音、参考注解、避免清单、台词等元信息不再拼进模型提示词（各自有参数位）。
- 拆镜 / 角色提取阶段同时产出英文描述字段（角色 `appearanceEn` / `costumeEn`，镜头 `descriptionEn`），中文给人审、英文给模型，缺字段时回落中文且不做机器翻译。
- 工作流条目新增 `promptDialect` 声明（`tag` / `natural` / `video`，可清除）；未声明时按底模族 / 任务类型推断。生图、生视频与 MCP 工具回包带 `promptDialect` / `promptDialectReason` / `promptDialectSource` 说明本次实际采用哪一种及来源。
