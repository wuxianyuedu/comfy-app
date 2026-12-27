"use client";

import { planRework } from "~/lib/workshop/controlled-rework";
import { recordReworkVersion } from "~/lib/workshop/controlled-rework-store";
import {
  buildLibraryWorkflowInput,
  LOCAL_TASK_TIMEOUT_MS,
  observeTaskUntilSettled,
  prepareLocalInputImage,
  startLocalGenerate,
  withGenerationAttribution,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import {
  buildShotReworkTraceInput,
  isShotUpscaleFactor,
  isUsableReworkRegion,
  maskCustomInputIdOf,
  SHOT_REWORK_LABEL,
  SHOT_REWORK_MODE,
  type ShotReworkKind,
  type ShotReworkRegion,
  type ShotReworkTraceInput,
  type ShotReworkWorkflowLike,
  type ShotUpscaleFactor,
} from "~/lib/workshop/shot-rework";
import type { Shot } from "~/lib/workshop/types";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { vanillaApi } from "~/trpc/vanilla";
import { parseShotSize } from "../shot-size-config";
import { buildMaskPngDataUrl } from "../shot-rework-mask";

export type ShotReworkOptions = {
  factor?: ShotUpscaleFactor;
  prompt?: string;
  region?: ShotReworkRegion;
  workflowId?: string;
};

export type ShotReworkResult = {
  ok: boolean;
  taskId: string;
};

type ResolvedRework = {
  factor?: ShotUpscaleFactor;
  kind: ShotReworkKind;
  prompt: string;
  region?: ShotReworkRegion;
  sourceImage: string;
  workflow: ShotReworkWorkflowLike;
};

type EncapsulatedLibraryInput = Awaited<ReturnType<typeof buildLibraryWorkflowInput>>;

type ReworkExecution = {
  built: EncapsulatedLibraryInput;
  maskFile: string | null;
  notices: Array<string>;
  taskId: string;
  trace: ShotReworkTraceInput;
};

function sourceFailure(shot: Shot): string | null {
  if ((shot.imageUrl ?? "") === "") {
    return "这张镜头还没有定稿图，先「生成此镜头」后再做局部重绘 / 放大";
  }
  if (shot.status === "running") {
    return "这张镜头正在生成中，等它落定后再做局部重绘 / 放大";
  }
  if (!shot.taskId) {
    return "这张定稿图缺少原任务号，无法建立 parentId 追溯；请先用当前模型重新生成一次";
  }
  return null;
}

function workflowFailure(kind: ShotReworkKind): string {
  return `工作流库里还没有「${SHOT_REWORK_LABEL[kind]}（${SHOT_REWORK_MODE[kind]}）」模式的图片工作流；先在模型库登记并封装该模式的工作流`;
}

function optionFailure(kind: ShotReworkKind, options: ShotReworkOptions): string | null {
  if (kind === "local-redraw" && !isUsableReworkRegion(options.region)) {
    return "请先在图上拖出要重绘的区域（框选太小会被忽略）";
  }
  if (kind === "upscale" && !isShotUpscaleFactor(options.factor)) {
    return "放大倍率只能是 2× 或 4×";
  }
  return null;
}

function resolvePrompt(
  shot: Shot,
  kind: ShotReworkKind,
  options: ShotReworkOptions,
): { failure: string } | { prompt: string } {
  const edited = options.prompt?.trim() ?? "";
  if (kind === "local-redraw" && edited === "" && shot.prompt.trim() === "") {
    return { failure: "局部重绘需要一句提示词：要改成什么" };
  }
  if (kind === "local-redraw") {
    return { prompt: edited === "" ? shot.prompt.trim() : edited };
  }
  return { prompt: shot.prompt.trim() };
}

/** 校验收参并挑出承接工作流；失败时给一句可行动的中文提示。 */
export function resolveRework(
  shot: Shot,
  kind: ShotReworkKind,
  options: ShotReworkOptions,
  workflow: ShotReworkWorkflowLike | null,
): { failure: string } | { resolved: ResolvedRework } {
  const failure = sourceFailure(shot);
  if (failure !== null) {
    return { failure };
  }
  if (workflow === null) {
    return { failure: workflowFailure(kind) };
  }
  const badOption = optionFailure(kind, options);
  if (badOption !== null) {
    return { failure: badOption };
  }
  const wantedPrompt = resolvePrompt(shot, kind, options);
  if ("failure" in wantedPrompt) {
    return wantedPrompt;
  }
  const region = options.region;
  const factor = options.factor;
  return {
    resolved: {
      kind,
      prompt: wantedPrompt.prompt,
      sourceImage: shot.imageUrl ?? "",
      workflow,
      ...(region === undefined ? {} : { region }),
      ...(factor === undefined ? {} : { factor }),
    },
  };
}

async function uploadReworkMask(
  sourceImage: string,
  region: ShotReworkRegion,
): Promise<{ maskCustomId: string | null; maskFile: string }> {
  const maskDataUrl = await buildMaskPngDataUrl(sourceImage, region);
  const maskFile = await prepareLocalInputImage(maskDataUrl);
  try {
    const contractList = await vanillaApi.llm.modeContractsGet.query();
    const contract = contractList.contracts.find((item) => item.mode === "INPAINT");
    return { maskCustomId: maskCustomInputIdOf(contract), maskFile };
  } catch {
    /* catch-ignore: 契约读取失败时蒙版仍随任务落库，只是无法自动下发给自定义口；调用方会提示。 */
    return { maskCustomId: null, maskFile };
  }
}

function collectReworkNotices(args: {
  built: EncapsulatedLibraryInput;
  kind: ShotReworkKind;
  maskCustomId: string | null;
  maskFile: string | null;
}): Array<string> {
  const { built, kind, maskCustomId, maskFile } = args;
  const parts: Array<string | null> = [
    describeUnmatchedInputs(built.unmatched),
    ...(built.warnings ?? []),
  ];
  if (kind === "local-redraw" && maskFile !== null && maskCustomId === null) {
    parts.push(
      "工作流库的 Inpaint 契约没有图片型自定义口承接蒙版：蒙版文件已随任务记录，但未下发到工作流",
    );
  }
  return [...new Set(parts.filter((part): part is string => part !== null && part !== ""))];
}

async function optionalMask(
  resolved: ResolvedRework,
): Promise<{ maskCustomId: string | null; maskFile: string | null }> {
  if (resolved.kind === "local-redraw" && resolved.region !== undefined) {
    return await uploadReworkMask(resolved.sourceImage, resolved.region);
  }
  return { maskCustomId: null, maskFile: null };
}

function reworkValues(
  shot: Shot,
  prompt: string,
  sourceFile: string,
  mask: { maskCustomId: string | null; maskFile: string | null },
) {
  const negative = shot.negativePrompt.trim();
  return {
    prompt,
    size: parseShotSize(shot.params["size"]),
    referenceImages: [sourceFile],
    ...(negative === "" ? {} : { negativePrompt: negative }),
    ...(mask.maskCustomId === null || mask.maskFile === null
      ? {}
      : { custom: { [mask.maskCustomId]: mask.maskFile } }),
  };
}

function reworkTrace(shot: Shot, resolved: ResolvedRework, maskFile: string | null) {
  return buildShotReworkTraceInput({
    kind: resolved.kind,
    mask: maskFile,
    originalTaskId: shot.taskId ?? "",
    sourceImage: resolved.sourceImage,
    maskRegion: resolved.region ?? null,
    upscaleFactor: resolved.factor ?? null,
  });
}

function recordRework(args: {
  maskFile: string | null;
  resolved: ResolvedRework;
  shot: Shot;
  taskId: string;
  trace: ShotReworkTraceInput;
}) {
  const { maskFile, resolved, shot, taskId, trace } = args;
  recordReworkVersion(
    planRework({
      kind: resolved.kind,
      shotId: shot.id,
      originalTaskId: shot.taskId ?? "",
      originalSnapshot: shot,
      newTaskId: taskId,
      createdAt: new Date().toISOString(),
      reason: SHOT_REWORK_LABEL[resolved.kind],
      scope: "single-shot",
      entityId: shot.id,
      overrides: {
        prompt: resolved.prompt,
        ...(maskFile === null ? {} : { mask: maskFile }),
        ...(trace.maskRegion === undefined ? {} : { maskRegion: trace.maskRegion }),
        ...(trace.upscaleFactor === undefined ? {} : { upscaleFactor: trace.upscaleFactor }),
      },
      ...(resolved.region === undefined ? {} : { region: resolved.region }),
    }),
  );
}

/** 生成并排队新任务：源图 / 蒙版走既有输入上传通道，`parentId` 指回原任务。 */
export async function executeReworkTask(args: {
  onNotice?: ((message: string) => void) | undefined;
  projectId: string;
  resolved: ResolvedRework;
  shot: Shot;
}): Promise<ReworkExecution> {
  const { onNotice, projectId, resolved, shot } = args;
  const [sourceFile, mask] = await Promise.all([
    prepareLocalInputImage(resolved.sourceImage),
    optionalMask(resolved),
  ]);
  const values = reworkValues(shot, resolved.prompt, sourceFile, mask);
  const built = await buildLibraryWorkflowInput(
    resolved.workflow.id,
    values,
    SHOT_REWORK_MODE[resolved.kind],
  );
  const trace = reworkTrace(shot, resolved, mask.maskFile);
  const input: GenerateInput = { ...built.input, ...trace, prompt: resolved.prompt };
  const taskId = await startLocalGenerate(
    withGenerationAttribution(input, { projectId, shotId: shot.id }),
  );
  recordRework({ maskFile: mask.maskFile, resolved, shot, taskId, trace });
  const notices = collectReworkNotices({
    built,
    kind: resolved.kind,
    maskCustomId: mask.maskCustomId,
    maskFile: mask.maskFile,
  });
  if (notices.length > 0) {
    onNotice?.(notices.join("；"));
  }
  return { built, maskFile: mask.maskFile, notices, taskId, trace };
}

/** 等新任务落定；拿到第一张图片即写回镜头。 */
export async function awaitReworkTask(
  taskId: string,
  shotId: string,
  patchShot: (id: string, patch: Partial<Shot>) => void,
): Promise<{ imageUrl?: string; message?: string; ok: boolean }> {
  return await new Promise((resolve) => {
    let settled = false;
    let latestImage: string | undefined;
    const finish = (result: { imageUrl?: string; message?: string; ok: boolean }) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
    observeTaskUntilSettled({
      taskId,
      timeoutMs: LOCAL_TASK_TIMEOUT_MS,
      onOutput: (out) => {
        if (isWantedOutput("image", out)) {
          latestImage = out.url;
          patchShot(shotId, { imageUrl: out.url });
        }
      },
      onSettled: (result) => {
        if (result.ok) {
          finish(latestImage === undefined ? { ok: true } : { imageUrl: latestImage, ok: true });
        } else {
          finish({ message: result.message ?? "重绘 / 放大失败", ok: false });
        }
      },
      onIdleTimeout: (snapshot) => {
        const out =
          snapshot?.status === "SUCCEEDED"
            ? (snapshot.outputs.find((item) => item.kind === "image") ?? snapshot.outputs[0])
            : undefined;
        if (out === undefined) {
          finish({ message: "任务超时（30 分钟无进展）", ok: false });
        } else {
          finish({ imageUrl: out.url, ok: true });
        }
      },
    });
  });
}
