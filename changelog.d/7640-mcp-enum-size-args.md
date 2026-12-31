## Fixed

- **修掉角色定妆照默认档 clarity 大小写错误**：`workshop_generate_image` 的角色默认分支 `"2K"` → `"2k"`（`isClarityLabel` 逐字比词表，此前 `"2K"` 静默落 1k，定妆照比预期低一档）。补判据钉住 `toSizeSpec({ ratio: "3:4", clarity: "2k" })` 解析结果与 MCP 默认分支透传都是 `2k`。
- **MCP 尺寸入参不再静默回落**：`sizeArgs` 的 `ratio` / `clarity` 从自由 `z.string()` 改为按现成词表校验 —— 非法值（如 `"2K"`、`"banana"`）在入参校验层报 `VALIDATION` 并列出合法取值，不再悄悄落到默认档；合法短标签 / 别名（`"16:9"`、`"1080p"`）照常放行，归一/回落写进回包 `warnings`。`workshop_generate_image.referenceRoles` 改用 `z.enum(REFERENCE_ROLES)`、`workshop_list_assets.category` 改用 `z.enum(["all", ...CATEGORY_KEYS])`。
- 有意容错的归一器保持不动：`shots[].shotType` / `cameraMove` 经 `normalizeShotType` / `normalizeCameraMove` 收口（脏值落默认档，有测试钉住，整批分镜解析不被单镜错值毁掉）；`workshop_set_meta.type` / `workshop_create_session.type` 已由 `parseProjectType` 在校验层报错列合法值。
