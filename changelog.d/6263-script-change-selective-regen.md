## Added

- **剧本改动 → 受影响镜头选择性重生成**（ISSUE #6263）：此前 `buildStoryboard(force=true)` 是全量重拆——改一个字也重出整张镜头表、覆盖已定稿的镜。现在按「改了哪里 → 哪些镜受影响」选择性处理：
  - 新增纯函数模块 `src/lib/workshop/script-impact.ts` 的 `analyzeScriptImpact`：四档影响面（`none` 错别字/标点/空白级 → 不动；`character` 角色外观/服装变 → 出场镜只重出图；`scene` 场景正文实质变 → 关联镜重规划；`structural` 增删场景/改类型基调 → 全量），逐镜归类为 `replanShotIds` / `reimageShotIds` / `untouchedShotIds`。场景按标题匹配（复用 `matchSceneByHeading`，不写第二份），正文归一化后比较（剥空白 + 标点 + 符号，真词变了才算实质改动）。
  - 编排接线 `src/server/workshop/orchestrator.ts`：`previewScriptImpact`（只读预览，不写库不起生成）+ `applyScriptImpact`（受影响镜标 `status:"stale"` + 重指向新场景，未受影响镜含已定稿**原样返回、绝不进重算**；随后生图/生视频批量按 `stale` 挑重跑目标）。
  - MCP 工具面 `src/server/mcp/workshop-mcp.ts`：`workshop_preview_script_impact` + `workshop_apply_script_impact`（AI 操作者与界面同一份真值，FR-AG-01）。工坊 MCP 工具数 20 → 22（`overview.md` / `feature-catalog.md` 的「17 工具」历史读数同批改准为 22）。
  - 用例：`script-impact.test.ts` 10 条（四档 + 归类 + 不牵连 + 空 sceneId 边界）、`orchestrator.test.ts` 3 条（preview 只读 / apply 标 stale + 重指向 + 已定稿不动 / 纯标点零 stale）、`workshop-mcp.test.ts` 工具表 + 翻译 + 计数 22。
  - **明确不做**：不做实时协同 CRDT（多检出冲突仍走既有活动流/冲突提示）；显著性阈值宁可保守多判几镜受影响，不漏判；不抬任何超时。
