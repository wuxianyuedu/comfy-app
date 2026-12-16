## Changed

- **拆文件第三十五刀：`comfyui/executor-cli.ts` 741 → 四份**。
  - `executor-cli-deps.ts`（160 行）：**依赖接缝与进程级单例** —— 纯 Node 宿主三条 server-only
    侧依赖（logger / taskRepository / resolveComfyBase）的 lazy 通道、诊断用的 `cliWarn`、
    整树回收、临时工作流目录与保留窗清理、正在跑的 comfy-cli 子进程表。
  - `executor-cli-args.ts`（85 行）：**参数与清洗** —— 看门狗窗、输出节点 id 清洗、
    `python -m comfy_cli run …` 的完整参数清单（纯函数）。
  - `executor-cli-workflow.ts`（134 行）：**提交前的工作流准备** —— 参考图链路目录解析，
    以及把 RAW / API 两种载荷整理成 comfy-cli 能吃的临时工作流文件。
  - `executor-cli.ts`（418 行）：`executeViaComfyCli` 的提交与 stdout 收割，加三份的原样再导出。

## Fixed

- **四条挂账归零**：`max-lines` 1 份、`no-underscore-dangle` 3 处（`_loggerRef` → `loggerRef`；
  进程级子进程表 `__comfyCliProcs_v1` → `comfyCliProcsV1` —— 同 `orchestrator` 那一刀同形：
  它只是 `globalThis` 上的私有槽，前导下划线除了撞规则没有别的作用）。

## 顺带

- `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS` 补登记两份新文件
  （顶层 `node:child_process` / `node:fs` / `node:path` 值 import，与 `executor-cli.ts` 同一宿主、
  同一传递闭包）。
