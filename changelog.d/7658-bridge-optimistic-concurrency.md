## Fixed

- **工坊 MCP 写面加入乐观并发（CAS）**：`workshop_get_session` 返回 `updatedAt` 版本凭据；
  `workshop_set_meta` / `set_idea` / `generate_script` / `set_script` / `extract_characters` /
  `set_characters` / `patch_character` / `build_storyboard` / `set_storyboard` / `patch_shot` /
  `apply_script_impact` 接受可选 `expectedUpdatedAt`，与库不一致时按对象 / 列做三方比对；
  同一镜头 / 同一列双方都改且内容不同回 `CONFLICT` 错误，点名冲突对象、对方改动摘要与 actor，
  指路重读 `workshop_get_session`；只有一方改过或改不同对象 / 不同列则照常合并写入。
- **写工具回包附 `stale` / `updatedAt` 读数**：不传 `expectedUpdatedAt` 也报告「读 → 写」之间
  是否被别的写者推进过；`updatedAt` 写回保证严格单调递增，避免同毫秒连续写入撞版本。
