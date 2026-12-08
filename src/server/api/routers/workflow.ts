import { createTRPCRouter } from "~/server/api/trpc";

import { workflowDetailProcedures } from "./workflow-detail";
import { workflowListProcedures } from "./workflow-list";
import { workflowMutationProcedures } from "./workflow-mutations";
import { workflowVersionProcedures } from "./workflow-versions";
import { workflowCopyProcedures } from "./workflow-copy";

/**
 * workflow 路由的组合根（原 943 行按子域拆分）：`workflow-list`（库 + 磁盘扫描 + 待导入占位）、
 * `workflow-detail`（detail/detailFull/subgraph）、`workflow-mutations`（create/update/delete/resync）、
 * `workflow-versions`（历史版本：versions / restoreVersion / deleteVersion，#6355）、
 * `workflow-copy`（副本 / 转换：另存官方 / 云端、推送在线、转本地编辑副本）、
 * `workflow-local-roots`（本地目录事实与导入安全边界）。procedure key 与拆分前逐字一致，`RouterOutputs` 不变。
 * App Mode 不再有「导出 / 深链 / 读回」procedure（#5666）：引脚选择直接从
 * rawJson 的 `extra.linearData` 自动解析。
 */
export const workflowRouter = createTRPCRouter({
  ...workflowListProcedures,
  ...workflowDetailProcedures,
  ...workflowMutationProcedures,
  ...workflowVersionProcedures,
  ...workflowCopyProcedures,
});
