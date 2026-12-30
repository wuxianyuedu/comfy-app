/* sequential-await: 任务轮询必须逐轮等状态读数，同一轮内已用 Promise.all 并行 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { clamp } from "~/lib/clamp";
import { DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS, READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";
import type { MediaTaskStatus, WorkshopMediaExecutor } from "./media-executor";
import { queueInfoForTask } from "~/server/workshop/queue";
import { pollTaskBatch } from "./workshop-media-batch-run";

async function withQueueFields(
  media: WorkshopMediaExecutor,
  status: MediaTaskStatus,
): Promise<MediaTaskStatus> {
  if (status.status !== "pending" && status.status !== "running") {
    return status;
  }
  if (status.queuePosition !== undefined && status.etaSeconds !== undefined) {
    return status;
  }
  if (media.getQueue === undefined) {
    return status;
  }
  try {
    const snapshot = await media.getQueue({});
    const info = queueInfoForTask(snapshot, status.taskId);
    if (info === undefined) {
      return status;
    }
    return {
      ...status,
      ...(info.etaSeconds === undefined ? {} : { etaSeconds: info.etaSeconds }),
      queuePosition: info.queuePosition,
    };
  } catch {
    /* catch-ignore: 队列读数失败时仍回任务状态本身 */
    return status;
  }
}

export function registerTaskTools(server: McpServer, media: WorkshopMediaExecutor): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  // oxfmt-ignore
  server.registerTool("workshop_cancel_task", { title: "取消生成任务", description: "取消一个由工坊媒体执行器提交的任务（taskId）：中止排队 / 进行中任务，未完成产物可能缺失且无法恢复，需要重新提交生成；不删除项目与会话。", annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS, inputSchema: { taskId: z.string().describe("任务 id") } }, async (args) => json(await media.cancelTask(args.taskId)));
  // oxfmt-ignore
  server.registerTool("workshop_get_task_status", { title: "查询任务状态", description: "查询一个由工坊媒体执行器提交的任务状态（含成片合成 compose:<sessionId> 与视频成片 id）。", annotations: READ_ONLY_ANNOTATIONS, inputSchema: { taskId: z.string().describe("任务 id") } }, async (args) => json(await media.getTaskStatus(args.taskId)));
  server.registerTool(
    "workshop_get_queue",
    {
      title: "查询共享 GPU 队列",
      description:
        "查询共享 GPU 队列当前读数（排队 / 运行中的任务列表、FIFO 排位 queuePosition、预计等待 etaSeconds 估算值）。" +
        "可按 sessionId（解析绑定项目）或 projectId 过滤；两个都不传时返回全部项目。" +
        "etaSeconds 是基于历史耗时的估算（无历史时按任务类型粗略量级），不是保证；" +
        "提交生成任务前先查一次，多 AI 并行时按队列消耗安排分工与提交顺序。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        projectId: z.string().optional().describe("项目 id（proj_*）；与 sessionId 二选一"),
        sessionId: z.string().optional().describe("工坊会话 id（自动解析绑定项目）"),
      },
    },
    async (args) => {
      if (media.getQueue === undefined) {
        throw new Error("当前媒体执行器未接入共享队列查询（getQueue）");
      }
      return json(
        await media.getQueue({
          ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
          ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
        }),
      );
    },
  );
  server.registerTool(
    "workshop_poll_task",
    {
      title: "等待 / 查询任务结果",
      description:
        "有界等待已提交的媒体任务（workshop_generate_image / workshop_submit_video / workshop_compose_final 的返回 taskId）：" +
        "单个传 taskId，批量传 taskIds 返回 { ok, pending, failed:[{taskId,error}] }；视频的成片 id taskId 也认得，但等结果并回写 clipUrl 优先用 workshop_poll_video。" +
        "未完成项带 queuePosition（前面还有几条任务）与 etaSeconds（预计等待秒数，估算值；完成 / 失败项不带）。" +
        "到点仍未完成时回 pending=true 与当前进度及 nextPollSeconds 建议间隔 —— 超时不是失败，再次调用即可继续等。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        taskId: z.string().optional().describe("单个任务 id（与 taskIds 二选一）"),
        taskIds: z
          .array(z.string())
          .optional()
          .describe("批量任务 id 列表；逐项汇总 ok / pending / failed"),
        waitSeconds: z
          .number()
          .optional()
          .describe("本次最多等待的秒数（默认 30，上限 60），超时回 pending 供再次调用"),
      },
    },
    async (args) => {
      const budget = clamp(args.waitSeconds ?? 30, 0, 60);
      if (args.taskIds !== undefined) {
        if (args.taskId !== undefined) {
          throw new Error("taskId 与 taskIds 不能同时提供");
        }
        return json(await pollTaskBatch(media, args.taskIds, budget));
      }
      if (args.taskId === undefined || args.taskId === "") {
        throw new Error("需要 taskId 或 taskIds");
      }
      const deadline = Date.now() + budget * 1000;
      for (;;) {
        const status = await withQueueFields(media, await media.getTaskStatus(args.taskId));
        const done = status.status === "succeeded" || status.status === "failed";
        if (done) {
          return json(status);
        }
        if (Date.now() >= deadline) {
          return json({
            ...status,
            pending: true,
            nextPollSeconds: 5,
            note: "本次等待到点，任务仍在进行；建议隔 5–10 秒再次调用 workshop_poll_task 继续等，取消用 workshop_cancel_task",
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    },
  );
}
