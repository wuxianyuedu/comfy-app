## Added

- 受控返修恢复（G-QA-REDO / FR-QA-09 安全形态回归，#5506）：新增 `src/lib/workshop/controlled-rework.ts` 纯判据地基——单镜重跑 / 局部重绘 / 放大修复 / 换 seed / 换模型保留构图，明确「新任务 vs 原任务变体」，**不覆盖原产物**，参数从原 `workflowSnapshot` 继承 + 显式变更摘要，`parentId` 追溯链，与 G-QA-VER 统一版本模型联动（返修落新版本不抹历史），支持仅重跑失败镜，返修链导出 JSON/CSV；不恢复 #4841 撤掉的旧 UI，以新形态落地判据。
- 「生视频质检」返修区接线：`VideoQualityPanel` 可读受控返修动作与「新任务 vs 变体」口径 + 「仅重跑失败镜」入口；`VideoStudio` 仅重跑失败镜（失败 / 无产物 / 质检不过）→ 先 `planRework` 产出不覆盖原产物的返修计划 → 复用 `generateClip` 任务链生成新产物，原任务 / 原产物只读、`parentId` 可追溯，有界并发 + 可见反馈。
