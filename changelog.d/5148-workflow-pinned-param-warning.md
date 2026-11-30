## Added

- 导入期高耗时参数预检（ISSUE #5148）：新增纯函数 `src/lib/comfyui/workflow-param-risks.ts` 递归扫 RAW 与子图，
  按 widget 槽位名识别 TextGenerateV2 开启 thinking 或 token 预算过大，经既有 `importSource.warnings` →
  `useWorkflowImport.importWarn` → 导入面板黄条提示，不阻断导入。与 `zero-output-reason.ts` 的口径一致。
  产品需求登记 FR-WF-21，需求数 141 → 142。分档超时与默认工作流固件另立 #5378 / #5377。\n
