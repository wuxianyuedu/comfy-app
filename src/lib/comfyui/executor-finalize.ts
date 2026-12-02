/**
 * `executor-finalize.ts` — 任务终态收口（成功下载 / 失败落库）
 * ===========================================================================
 *
 * 终态收口：把一次执行的结束（成功下载 / 失败落库）收到一处。
 *   - {@link complete}         完成入口：抢终态 → `completeInner` → 兜底失败
 *   - `completeInner`          拉 history、收集产物、下载落盘、双写 DB、
 *                              写 manifest / workflow.json 快照
 *   - {@link fail}             对外失败入口（先抢终态再收口）
 *   - {@link finalizeFailure}  真正失败收口（不做 settled 判断）
 *
 * 依赖的通道层（claimSettle / fetchHistoryEntry）在 `executor-ws`，
 * 派发（领取 + 提交）在 `executor-dispatch`。
 *
 * @module comfyui/executor-finalize — 任务终态收口（成功下载 / 失败落库）
 */
// §18.4 三选一：本模块走第三类（纯 Node 宿主）——依赖登记在
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
// 三条 server-only 侧的静态值 import（`../core/repository` 的 taskRepository、
// `./client` 的 getView、`~/lib/log/app-runtime-log` 的 createAppRuntimeLogger）
// 全改成**首次调用时 dynamic import + 允许 configureExecutorFinalize 显式注入**。
// 与 runner-state / trace 同族——「静默 vs 抛错」的边界由调用点决定：DB / 拉取
// 图像是**关键路径**（拿不到 → reject 让 caller 感知），运行时日志是**诊断通道**
// （拿不到 → 静默 skip，与旧契约「日志挂不上不阻塞收口」同构）。
// 注意：本模块**自身**的静态边已解，但传递闭包（./client、./executor-history、
// ./executor-continuation 各自还静态引 server-only 侧）留在后续 PR 拆；登记进
// PURE_NODE_HOSTS 是"标方向 + 消化 scanner unguarded"，**不是**「现在就能在纯
// Node 里 import 本模块」的承诺。
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  collectOutputs,
  extractRuntimeParams,
  selectedOutputNodeIds,
  type RuntimeParams,
} from "./executor-outputs";
import { describeZeroOutputFailure } from "./zero-output-reason";
import { friendlyError } from "./executor-errors";
import { taskOutputDir, taskOutputUrl } from "~/lib/media/output-paths";
import { taxonomyFrom, type ArtifactTaxonomy } from "~/lib/media/artifact-taxonomy";
import { isRecord } from "~/lib/is-record";
import { getWorkflowType, parseModesJson } from "~/lib/workflow/workflow-types";
import { resolveEffectiveWorkflowIO } from "~/lib/workflow/workflow-io-effective";
import { fetchHistoryEntry, traceComfyQueue, type ComfyHistoryEntry } from "./executor-history";
import { historyTraceSummary, historyOutputKeys, trace } from "./trace";
import { kickQueue } from "./executor-continuation";
import { writeTerminal } from "./executor-write-retry";
import {
  state,
  log,
  persistLogs,
  persistRawCli,
  claimFinalize,
  claimSettle,
  releaseDispatchSlot,
  forgetTaskFootprint,
} from "./runner-state";
import type { ValidationError } from "./validation";

/* ── 依赖注入接缝（P3 §5 第 1 期·第三步） ─────────────────────────────── */

/** 三条 server-only 侧依赖的最小形状。宿主（Next 或 executor host）通过
 *  `configureExecutorFinalize` 覆盖任一条；未覆盖的走 dynamic import 兜底。
 *  类型通过 `Awaited<ReturnType<typeof loadRealTaskRepo>>` 从真实例反推，
 *  避开 eslint `consistent-type-imports` 对 `typeof import(...)` 型位的禁用。 */
export async function loadRealTaskRepo() {
  return (await import("../core/repository")).taskRepository;
}
export type TaskRepoLike = Pick<
  Awaited<ReturnType<typeof loadRealTaskRepo>>,
  "findExecutionMeta" | "finalizeSuccessWithImages" | "finalizeFailure"
>;
export type GetViewLike = (filename: string, subfolder: string, type: string) => Promise<Buffer>;
export type RuntimeLoggerLike = {
  error(msg: string, ctx?: unknown): void;
  info(msg: string, ctx?: unknown): void;
  /** 真实运行日志器（app-runtime-log）本就有 warn 档；此前类型漏了它，
   *  导致「该用 warn 的失败」只能降级成 info 或错用 error（ISSUE #4270）。 */
  warn(msg: string, ctx?: unknown): void;
};
export type ExecutorFinalizeDeps = {
  getView: GetViewLike;
  runtimeLog: RuntimeLoggerLike;
  taskRepo: TaskRepoLike;
};

let depsOverride: Partial<ExecutorFinalizeDeps> = {};

/** 显式注入宿主侧的实现。executor host 需在 boot 时至少提供 `taskRepo` 与
 *  `getView`（关键路径），`runtimeLog` 缺省则退化为静默 skip。
 *  Next server 侧不需要调用本函数——首次 getDeps 会走 dynamic import 拿真单例。 */
export function configureExecutorFinalize(next: Partial<ExecutorFinalizeDeps>): void {
  depsOverride = { ...depsOverride, ...next };
}

async function resolveTaskRepo(): Promise<TaskRepoLike> {
  if (depsOverride.taskRepo) {
    return depsOverride.taskRepo;
  }
  return loadRealTaskRepo();
}

async function resolveGetView(): Promise<GetViewLike> {
  if (depsOverride.getView) {
    return depsOverride.getView;
  }
  return (await import("./client")).getView;
}

/** runtime log 是**诊断通道**：拿不到（未注入 + 纯 Node dynamic import 撞
 *  server-only）时静默 skip，与旧契约「日志挂不上不阻塞收口」同构。 */
let _runtimeLoggerCache: RuntimeLoggerLike | null | undefined;
async function resolveRuntimeLogger(): Promise<RuntimeLoggerLike | null> {
  if (depsOverride.runtimeLog) {
    return depsOverride.runtimeLog;
  }
  if (_runtimeLoggerCache !== undefined) {
    return _runtimeLoggerCache;
  }
  try {
    const { createAppRuntimeLogger } = await import("~/lib/log/app-runtime-log");
    _runtimeLoggerCache = createAppRuntimeLogger("task");
  } catch {
    _runtimeLoggerCache = null;
  }
  return _runtimeLoggerCache;
}

/** ComfyUI `status.messages` 条目是 `[type, payload?]` 元组，payload 形状随
 *  版本漂移 —— 只按本层读取的两个位置（`[0]` 类型名 / `[1].exception_message`）
 *  做窄化，其余原样保留。 */
function statusMessageTypeOf(msg: unknown): unknown {
  return Array.isArray(msg) ? msg[0] : undefined;
}

function executionErrorMessageOf(msg: unknown): unknown {
  if (!Array.isArray(msg)) {
    return undefined;
  }
  const payload: unknown = msg[1];
  return isRecord(payload) ? payload.exception_message : undefined;
}

/** 只收字符串数组；不是数组（或含非字符串元素）时回落空数组。 */
function isStringArray(v: unknown): v is Array<string> {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

/** runner-state 的 `executedWorkflow` 是 `Map<string, unknown>`（不在本次 8 文件
 *  改动范围内）—— 经这里统一收口为 `unknown` 读取；`undefined` 归一为 `null`
 *  与拆分前一致（completeInner 内两者等价）。 */
function executedWorkflowOf(taskId: string): unknown {
  /* SAFETY: 类型断言已复核 */
  const map = state().executedWorkflow as ReadonlyMap<string, unknown>;
  return map.get(taskId) ?? null;
}

/** 完成入口：抢终态 → completeInner → 兜底失败。 */
export async function complete(taskId: string, promptId: string) {
  if (!claimSettle(taskId)) {
    return;
  }
  const executedWorkflow = executedWorkflowOf(taskId);
  try {
    await completeInner(taskId, promptId, executedWorkflow);
  } catch (error) {
    // 下载 / 落盘 / 写库任何一步炸了，都必须把任务收口，否则队列同样会卡死。
    const failureMessage = isRecord(error) ? error.message : undefined;
    await finalizeFailure(taskId, promptId, failureMessage ?? "结果处理失败");
  }
}

/* ── manifest（归档件）辅助 ────────────────────────────────────── */

/** 北京时间（UTC+8）的 ISO 带偏移格式：把 UTC 时刻加 8 小时，并把偏移
 *  `+08:00` 写进同一串（替代结尾的 `Z`）。manifest 是给人对照时钟的
 *  归档件，时间一律落北京时间（ISSUE #5009 反馈）。 */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
function beijingIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  return new Date(d.getTime() + BEIJING_OFFSET_MS).toISOString().replace("Z", "+08:00");
}

/** 工坊元数据的**尽力而为**读取：工坊模型名称（工作流上挂的模型标签）与模式。
 *  manifest 是归档件——查不到（宿主未注入该仓储且 dynamic import 失败）就给
 *  null，绝不阻塞收口。 */
/** 产物三级目录的取值：媒体类型取产物首项，模型 / 模式取工作流标签（缺则回落任务行）。 */
function resolveTaxonomy(
  mediaType: string,
  taskRow: { type?: string | null; userId: string; workflowName: string } | null,
  meta: Awaited<ReturnType<typeof loadWorkshopMeta>>,
): ArtifactTaxonomy {
  return taxonomyFrom({
    mediaType,
    modelName: meta?.modelName ?? taskRow?.workflowName ?? null,
    modeCode: meta?.modeCode ?? taskRow?.type ?? null,
  });
}

async function loadWorkshopMeta(
  userId: string | null,
  templateId: string | null,
): Promise<{
  defaultMode: string | null;
  modeCode: string | null;
  modelName: string | null;
  modeName: string | null;
  modes: Array<string>;
  /** 生效 IO 暴露面（App Mode 优先、应用内勾选兜底），用来判哪些节点算产物。 */
  workflowIO: unknown;
} | null> {
  if (userId === null || templateId === null || templateId === "") {
    return null;
  }
  try {
    const repo = await import("../core/repository");
    const tpl = await repo.workflowTemplateRepository.findByIdForUser(userId, templateId);
    if (tpl === null) {
      return null;
    }
    const tagRows = await repo.workflowModelTagRepository.getTemplateTagRows([templateId]);
    const modeCode = tpl.defaultMode ?? tpl.taskType ?? null;
    return {
      defaultMode: tpl.defaultMode ?? null,
      modeCode,
      modelName: tagRows[0]?.name ?? null,
      modeName: modeCode === null ? null : (getWorkflowType(modeCode)?.label ?? null),
      modes: parseModesJson(tpl.modes),
      /* 与详情 / 入队同一份解析（#5666）：App Mode 选中的引脚也要参与
       * 「哪些节点算产物」，不能只认应用内勾选那一列。 */
      workflowIO: resolveEffectiveWorkflowIO({
        rawJson: tpl.rawJson,
        workflowIO: tpl.workflowIO,
      }).io,
    };
  } catch {
    return null;
  }
}

/** 成功收口的归档件：manifest.json（time / files / workshop / params / workflow
 *  五块，见 #5009 反馈）+ workflow.json（本次实际执行的图）。都是尽力而为：
 *  落盘失败只 warn，不阻塞收口。 */
async function writeSuccessManifest(args: {
  actualSeed: number | undefined;
  dir: string;
  executedWorkflow: unknown;
  projectId: string | null;
  reqSeed: string | undefined;
  runtime: RuntimeParams;
  saved: Array<{ localPath: string; mediaType: string }>;
  sizeStr: string;
  taskId: string;
  taskParams: Record<string, unknown>;
  taskRow: {
    createdAt: Date;
    negativePrompt: string | null;
    params: unknown;
    projectId: string | null;
    prompt: string;
    referenceImages: unknown;
    userId: string;
    workflowName: string;
  } | null;
}): Promise<void> {
  const {
    actualSeed,
    dir,
    executedWorkflow,
    projectId,
    reqSeed,
    runtime,
    saved,
    sizeStr,
    taskId,
    taskParams,
    taskRow,
  } = args;
  const taskRuntimeLog = await resolveRuntimeLogger();
  // 项目级产出：写一份可复现的 manifest，便于「按项目归档 + 一键还原」。
  // 结构分五块（ISSUE #5009 反馈：此前混在一起，每部分要清晰）：
  //   time     —— 北京时间（任务创建 / manifest 写入）
  //   files    —— 产物清单
  //   workshop —— 工坊模型名称 / 模式名称
  //   params   —— 工坊参数（本次提交的对外参数）
  //   workflow —— 工作流参数（模板信息 + 本次实际执行的采样参数）
  const referenceImagesRaw: unknown = taskRow?.referenceImages;
  const referenceImages: Array<string> = isStringArray(referenceImagesRaw)
    ? referenceImagesRaw
    : [];
  const templateId = typeof taskParams.workflow === "string" ? taskParams.workflow : null;
  const workshopMeta = await loadWorkshopMeta(taskRow?.userId ?? null, templateId);
  const manifest = {
    taskId,
    projectId,
    time: {
      createdAt: beijingIso(taskRow?.createdAt ?? null),
      writtenAt: beijingIso(new Date()),
    },
    files: saved,
    workshop: {
      modelName: workshopMeta?.modelName ?? null,
      modeCode: workshopMeta?.modeCode ?? null,
      modeName: workshopMeta?.modeName ?? null,
    },
    params: {
      prompt: taskRow?.prompt ?? null,
      negativePrompt: taskRow?.negativePrompt ?? null,
      seed: actualSeed === undefined ? (reqSeed ?? null) : String(actualSeed),
      size: sizeStr || null,
      referenceImages,
      workflowInputs: Array.isArray(taskParams.workflowInputs) ? taskParams.workflowInputs : [],
    },
    workflow: {
      id: templateId,
      name: taskRow?.workflowName ?? null,
      modes: workshopMeta?.modes ?? [],
      defaultMode: workshopMeta?.defaultMode ?? null,
      runtime,
    },
  };
  await fs
    .writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8")
    .catch((writeError: unknown) => {
      /* 复现产物落盘失败要看得见（ISSUE #4270）：DB 说有产物、盘上没有的那类
       * 「磁盘状态对不上」故障，没有这条 warn 就只能靠人肉对账发现。 */
      taskRuntimeLog?.warn(
        `[finalize] manifest.json 落盘失败（dir=${dir}）：${friendlyError(writeError)}`,
      );
    });

  // 落盘本次执行实际用到的 workflow.json。种子等已在
  // manifest.params.seed + TaskImage.seed 持久化，工作流模板后续改动时凭这份快照即可
  // 完整复现本次生成结果。raw 路径为 liblib subgraph 格式（未展开），api 路径为
  // 已展开 graph。
  if (executedWorkflow !== null && executedWorkflow !== undefined) {
    await fs
      .writeFile(path.join(dir, "workflow.json"), JSON.stringify(executedWorkflow, null, 2), "utf8")
      .catch((writeError: unknown) => {
        /* 同上（ISSUE #4270）：工作流快照落盘失败也要留痕，否则后续模板改动
         * 时这份「本次实际用到的图」就无声缺失、无法复现。 */
        taskRuntimeLog?.warn(
          `[finalize] workflow.json 落盘失败（dir=${dir}）：${friendlyError(writeError)}`,
        );
      });
  }
}

async function completeInner(taskId: string, promptId: string, executedWorkflow: unknown = null) {
  // 三条依赖在函数入口一次性解析；后续 call site 沿用旧名字（`taskRepository` /
  // `getView` / `taskRuntimeLog`），改动面小、review 友好。
  // taskRepository / getView 是关键路径（拿不到 → 抛错让 caller 感知）；
  // taskRuntimeLog 是诊断通道（可为 null，两个 call site 用 `?.`）。
  const taskRepository = await resolveTaskRepo();
  const getView = await resolveGetView();
  const taskRuntimeLog = await resolveRuntimeLogger();

  const s = state();

  // 项目级产出：读取任务归属的项目与请求参数，决定磁盘落点 +
  // 复现元数据。projectId 为 localStorage 的 CanvasProject.id（client 侧字符串）。
  const taskRow = await taskRepository.findExecutionMeta(taskId);
  const projectId: string | null = taskRow?.projectId ?? null;
  const paramsRaw: unknown = taskRow?.params;
  const taskParams: Record<string, unknown> = isRecord(paramsRaw) ? paramsRaw : {};
  /* 工坊元数据（含 IO 勾选）只取一次：目录分类与「哪些节点算产物」都吃它。
   * 查不到就给 null，下面按旧行为收全部输出，不阻塞收口。 */
  const templateId = typeof taskParams.workflow === "string" ? taskParams.workflow : null;
  const workshopMeta = await loadWorkshopMeta(taskRow?.userId ?? null, templateId);
  const onlyNodeIds = selectedOutputNodeIds(workshopMeta?.workflowIO ?? null);
  const reqSeed =
    typeof taskParams.seed === "number" || typeof taskParams.seed === "string"
      ? String(taskParams.seed)
      : undefined;
  let reqW: number | undefined, reqH: number | undefined;
  const sizeStr = typeof taskParams.size === "string" ? taskParams.size : "";
  const sizeMatch = /(?<width>\d+)\s*[x×]\s*(?<height>\d+)/i.exec(sizeStr);
  if (sizeMatch) {
    reqW = Number(sizeMatch.groups?.width);
    reqH = Number(sizeMatch.groups?.height);
  }
  /* 显式打一行「拉取 history」：让「最后一个节点跑完」到「history 就绪」之间的
   * 空档可见 —— ComfyUI 在这段是异步的（成功信号先到，产物后落盘），所以在
   * 这个窗口里卡住，否则看起来就像「执行器冻住了」。 */
  log(taskId, "info", "🔍 拉取 ComfyUI history（最长 ~3s）…");
  const entry: ComfyHistoryEntry | null = await fetchHistoryEntry(promptId);
  if (!entry) {
    /* ISSUE #216：这句结论此前是用户能拿到的全部信息（「未找到生成结果」），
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
    return;
  }
  const outputsCount = Object.keys(entry.outputs ?? {}).length;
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

  const msgs: Array<unknown> = entry.status?.messages ?? [];
  const errored = msgs.some((msg) => statusMessageTypeOf(msg) === "execution_error");
  if (errored || entry.status?.status_str === "error") {
    const ex = msgs.find((msg) => statusMessageTypeOf(msg) === "execution_error");
    /* ISSUE #216：执行错误此前只留一句 exception_message，status.messages 的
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
    return;
  }

  /* 只认编辑 IO / App Mode 勾选为输出的节点：没勾选的节点整格不算产物，
   * 连它留下的 images / text 都不下载落库（#5109）。IO 列查不到时 onlyNodeIds
   * 为 null，维持旧行为，避免在没有事实的时候把产物全丢掉。 */
  const { images, videos, audios, others, texts } = collectOutputs(entry.outputs ?? {}, {
    onlyNodeIds,
  });
  const deliverableCount =
    images.length + videos.length + audios.length + others.length + texts.length;
  log(
    taskId,
    "info",
    `可下载产物 ${deliverableCount} 份（有输出的节点 ${outputsCount} 个；只认 IO 勾选的输出节点）`,
  );
  /* 三级目录的取值要等产物收集完才知道媒体类型：首图优先，其次视频 / 音频 / 文本。
   * 地址与磁盘目录同出一份布局，这一句写进 TaskImage.localPath；删除 / 打开侧
   * 改为从 localPath 反推目录，不再各拼一遍。 */
  const primaryMediaType =
    images.length > 0
      ? "image"
      : videos.length > 0
        ? "video"
        : audios.length > 0
          ? "audio"
          : texts.length > 0
            ? "text"
            : "other";
  const taxonomy = resolveTaxonomy(primaryMediaType, taskRow ?? null, workshopMeta);
  const publicBase = taskOutputUrl(taxonomy, taskId);
  const hasOutput =
    images.length || videos.length || audios.length || texts.length || others.length;
  if (!hasOutput) {
    /* ISSUE #216：outputs 非空但收集不到任何产物（未知输出键 / 输出被节点丢弃）
     *  时，把 outputs 原文落 trace，并提示去哪里核对，而不是只报「无输出内容」。
     * ISSUE #4854：失败原因不再停留在这句泛化话术 —— 用现场已有的三份信号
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
    return;
  }

  // KSampler 的真实 seed 不在 outputs 里，藏在
  // entry.prompt[2] 里（ComfyUI 0.33.1 history 格式）。`control_after_generate=
  // randomize` 时默认值是 UI 占位，server 实际抽的 seed 在 history graph
  // `inputs.seed/noise_seed` 字段。这里抽出后优先覆盖 `reqSeed`（用户填的）
  // 与 workflowHints（workflow 元数据），存到 `TaskImage.seed` + `Task.params.runtime`
  // 里让前端历史详情「生成参数卡」能展示真 seed。
  const runtime = extractRuntimeParams(entry);
  const actualSeed: number | undefined = runtime.seed;
  if (actualSeed !== undefined) {
    log(
      taskId,
      "info",
      `真实执行 seed = ${actualSeed}（${runtime.samplerClassType ?? "KSampler"}@${runtime.samplerNodeId ?? "?"}）`,
    );
  }

  const parts: Array<string> = [];
  if (images.length) {
    parts.push(`${images.length} 张图像`);
  }
  if (videos.length) {
    parts.push(`${videos.length} 个视频`);
  }
  if (audios.length) {
    parts.push(`${audios.length} 个音频`);
  }
  if (others.length) {
    parts.push(`${others.length} 个文件`);
  }
  if (texts.length) {
    parts.push(`${texts.length} 段文本`);
  }
  log(taskId, "success", `✓ 生成完成，开始下载 ${parts.join("、") || "结果"}`);

  /* 落盘目录：与 publicBase 同源。越界判据也在这里生效 —— projectId 由客户端
   * 生成，一个 `../../x` 形状过去能把产物写到产物根之外，而
   * `/api/generated/[...path]` 的白名单只认根内，写出去等于文件永远读不到；
   * 现在它变成一次硬失败（由 complete() 收口成 finalizeFailure，用户看得见）。 */
  const dir = taskOutputDir(taxonomy, taskId);
  if (dir === null) {
    throw new Error(`产物目录越界，已拒绝落盘：taskId=${taskId} projectId=${projectId ?? "(无)"}`);
  }
  await fs.mkdir(dir, { recursive: true });
  const saved: Array<{ localPath: string; mediaType: string }> = [];

  /* 这批循环都靠 `entries()` 同时拿下标与元素：写 `images[i]` 就得多一次 `!`
   * 把 `noUncheckedIndexedAccess` 加上的 `undefined` 抹掉，而 `i` 只用于
   * 文件命名与日志序号。 */
  // Images
  for (const [i, im] of images.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await getView(im.filename, im.subfolder ?? "", im.type ?? "");
    const ext = path.extname(im.filename) || ".png";
    const fname = `img_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "image" });
    log(taskId, "info", `下载第 ${i + 1} 张图像`);
  }
  // 视频（mp4 / gif / webm）
  for (const [i, v] of videos.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await getView(v.filename, v.subfolder ?? "", v.type ?? "");
    const ext = path.extname(v.filename) || ".mp4";
    const fname = `vid_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "video" });
    log(taskId, "info", `下载第 ${i + 1} 个视频`);
  }
  // 音频（SaveAudio / AudioComposite）
  for (const [i, a] of audios.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await getView(a.filename, a.subfolder ?? "", a.type ?? "");
    const ext = path.extname(a.filename) || ".wav";
    const fname = `aud_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "audio" });
    log(taskId, "info", `下载第 ${i + 1} 个音频`);
  }
  // 通用 3D / 未知文件产物（mesh、gltf、obj …）
  for (const [i, o] of others.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await getView(o.filename, o.subfolder ?? "", o.type ?? "");
    const ext = path.extname(o.filename) || ".bin";
    const fname = `file_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "other" });
    log(taskId, "info", `下载第 ${i + 1} 个文件`);
  }
  // 文本产物（ShowText）：存成 .txt，结果可读可查。
  for (const [i, text] of texts.entries()) {
    const fname = `txt_${i}.txt`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), text, "utf8");
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "text" });
    log(taskId, "info", `保存第 ${i + 1} 段文本`);
  }

  // 把真 seed + 采样器元数据一起回写 Task。
  // priority：actualSeed (history) > reqSeed (用户填) > null。`runtime` 块独立于
  // `params.seed` 字段（用户输入），便于审计「用户填了什么 vs server 跑的是什么」。
  const taskParamsPatched: Record<string, unknown> = { ...taskParams };
  if (Object.keys(runtime).length > 0) {
    const prevRuntime = taskParamsPatched.runtime;
    taskParamsPatched.runtime = {
      ...(typeof prevRuntime === "object" && prevRuntime ? prevRuntime : {}),
      ...(actualSeed === undefined ? {} : { seed: actualSeed }),
      ...(runtime.steps === undefined ? {} : { steps: runtime.steps }),
      ...(runtime.cfg === undefined ? {} : { cfg: runtime.cfg }),
      ...(runtime.sampler_name === undefined ? {} : { sampler_name: runtime.sampler_name }),
      ...(runtime.scheduler === undefined ? {} : { scheduler: runtime.scheduler }),
      ...(runtime.denoise === undefined ? {} : { denoise: runtime.denoise }),
      ...(runtime.samplerClassType === undefined
        ? {}
        : { sampler_class: runtime.samplerClassType }),
      ...(runtime.samplerNodeId === undefined ? {} : { sampler_node: runtime.samplerNodeId }),
      // 一个工作流可能有多个采样节点：顶层字段只反映主采样器（第一个），完整
      // 逐节点信息随 samplers 数组落库，原始 JSON 因此能展示全部 KSampler。
      ...(runtime.samplers && runtime.samplers.length > 0 ? { samplers: runtime.samplers } : {}),
      source: "history",
    };
  }

  // ── 方案 B: 任务完成时双写执行快照到 DB 行 ──
  // WorkflowTemplate 是覆盖式单行存储，模板重新导入会整体覆盖 rawJson/graph，
  // 导致历史任务无法精确复现当时实际跑的工作流。这里把本次执行实际用到的
  // workflow 一并写进 Task.workflowSnapshot，使「任务」与「模板当前版本」彻底
  // 解耦、可独立复现。`source: "execution"` 标记这是执行时自动捕获的独立副本。
  const workflowSnapshot =
    executedWorkflow === null || executedWorkflow === undefined
      ? undefined
      : {
          workflow: executedWorkflow,
          capturedAt: new Date().toISOString(),
          source: "execution",
        };

  /* 与 finalizeFailure 共用同一把「DB 终态一次写入」锁：若 reaper 已把
   *  这条任务判过终态，就不再覆盖，避免「执行日志说成功、应用日志说失败」
   *  这类矛盾（反之亦然）。 */
  if (!claimFinalize(taskId)) {
    log(taskId, "warn", "跳过重复收口：终态已由其它路径落库（本次结果：成功）");
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }
  /* 成功收口与产物行同事务（ISSUE #3881）：原先 finalizeSuccess 提交后
   * createImages 失败会留下「SUCCEEDED 但 0 行产物」的半态；两写同为同连接
   * 纯 DB 写，收进一个 immediate 事务，失败整体回滚（任务保持 RUNNING，
   * 回收器下一轮对账）。重试预算仍只罩这一整段（writeTerminal 的口径不变）。 */
  const outcome = await writeTerminal(taskId, "成功收口", () =>
    taskRepository.finalizeSuccessWithImages(
      taskId,
      {
        resultImages: saved,
        params: taskParamsPatched,
        ...(workflowSnapshot ? { workflowSnapshot } : {}),
      },
      saved.map((s2, i) => ({
        localPath: s2.localPath,
        sortIndex: i,
        isCover: i === 0,
        mediaType: s2.mediaType,
        seed: actualSeed === undefined ? (reqSeed ?? null) : String(actualSeed),
        width: s2.mediaType === "image" ? (reqW ?? null) : null,
        height: s2.mediaType === "image" ? (reqH ?? null) : null,
      })),
    ),
  );
  /* 只把「状态那一次写」纳入重试预算：下面的产物行与日志刷盘若失败，行已经是
   * SUCCEEDED（用户看得见终态），属于另一种坏法（少几行产物），不在 #1250 这条上。 */
  if (outcome !== "written") {
    /* 进程内的 claimFinalize 挡得住同进程的重复收口，挡不住跨进程：这一行
     *  可能已被对侧宿主收口（或压根不归本宿主）。此时**不再补 TaskImage 行**——
     *  给一条不归自己、且终态已由别人落定的行挂产物，等于凭空多出两套结果。 */
    log(
      taskId,
      "warn",
      `成功收口未落库（${outcome}）：终态已由别处落定或归属不属于本进程，产物行不补写`,
    );
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }

  // 项目级产出：写归档件 manifest.json（time / files / workshop / params /
  // workflow 五块）+ 本次实际执行的 workflow.json。都是尽力而为，失败只 warn。
  await writeSuccessManifest({
    taskId,
    projectId,
    dir,
    taskRow,
    taskParams,
    saved,
    actualSeed,
    reqSeed,
    sizeStr,
    runtime,
    executedWorkflow,
  });

  await persistLogs(taskId);
  /* 完整原文这一包只在收口时写一次（见 `persistRawCli` 的分工说明）：执行侧是谁
   * 不重要，读的人永远从库里取（P3 §5 ADR §14 D1 的 4-B2）。 */
  await persistRawCli(taskId);
  taskRuntimeLog?.info(`任务完成 ${taskId}`, { outputs: saved.length });
  /* 打一行「总耗时 Xs」：让用户看到整轮跑的墙上时间。startedAt 缺失时退化成一句
   * 通用说明 —— 这只在「上一次服务端生命周期入队、本次重新接管」时才会发生，
   * 极其罕见。 */
  const startedAt = s.startedAt.get(taskId);
  if (startedAt !== undefined) {
    const elapsedSec = Math.max(0, Math.round((Date.now() - startedAt) / 100) / 10);
    log(taskId, "info", `✓ 全部完成（总耗时 ${elapsedSec}s）`);
  }
  /* 本进程对这一行的记账一次清完（键表就是那份判据读的四样，见 runner-state）。
   * 成功收口**不**动 `settled` / `finalized`：这一行的终态确实落库了，那两把锁
   * 还要挡住「同进程另一条路径再写一次」。 */
  forgetTaskFootprint(taskId, promptId);
  kickQueue();
}

/** 对外的失败入口：先抢终态，再收口。
 *  `validationErrors` 为可选的结构化校验错误（ComfyUI /prompt 的
 *  `node_errors` 拆解），仅在「提交即校验失败」路径传入；其它失败
 *  （超时/执行异常）不携带，落库为 null。 */
export async function fail(
  taskId: string,
  promptId: string,
  error: unknown,
  validationErrors?: Array<ValidationError>,
) {
  if (!claimSettle(taskId)) {
    return;
  }
  await finalizeFailure(taskId, promptId, error, validationErrors);
}

/** 真正的失败收口。**不做 settled 判断** —— 调用方必须已经抢到终态。
 *  `error` 故意放宽为 `unknown`：ComfyUI 的 `execution_error.exception_message`
 *  在某些版本（kaytool v0.28）里是结构化对象，`friendlyError` 会剥出真正的
 *  `.message`/`.exception_message`，而不是直接 toString() 成 "[object Object]"。*/
export async function finalizeFailure(
  taskId: string,
  promptId: string,
  error: unknown,
  validationErrors?: Array<ValidationError>,
) {
  // 与 completeInner 同一套 lazy 依赖，只取本函数用到的两条（getView 在成功分支
  // 才用，这里不 resolve）。taskRepository 是关键路径（拿不到 → reject 让 caller
  // 感知），taskRuntimeLog 是诊断通道（可 null、静默 skip）。
  const taskRepository = await resolveTaskRepo();
  const taskRuntimeLog = await resolveRuntimeLogger();
  const s = state();
  const friendly = friendlyError(error) || "任务失败";
  /* 一次性落库锁：同一任务可能被 executor（complete/fail 的异常分支）、
   *  看门狗、reaper 多条路径同时尝试收口。首个写入者落库 + 写日志，其余
   *  直接跳过——否则后写入的原因会覆盖先写入的，SSE（执行日志）与
   *  DB / 应用日志就会显示两个互相矛盾的失败原因。 */
  if (!claimFinalize(taskId)) {
    log(taskId, "warn", `跳过重复收口：终态已由其它路径落库（本次原因：${friendly}）`);
    /* 仍需释放活跃槽位并推进队列，否则重复收口会把队列卡死。 */
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }
  /* 失败分支同样打出总耗时：让用户知道「这个任务其实跑了 Xs 才失败」，而不是
   * 「它一上来就死了」。 */
  const startedAt = s.startedAt.get(taskId);
  const elapsedSuffix =
    startedAt === undefined
      ? ""
      : `（已运行 ${Math.max(0, Math.round((Date.now() - startedAt) / 100) / 10)}s）`;
  log(taskId, "error", `✗ 生成失败：${friendly}${elapsedSuffix}`);

  const outcome = await writeTerminal(taskId, "失败收口", () =>
    taskRepository.finalizeFailure(
      taskId,
      friendly,
      validationErrors !== undefined && validationErrors.length > 0 ? validationErrors : undefined,
    ),
  );
  if (outcome !== "written") {
    /* 典型现场：用户先点取消（行已是 CANCELLED），随后被 kill 的执行进程走到
     *  这里——守卫把它挡成「不改写别人的终态」。后面的清理照做（槽位、内存映射、
     *  日志），只有落库这一步没发生。 */
    log(taskId, "warn", `失败收口未落库（${outcome}）：终态已由别处落定或归属不属于本进程`);
  }

  await persistLogs(taskId);
  await persistRawCli(taskId);
  taskRuntimeLog?.error(`任务失败 ${taskId}: ${friendly}`);
  /* 与成功分支同一份清理（键表见 runner-state）：`executedWorkflow` 过去只在成功
   * 分支清，失败分支一直留着 —— 既泄漏内存，又让「本进程还在执行这一行」被
   * reaper 的 `isTaskClaimedInProcess` 读成真的，把孤儿回收永久挡住。 */
  forgetTaskFootprint(taskId, promptId);
  /*  这里过去先发一个合成 "state"、再发一个 "error" 事件：那时 SSE 订阅的
   *  是进程内 EventEmitter，缺了这两帧，画布的节点会永远停在「生成中」。现在
   *  SSE 只读库（ADR §13-3C），上面的 finalizeFailure 落库加 persistLogs 就是
   *  客户端看到失败的唯一来源——两种宿主同形，事件顺序也就不再是契约。 */
  kickQueue();
}
