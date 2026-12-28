// comfy-cli 的**参数与清洗**（#6444 从 `executor-cli.ts` 拆出）：看门狗窗、
// 输出节点 id 的清洗，以及 `python -m comfy_cli run …` 的完整参数清单（纯函数）。

import { COMFY_JOB_TIMEOUT_MS, comfyJobAbsoluteTimeoutMs } from "../retry-policy";

/** CLI 看门狗用绝对上限（从提交时刻起的总等待上界），不再另写 `+15 分钟` 常数；
 *  按工作流独立超时时同样由 retry-policy 的绝对上限派生。 */
export function cliWatchdogMs(timeoutMs: number | undefined): number {
  return comfyJobAbsoluteTimeoutMs(timeoutMs ?? COMFY_JOB_TIMEOUT_MS);
}

/** 清洗来自任务 `params` 列的 `outputNodeIds`（部分执行目标，comfy-cli
 *  v1.24.0 `--output-node-ids`）。库里那一列是历史数据，形状不作保证：
 *  只收「非空字符串数组」，去重、去掉空串，条数封顶（防失控载荷）；
 *  不是数组或清完为空 → undefined（= 整图执行，与旧行为逐字一致）。 */
export function sanitizeOutputNodeIds(raw: unknown): Array<string> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const ids: Array<string> = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (trimmed && !ids.includes(trimmed)) {
      ids.push(trimmed);
    }
    if (ids.length >= 64) {
      break;
    }
  }
  return ids.length > 0 ? ids : undefined;
}

/** `python -m comfy_cli run …` 的完整参数清单（**纯函数**：单测直接断言，
 *  不必起真进程）。
 *
 *  `outputNodeIds` 非空时逐个追加**可重复**的 `--output-node-ids <id>`
 *  （comfy-cli 只执行这些输出节点及其依赖子图；本地与云端都支持）。
 *
 *  **不带 `--client-id`**（ISSUE #4599）：comfy-cli 1.26.0 起把它按「借用的
 *  client id」处理——本次运行的事件会定向给那个 client，而 `--wait` 下 cli
 *  自己的 watcher socket 收不到事件，会静默挂到超时，因此它**提前拒绝**这个
 *  组合（`client_id_rejected`，reason=wait）。`--wait` 是本应用进度/收口
 *  流水线的承重参数（stdout NDJSON → executor-cli-stream → DB → SSE），不能
 *  去掉，所以这里不下发 client id；ComfyUI 侧对账用 cli 在 `queued` 事件里
 *  回报的它自生成的 `client_id`（executor-cli-stream 的提交日志行会带出）。 */
export function buildComfyCliRunArgs(options: {
  host: string;
  outputNodeIds?: ReadonlyArray<string> | undefined;
  port: number;
  timeoutMs?: number | undefined;
  workflowFile: string;
}): Array<string> {
  const args = [
    "-m",
    "comfy_cli",
    "run",
    "--workflow",
    options.workflowFile,
    "--json",
    "--wait",
    "--where",
    "local",
    "--host",
    options.host,
    "--port",
    String(options.port),
    "--no-notify",
    "--timeout",
    String(Math.round((options.timeoutMs ?? COMFY_JOB_TIMEOUT_MS) / 1000)),
  ];
  for (const id of options.outputNodeIds ?? []) {
    args.push("--output-node-ids", id);
  }
  return args;
}

/* 纯 UI 节点的名单与剔除逻辑收在 `./raw-ui-only-nodes`（纯叶子：单测可直接喂
 * 夹具，不必把本模块那一串服务端依赖拉进测试；名单缺项此前也没有判据会红 —— 那
 * 正是 `Bookmark (rgthree)` 让整单校验失败的成因）。 */

/** 装载链目录（#4376）：计划非空时现查 object_info 归一；ComfyUI 未就绪 → null
 *  （计划本轮不生效，相关入口回落裸 LoadImage），打一行 warn 说明。 */
