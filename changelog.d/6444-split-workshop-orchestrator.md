## Changed

- **拆文件第三十四刀：`server/workshop/orchestrator.ts` 761 → 四份**。
  - `orchestrator-core.ts`（115 行）：**共享叶子** —— 剧本系统提示与消息组装、角色 / 镜头
    的 prompt 重算、远端任务号解析、会话读取与变更基线（`load`）、会话级写互斥、场景重解析。
    它不 import 任何同族模块，方向单一无环。
  - `orchestrator-script-impact.ts`（78 行）：剧本改动 → 受影响镜头的选择性重生成（预览 /
    落地两件，判据本体仍在纯函数 `~/lib/workshop/script-impact`）。
  - `orchestrator-media.ts`（282 行）：三个阶段的外部通道编排 —— 生图、视频提交与轮询、
    成片合成。
  - `orchestrator.ts`（339 行）：会话与元信息、脚本、角色卡、分镜四段的编排入口，加上
    三份的原样再导出。

## Fixed

- **三条挂账归零**：`max-lines` 1 份、`no-underscore-dangle` 2 处（进程级去重账原来挂在
  `__workshopCreateDedup_v1`，改成 `workshopCreateDedupV1` —— 它只是 `globalThis` 上的私有槽，
  没有对外契约，两个前导下划线除了撞规则没有别的作用）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留（`load` / 互斥锁 / 影响面那几段长注释
都随函数一起走了）。
