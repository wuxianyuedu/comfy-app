## Added

- **分镜镜头级人工审批按钮（FR-QA-03 ⑤ / #5486 审批流产品化切片）**：工坊阶段③（分镜规划）
  每镜新增「批准 / 驳回」+ 审批状态徽标（待审 / 已批准 / 已驳回）。此前 `Shot.approved`
  字段与服务端拦截已上线（ISSUE #5216：`approvableShotIds`，`approved===false` 的镜头不进
  正式生图，缺省视为已批准），但全仓没有任何写入路径、也没有 UI；现在提供可达的人工裁决：
  - 纯函数 `setShotApproved(shots, shotId, approved)`（`src/lib/workshop/storyboard-quality.ts`）：
    不可变、不改原对象、找不到 id 原样返回；
  - `useStoryboardPlanner.setShotApproved`：只翻 `approved` 一个键、**不经 `updateShot`**，
    不走 `recompute()` 重建提示词（避免覆盖用户手改的 `prompt`/`negativePrompt`/`params`），
    走既有 `onShotsChange`，不新增 IO（§17）；
  - 写回后沿用既有服务端判据 `approvableShotIds`（AI 自主 run 正式生图 `run-images.ts` /
    规划器停在 `storyboard` `run-types.ts`），本次不改动该判据；
  - 产品文档同批：FR-QA-03 去掉「审批 UI 按钮待接」（feature-catalog / feature-specs /
    pipeline-stages）。
