## Added

- Render Farm 地基（FR-TM-07）：新增 `renderNode` 节点注册表（心跳 upsert / 能力 / 实测速率）与
  `renderFarmConfig` 配额单行表；宿主支持 `COMFYAPP_HOST_NODE_ID` / `COMFYAPP_HOST_CAPABILITIES` /
  `COMFYAPP_HOST_RATES` 并在心跳时登记，tRPC `farm.status / setQuota` 可查节点与配置配额。
- 任务表新增 `priority` 列（默认 0，越大越先领），领取顺序为
  `priority DESC → sortOrder ASC → createdAt ASC → id ASC`；领取改为原子维护，多宿主并发从同一张表领活
  不重不漏；派发层接入按项目 / 用户 / 时段配额（纯函数判决，被挡任务留在 QUEUED）。
- 自主成片 run 支持夜间批量执行窗口 `executionWindow`（本地时间 HH:MM，支持跨午夜与星期），窗口外停在
  下一个付费动作前复用审批停点；支持 `draftFirst` 低清草稿（0.25M）→ 批准 → 只对 `approved===true`
  镜头出高清正式档。
- Render Farm 成本估算按在线节点实测速率加权标定并复用 `cost-ledger.ts` 的 `estimateRunCost`，
  读数写入 `run.farmSummary`；缺单价 / 缺速率如实保留「没量到」。

## Tests

- 新增用例覆盖双宿主并发领取不重不漏、优先级排序、配额与执行窗口纯函数及引擎停点、低清→高清只出批准
  镜头、节点速率成本估算与 run 摘要读数。
