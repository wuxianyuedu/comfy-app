## Changed

- **拆文件第二十刀：`comfyui/client.ts` 731 → 三份**。
  - `client-log-throttle.ts`（110 行）：两族**日志节流器** —— 「探测全落空」汇总行按
    地址清单静默 60s（规范 07 §7.14：周期性的重复输出要先聚合）、「启动中」进度行按
    场次聚合。都不参与任何判定。
  - `client-base.ts`（315 行）：**地址解析与探测** —— `resolveComfyBase` 的三跳
    （进程事实 → 端口探测 → 窗口端口）、会话粘性缓存、`comfyBase` / `resetComfyBase` /
    `toWsBase`，以及 `forceIpv4Host` 那一族。
  - `client.ts`（339 行）：入口 —— 原样转出前两份，再留 REST 动作（history / view /
    models / upload / interrupt / free）与 `/system_stats` + 队列那一族。

  方向单一：入口读地址解析，地址解析读日志节流，节流器不回头。`~/lib/comfyui/client`
  的路径与出口名零改动（`probeComfyAtPort` 的兼容出口照旧在 `client-base.ts` 上）。

## Fixed

- **三条挂账归零**：`max-lines` 1 份；`no-underscore-dangle` 5 处（`_resolvedBase` 与两个
  `globalThis` 槽 `__comfySilentProbeV1` / `__comfyStartingLogV1` 一律去掉前导下划线 ——
  前者是模块私有、后者本就在 `declare global` 里；`status.ts` 里的注释引用同步改）；
  `typescript/no-unnecessary-condition` 4 处（`found.port !== undefined` 与两处
  `smi?.usedMiB === null` 这种类型上恒真的分支收掉；`settings.comfyuiPath?.trim()`
  是设置文件的 null 防御，留守卫 + 行内理由）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
