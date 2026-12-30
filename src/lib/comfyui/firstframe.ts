/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/* 共享助手：为本机文生视频合成首帧 —— 先在本机 ComfyUI 上跑一遍文生图，
 * 再把结果上传进 ComfyUI 的 input 目录，供图生视频的工作流消费。
 * 不走云、不需要授权 —— 全程本地。 */
//
// 图片这一跳没有内置模板（内置 txt2img 与 `__PROMPT__` 系列 token 替换已移除）：
// 调用方必须给一个**工作流库工作流 id**（图类、配好对外参数），本模块按工坊
// 的封装口径下发 提示词 / 尺寸，其余参数用工作流默认值。

import "server-only";
import { promises as fs } from "node:fs";
import type { SizeSpec } from "~/lib/media/size-presets";
import { artifactDiskPath } from "~/lib/media/output-paths";
import { firstFrameWaitFor, backoffDelayMs } from "~/lib/retry-policy";
import { resolveTaskTimeoutMs } from "~/lib/workflow/workflow-timeout";
import { isRecord } from "~/lib/is-record";
import { isTerminalTaskStatus } from "~/lib/task-state";
import { taskRepository } from "../core/repository-task";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { logger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import { uploadImage } from "./client";
import type { CharacterLora } from "~/lib/workshop/character-loras";
import type { WorkshopExposedValues } from "~/lib/workshop/workflow-encapsulation-types";

export type SynthesizeFirstFrameResult = {
  /** 可取回的应用产物地址（/api/generated/...）；直接当图片地址写回角色/镜头。 */
  imageUrl: string;
  /** 上传进 ComfyUI input 目录后的文件名；只有需要喂给后续工作流的调用方使用。 */
  inputImageName: string;
  /** 入参传了 seed 时原样回传（与任务 values 中的 seed 一致，便于复现）。 */
  seed?: number;
  taskId: string;
  /** 入队时未生效的参数提示（工作流没有对应端口，沿用默认值）。 */
  warnings?: Array<string>;
};

export type SynthesizeFirstFrameOpts = {
  /** 本次参考图里身份参考（定妆照/三视图）的数量；用于封装层槽位不足时阻断。 */
  identityReferenceCount?: number;
  /** 角色 LoRA 绑定（按出场顺序收集；经封装层按工作流槽位下发 / 截断）。 */
  loras?: ReadonlyArray<CharacterLora>;
  negative?: string | undefined;
  projectId?: string | null;
  prompt: string;
  /** 参考图（已上传到 ComfyUI 输入目录）：包含角色定妆照 / 三视图 / 表演参考代表帧。 */
  referenceImages?: Array<string>;
  /** 采样种子：给了就落到工作流的「种子」口上（作者没连这一口则落不下去、用图内 seed）。 */
  seed?: number;
  size?: SizeSpec | undefined;
  userId: string;
  /** 用来合成首帧的**图类**工作流库工作流 id。 */
  workflowId: string;
};

function buildFirstFrameValues(opts: SynthesizeFirstFrameOpts): WorkshopExposedValues {
  const refs = opts.referenceImages;
  const hasRefs = refs !== undefined && refs.length > 0;
  const hasIdentity = (opts.identityReferenceCount ?? 0) > 0;
  return {
    prompt: opts.prompt,
    ...(opts.loras === undefined || opts.loras.length === 0 ? {} : { loras: [...opts.loras] }),
    ...(opts.negative === undefined ? {} : { negativePrompt: opts.negative }),
    ...(opts.size === undefined ? {} : { size: opts.size }),
    ...(opts.seed === undefined ? {} : { seed: opts.seed }),
    ...(hasRefs
      ? {
          referenceImages: refs,
          ...(hasIdentity ? { identityReferenceCount: opts.identityReferenceCount } : {}),
        }
      : {}),
  };
}

export async function synthesizeFirstFrame(
  opts: SynthesizeFirstFrameOpts,
): Promise<SynthesizeFirstFrameResult> {
  const { userId, workflowId, projectId } = opts;
  const { taskId, warnings } = await createWorkflowRunTask({
    userId,
    workflowId,
    projectId: projectId ?? null,
    values: buildFirstFrameValues(opts),
  });

  /* 等待失败要补偿取消（#4222）：这个 taskId 已经在队列里，失败/超时后若不撤，
   * 它会照常被派发执行、占满 MAX_CONCURRENCY=1 的唯一执行槽烧 GPU，而产物
   * （首帧）已无人消费——后续所有出图任务在它跑完前全部排队。补偿与 film
   * orchestrator 记账失败路径的 `cancelTask(taskId).catch(...)` 同形：尽力撤，
   * 撤不掉（任务已终态 / DB 撞锁）就让位，不掩盖原始错误。任务已 SUCCEEDED
   * 的上传失败不走这里（cancelTask 是条件更新，终态行本来就不会被改写）。 */
  /* 首帧等候包络按这条任务自己的超时派生（ISSUE #5378）：入队时已把解析值
   * 写进 params，这里读回即可，不回查模板（在队任务不受模板后续改动影响）。 */
  const taskRow = await taskRepository.findById(taskId);
  const timeoutMs = resolveTaskTimeoutMs(taskRow?.params);
  let localPath: string;
  try {
    localPath = await waitForImage(taskId, timeoutMs);
  } catch (error) {
    await cancelTask(taskId).catch((cancelError: unknown) => {
      /* 补偿取消失败要看得见（ISSUE #4269，范式同 film orchestrator #4254）：
       * 撤不掉的任务会照常被派发、占满 MAX_CONCURRENCY=1 的唯一执行槽烧 GPU，
       * 阻塞后续全部出图任务——不能静默。不掩盖原始错误：下面照常 throw。 */
      logger.warn(
        `[firstframe] 补偿取消任务失败（task=${taskId}）：${errorText(cancelError, "补偿取消失败")}`,
      );
    });
    throw error;
  }
  /* 地址 → 磁盘只有一处判据（含越界）。这一句此前是自己拼的
   * `path.join(cwd, "public", localPath 去掉 /api/)` —— 与成片合成那侧
   * **对同一个输入结论相反**（那侧忘了剥 `api/`，于是永远找不到文件），
   * 两条都是同一份布局的第二次实现，收口见 `~/lib/media/output-paths`。 */
  const abs = artifactDiskPath(localPath);
  if (abs === null) {
    throw new Error(`首帧的产物地址不合法：${localPath}`);
  }
  const buf = await fs.readFile(abs);
  const res = await uploadImage(buf, `ff_${taskId}.png`, "input");
  if (res.name === undefined || res.name === "") {
    throw new Error("首帧上传失败");
  }
  return {
    imageUrl: localPath,
    inputImageName: res.name,
    taskId,
    ...(opts.seed === undefined ? {} : { seed: opts.seed }),
    ...(warnings === undefined ? {} : { warnings }),
  };
}
// 成功时以第一张生成图的本地路径 resolve；出错/超时 reject。
//
// **读库里那一行，而不是订阅进程内事件**（P3 §5 ADR §14 D1 摘掉的第一个进程内
// 依赖）：emitter 只在写它的那个进程里响，`COMFY_EXECUTOR=host` 下执行的是宿主
// 进程，Next 这一侧永远等不到 `done` 帧——旧写法的表现是「文生视频」的第一跳
// 挂满 5min 超时后整条失败。DB 行是两种宿主共同的收口源（SSE 自 3-C 起也走
// 同一条），所以这里与 `/api/tasks/[id]/stream` 的轮询同形。
async function waitForImage(taskId: string, timeoutMs: number): Promise<string> {
  const wait = firstFrameWaitFor(timeoutMs);
  const startedAt = Date.now();
  let lastActivityAt = startedAt;
  let lastProgress: number | null = null;
  let lastStatus: string | null = null;
  for (let attempt = 0; attempt <= wait.maxAttempts; attempt++) {
    const row = await taskRepository.findExecutionProgress(taskId);
    /* 行读不到 = 这一跳的任务已被删（用户清了历史）。不静默续等：那样只会
     * 变成「首帧生成超时」，把一个明确的删除问题伪装成性能问题。 */
    if (!row) {
      throw new Error("首帧任务已不存在（可能被删除）");
    }
    if (isTerminalTaskStatus(row.status)) {
      if (row.status !== "SUCCEEDED") {
        const fallback =
          row.status === "TIMEOUT" ? "首帧生成超时" : `首帧生成失败（${row.status}）`;
        throw new Error(row.error ?? fallback);
      }
      const outputs: Array<unknown> = Array.isArray(row.resultImages) ? row.resultImages : [];
      const first = outputs.find((im) => isRecord(im) && im["mediaType"] === "image");
      if (!isRecord(first) || typeof first["localPath"] !== "string" || first["localPath"] === "") {
        throw new Error("首帧无图像输出");
      }
      return first["localPath"];
    }
    /* 与 WS 执行器同一口径：进度（或排队 → 运行）发生变化才算有活动并续期；
     * 停在同一个进度超过无活动窗口才放弃，不再按固定总墙钟提前撤单。 */
    const now = Date.now();
    if (row.progress !== lastProgress || row.status !== lastStatus) {
      lastProgress = row.progress;
      lastStatus = row.status;
      lastActivityAt = now;
    }
    if (now - lastActivityAt >= wait.idleTimeoutMs) {
      throw new Error(
        `首帧生成超时：连续 ${Math.max(1, Math.round(wait.idleTimeoutMs / 60_000))} 分钟无进度`,
      );
    }
    if (now - startedAt >= wait.absoluteTimeoutMs) {
      throw new Error(
        `首帧生成超时：达到等待绝对上限（约 ${Math.max(1, Math.round(wait.absoluteTimeoutMs / 60_000))} 分钟）`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, backoffDelayMs({ ...wait, attempt })));
  }
  throw new Error("首帧生成超时");
}
