/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
import { collectOutputs, selectedOutputNodeIds } from "./executor-outputs";
import type { extractRuntimeParams } from "./executor-outputs";
import { describeZeroOutputFailure } from "./zero-output-reason";
import { isRecord } from "~/lib/is-record";
import { traceComfyQueue, type ComfyHistoryEntry } from "./executor-history";
import { historyTraceSummary, historyOutputKeys, trace } from "./trace";
import { state, log } from "./runner-state";
import {
  executionErrorMessageOf,
  resolveGetView,
  resolveRuntimeLogger,
  resolveTaskRepo,
  statusMessageTypeOf,
} from "./executor-finalize-deps";
import { loadWorkshopMeta } from "./executor-finalize-manifest";
import { finalizeFailure } from "./executor-finalize-failure";

export async function resolveCompleteContext(taskId: string) {
  // 三条依赖在函数入口一次性解析；后续 call site 沿用旧名字（`taskRepository` /
  // `getView` / `taskRuntimeLog`），改动面小、review 友好。
  const taskRepository = await resolveTaskRepo();
  const getView = await resolveGetView();
  const taskRuntimeLog = await resolveRuntimeLogger();

  // 项目级产出：读取任务归属的项目与请求参数，决定磁盘落点 +
  // 复现元数据。projectId 为 localStorage 的 CanvasProject.id（client 侧字符串）。
  const taskRow = await taskRepository.findExecutionMeta(taskId);
  const projectId: string | null = taskRow?.projectId ?? null;
  const paramsRaw: unknown = taskRow?.params;
  const taskParams: Record<string, unknown> = isRecord(paramsRaw) ? paramsRaw : {};
  const templateId = typeof taskParams["workflow"] === "string" ? taskParams["workflow"] : null;
  const workshopMeta = await loadWorkshopMeta(taskRow?.userId ?? null, templateId);
  const onlyNodeIds = selectedOutputNodeIds(workshopMeta?.workflowIO ?? null);
  const reqSeed =
    typeof taskParams["seed"] === "number" || typeof taskParams["seed"] === "string"
      ? String(taskParams["seed"])
      : undefined;
  let reqW: number | undefined;
  let reqH: number | undefined;
  const sizeStr = typeof taskParams["size"] === "string" ? taskParams["size"] : "";
  const sizeMatch = /(?<width>\d+)\s*[x×]\s*(?<height>\d+)/i.exec(sizeStr);
  if (sizeMatch) {
    reqW = Number(sizeMatch.groups?.["width"]);
    reqH = Number(sizeMatch.groups?.["height"]);
  }
  return {
    getView,
    onlyNodeIds,
    projectId,
    reqH,
    reqSeed,
    reqW,
    sizeStr,
    taskParams,
    taskRepository,
    taskRow,
    taskRuntimeLog,
    workshopMeta,
  };
}

export async function handleMissingHistoryEntry(taskId: string, promptId: string): Promise<void> {
  /* 这句结论此前是用户能拿到的全部信息（「未找到生成结果」），
   *  既没有 promptId 也没有 ComfyUI 的原始回执。现在把能确定的事实全部摊开：
   *  promptId 有没有回传、/history 最后一次返回了什么、ComfyUI 队列里还有没有
   *  本任务；结构化原文同时落 comfyui/trace.log（见 trace.ts）。 */
  const detail = promptId
    ? `promptId=${promptId}，但 ComfyUI /history 中无该条目的有效结果`
    : "ComfyUI 全程未回传 prompt_id（工作流可能未被接受或在 comfy-cli 转换阶段失败）";
  log(
    taskId,
    "error",
    `✗ 未找到生成结果：${detail}\n` +
      `  · ComfyUI 原始回执已完整写入 log/comfyui/comfyui-trace.log（含 comfy-cli 全部 stdout/stderr 与 /history、/queue 原文）`,
  );
  await traceComfyQueue(taskId);
  trace("session", taskId, "收口：未找到生成结果", { promptId, detail });
  await finalizeFailure(taskId, promptId, `未找到生成结果：${detail}`);
}

export function logHistoryVerdict(
  taskId: string,
  promptId: string,
  entry: ComfyHistoryEntry,
  outputsCount: number,
): void {
  log(taskId, "info", `✓ history 就绪（${outputsCount} 个节点有输出）`);
  /* 把 history 的结论摘要打进任务日志：即使后面 outputs 判定为「无输出内容」，
   *  用户也能立刻看到 ComfyUI 自己报的 status（success/error/completed）与
   *  每个节点的输出键，而不是只看到一句收口结论。原文在 trace 文件里。 */
  const verdict = historyTraceSummary(promptId, { [promptId]: entry });
  log(
    taskId,
    "info",
    `ComfyUI history 摘要：status=${verdict.statusStr ?? "(无)"} completed=${
      verdict.completed ?? "(无)"
    } 有输出的节点=${verdict.outputNodeCount}${
      verdict.executionError === undefined ? "" : ` 执行错误=${verdict.executionError}`
    }`,
  );
  const outputKeys = historyOutputKeys({ [promptId]: entry }, promptId);
  if (outputKeys.length) {
    log(
      taskId,
      "info",
      `输出节点明细：\n${outputKeys
        .map((o) => `  · 节点 ${o.nodeId} → ${o.keys.join(", ") || "(空)"}`)
        .join("\n")}`,
    );
  }
}

export async function handleExecutionError(
  taskId: string,
  promptId: string,
  entry: ComfyHistoryEntry,
): Promise<boolean> {
  const msgs: Array<unknown> = entry.status?.messages ?? [];
  const errored = msgs.some((msg) => statusMessageTypeOf(msg) === "execution_error");
  if (!(errored || entry.status?.status_str === "error")) {
    return false;
  }
  const ex = msgs.find((msg) => statusMessageTypeOf(msg) === "execution_error");
  /* 执行错误此前只留一句 exception_message，status.messages 的
   *  完整结构（含节点 id / traceback）全部丢弃。原文进 trace，面板给摘要。 */
  trace("history", taskId, "ComfyUI 报执行错误", {
    promptId,
    status: entry.status,
  });
  log(
    taskId,
    "error",
    `ComfyUI 报执行错误（status=${entry.status?.status_str ?? "error"}），完整 status.messages 见 log/comfyui/comfyui-trace.log`,
  );
  await finalizeFailure(taskId, promptId, executionErrorMessageOf(ex) ?? "执行错误");
  return true;
}

function primaryMediaTypeOf(collected: ReturnType<typeof collectOutputs>): string {
  if (collected.images.length > 0) {
    return "image";
  }
  if (collected.videos.length > 0) {
    return "video";
  }
  if (collected.audios.length > 0) {
    return "audio";
  }
  if (collected.texts.length > 0) {
    return "text";
  }
  return "other";
}

export function collectDeliverables(
  taskId: string,
  entry: ComfyHistoryEntry,
  onlyNodeIds: ReturnType<typeof selectedOutputNodeIds>,
  outputsCount: number,
) {
  /* 只认编辑 IO / App Mode 勾选为输出的节点：没勾选的节点整格不算产物，
   * 连它留下的 images / text 都不下载落库。IO 列查不到时 onlyNodeIds
   * 为 null，维持旧行为，避免在没有事实的时候把产物全丢掉。 */
  const collected = collectOutputs(entry.outputs ?? {}, { onlyNodeIds });
  const deliverableCount =
    collected.images.length +
    collected.videos.length +
    collected.audios.length +
    collected.others.length +
    collected.texts.length;
  log(
    taskId,
    "info",
    `可下载产物 ${deliverableCount} 份（有输出的节点 ${outputsCount} 个；只认 IO 勾选的输出节点）`,
  );
  return {
    ...collected,
    deliverableCount,
    primaryMediaType: primaryMediaTypeOf(collected),
  };
}

export function hasDeliverableOutput(collected: ReturnType<typeof collectDeliverables>): boolean {
  return Boolean(
    collected.images.length ||
    collected.videos.length ||
    collected.audios.length ||
    collected.texts.length ||
    collected.others.length,
  );
}

export async function finalizeZeroOutput(
  taskId: string,
  promptId: string,
  entry: ComfyHistoryEntry,
  executedWorkflow: unknown,
  outputsCount: number,
): Promise<void> {
  /* outputs 非空但收集不到任何产物（未知输出键 / 输出被节点丢弃）
   *  时，把 outputs 原文落 trace，并提示去哪里核对，而不是只报「无输出内容」。
   * 失败原因不再停留在这句泛化话术 —— 用现场已有的三份信号
   *  （执行图的输出类节点是否出现在 history.outputs、任务日志的分节点进度）
   *  归因到「输出分支被开关节点短路 / 文本子图顶满 max_length 仍无输出」，
   *  让下一步动作（调 max_length / 关 thinking / 简化提示词）能直接读出来。 */
  const reason = describeZeroOutputFailure({
    outputs: entry.outputs ?? {},
    executedWorkflow: Array.isArray(entry.prompt) ? entry.prompt[2] : executedWorkflow,
    logs: state().logs.get(taskId) ?? [],
  });
  trace("history", taskId, "history 有 outputs 但未收集到任何产物", {
    promptId,
    outputs: entry.outputs ?? {},
  });
  log(
    taskId,
    "error",
    `ComfyUI history 有 ${outputsCount} 个节点输出，但没识别出任何可下载产物（${reason}）；原文见 log/comfyui/comfyui-trace.log`,
  );
  await finalizeFailure(taskId, promptId, reason);
}

export function logActualSeed(
  taskId: string,
  actualSeed: number | undefined,
  runtime: ReturnType<typeof extractRuntimeParams>,
): void {
  if (actualSeed === undefined) {
    return;
  }
  log(
    taskId,
    "info",
    `真实执行 seed = ${actualSeed}（${runtime.samplerClassType ?? "KSampler"}@${runtime.samplerNodeId ?? "?"}）`,
  );
}

export function completionSummary(collected: ReturnType<typeof collectDeliverables>): string {
  const parts: Array<string> = [];
  if (collected.images.length > 0) {
    parts.push(`${collected.images.length} 张图像`);
  }
  if (collected.videos.length > 0) {
    parts.push(`${collected.videos.length} 个视频`);
  }
  if (collected.audios.length > 0) {
    parts.push(`${collected.audios.length} 个音频`);
  }
  if (collected.others.length > 0) {
    parts.push(`${collected.others.length} 个文件`);
  }
  if (collected.texts.length > 0) {
    parts.push(`${collected.texts.length} 段文本`);
  }
  return parts.join("、") || "结果";
}
