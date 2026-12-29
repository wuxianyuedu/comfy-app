"use client";
import { errorMessage } from "~/lib/error-message";
import {
  buildLibraryWorkflowInput,
  LOCAL_TASK_TIMEOUT_MS,
  prepareShotReferences,
  remoteReferenceSelection,
  startLocalGenerate,
  withGenerationAttribution,
  observeTaskUntilSettled,
  type GenerateInput,
  type RemoteReferenceSelection,
} from "~/lib/workshop/generation-client";
import { buildShotReferenceInput } from "~/lib/workshop/reference-roles";
import { resolveShotModelPrompt } from "~/lib/workshop/prompt-compiler";
import { resolveWorkflowOptionDialect } from "~/lib/workshop/generation-client-workflows";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import type { Character, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import type { PromptMeta } from "~/lib/workshop/prompt-builder";
import { findSceneById, findStyleBySlug } from "../shot-studio-helpers";
import type { TestCandidate } from "../model-test-config-candidates";
import type { Props } from "../ShotStudioParts";
import { generateRemoteShot, resolveSeed } from "../ShotStudioParts";
import { parseShotSize, type ShotSizeState } from "../shot-size-config";
/** 参考图上传失败 / 槽位截断 / 工作流未命中端口的提示合并成一条（去重、丢弃空值）。 */
function shotNoticeText(
  refs: { failedCount: number; warnings: ReadonlyArray<string> },
  extras: ReadonlyArray<string | null | undefined>,
): string {
  const notices = [
    ...(refs.failedCount > 0 ? [`${refs.failedCount} 张参考图上传失败，本次生成未使用它们`] : []),
    ...refs.warnings,
    ...extras,
  ].filter((part): part is string => part !== null && part !== undefined && part !== "");
  return [...new Set(notices)].join("；");
}

/** 远端 I2I 的参考图选择与截断提示；非 I2I 不传参考图。 */
function remoteReferencesFor(
  shot: Shot,
  characters: Props["characters"],
  mode: string,
  onNotice: Props["onNotice"],
): RemoteReferenceSelection | null {
  if (mode !== "I2I") {
    return null;
  }
  const references = remoteReferenceSelection(shot, characters);
  if (references.warnings.length > 0) {
    onNotice([...new Set(references.warnings)].join("；"));
  }
  return references;
}

export function useShotStudioGeneration({
  characters,
  flushProgress,
  meta,
  modelSelection,
  onNotice,
  patchShot,
  projectId,
  reportProgress,
  scenes,
  seedInput,
  selectedCandidate,
  setShotError,
  shotSize,
  styles,
}: {
  characters: Array<Character>;
  flushProgress: (key: string, value: number) => void;
  meta?: PromptMeta | undefined;
  modelSelection: Props["modelSelection"];
  onNotice: Props["onNotice"];
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: Props["projectId"];
  reportProgress: (key: string, value: number) => void;
  scenes: Array<Scene>;
  seedInput: string;
  selectedCandidate: TestCandidate | null;
  setShotError: (id: string, message: string | undefined) => void;
  shotSize: ShotSizeState;
  styles: Array<StyleRef>;
}) {
  /** 等一个本地 ComfyUI 任务；SSE 流落定后 resolve。
   *
   * 安全阀走 `observeTaskUntilSettled` 的无响应看门狗：进展帧续期，
   * 连续 30 分钟静默才触发；触发时先查任务真值对账——其实已成功就采纳产物。 */
  async function runLocalTask(shotId: string, taskId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      observeTaskUntilSettled({
        taskId,
        timeoutMs: LOCAL_TASK_TIMEOUT_MS,
        onProgress: (p) => {
          reportProgress(shotId, p);
        },
        onOutput: (out) => {
          /* 只收图片产物：「排除另一种」会把后到的 text/other 产物
           * 覆盖进 imageUrl（工作流带 ShowText 类输出节点时很常见）。 */
          if (isWantedOutput("image", out)) {
            patchShot(shotId, { imageUrl: out.url });
          }
        },
        onSettled: (r) => {
          /* 落定即写终值（见 VideoStudio 同处注释）。 */
          flushProgress(shotId, 100);
          patchShot(shotId, { status: r.ok ? "done" : "failed" });
          if (!r.ok) {
            setShotError(shotId, r.message ?? "生成失败");
          }
          resolve();
        },
        onIdleTimeout: (snapshot) => {
          const out =
            snapshot?.status === "SUCCEEDED"
              ? (snapshot.outputs.find((o) => o.kind === "image") ?? snapshot.outputs[0])
              : undefined;
          if (out) {
            flushProgress(shotId, 100);
            patchShot(shotId, { status: "done", imageUrl: out.url });
          } else {
            patchShot(shotId, { status: "failed" });
            setShotError(shotId, "任务超时（30 分钟无进展）");
          }
          resolve();
        },
      });
    });
  }

  /** 返回本机任务的 taskId（抽卡优选要收集候选；API 直连与门禁早退为 null）。 */
  async function generateShot(shot: Shot): Promise<string | null> {
    if (!shot.prompt.trim()) {
      setShotError(shot.id, "提示词为空,请先填写或完成上一阶段提取");
      return null;
    }
    /* 门禁放在入口：没选模型（或选中候选已下架）不带空 workflow id
     * 去拉详情，也不落到按「通道设置里最后一个模型」的旧回落。 */
    if (selectedCandidate === null) {
      setShotError(shot.id, "请先选择图片模型（先选模式：文生图 / 图像编辑…，再选模型）");
      return null;
    }
    setShotError(shot.id, undefined);
    patchShot(shot.id, { status: "running" });
    try {
      if (selectedCandidate.workflow !== undefined) {
        /* 本地模型 = 工作流库工作流（`wf::<id>`）：走与画布一致的本地链路。 */
        const localWorkflowId = selectedCandidate.workflow.id;
        /* 镜头存的是尺寸表达（老数据可能是"832x1216"，回读时归一）——
         * 尺寸只表达一次，两种目标形状都由它现算。 */
        const sizeSpec = parseShotSize(
          shot.params["size"] !== undefined && shot.params["size"] !== ""
            ? shot.params["size"]
            : shotSize,
        );
        /* 参考图（流程 §4 的口径）：镜头级多选（首张为主图）优先，
         * 留空回落出场角色的定妆照；没连参考图口的工作流会经 unmatched 提示，
         * 上传失败只提示失败数。 */
        const refs = await prepareShotReferences(shot, characters);
        /* 参考图注解与自主 run 同源：按上传后实际保留的槽位与职责拼接，超限如
         * 16 张槽上限也随 warnings 一并上屏。 */
        const referenceInput = buildShotReferenceInput(shot, characters);
        const scene = findSceneById(scenes, shot.sceneId);
        const style = findStyleBySlug(styles, shot.skillSlug);
        const dialect = resolveWorkflowOptionDialect(selectedCandidate.workflow);
        const prompt = resolveShotModelPrompt({
          characters,
          dialect: dialect.dialect,
          meta,
          scene,
          shot,
          style,
        });
        /* 没有内置模板作为回落：本地通道必须先在工作流库选好一个生图工作流
         *（封装口径只暴露 提示词 / 尺寸 / 参考图，其余走工作流默认值），否则
         * 没有可执行的图。见 generateShot 入口的门禁。 */
        /* 角色 LoRA：按出场顺序收集全部绑定（同名去重），经多槽契约口下发；
         * 工作流槽位不足时 built.warnings 说明截断。 */
        const loras = referenceInput.loras;
        const built = await buildLibraryWorkflowInput(localWorkflowId, {
          prompt,
          negativePrompt: shot.negativePrompt || undefined,
          size: sizeSpec,
          ...(loras.length > 0 ? { loras } : {}),
          // 高级 · 种子：默认随机（留空每次新 seed），填数字则 pin 住（见 resolveSeed）。
          seed: resolveSeed(seedInput),
          ...(refs.files.length > 0
            ? {
                referenceImages: refs.files,
                identityReferenceCount: referenceInput.identityReferenceCount,
              }
            : {}),
        });
        /* 没落到任何端口的口本次不生效（工作流用图内默认值）—— 静默就是
         * 「改了没反应」（规范 10 §10.3.1），走控制器提示条说清楚。 */
        const noticeText = shotNoticeText(refs, [
          describeUnmatchedInputs(built.unmatched),
          ...(built.warnings ?? []),
        ]);
        if (noticeText !== "") {
          onNotice(noticeText);
        }
        const input: GenerateInput = built.input;

        const taskId = await startLocalGenerate(
          withGenerationAttribution(input, { projectId, shotId: shot.id }),
        );
        patchShot(shot.id, { taskId, status: "running" });
        await runLocalTask(shot.id, taskId);
        return taskId;
      }
      const references = remoteReferencesFor(shot, characters, modelSelection.mode, onNotice);
      const { url } = await generateRemoteShot({
        shot,
        characters,
        meta,
        references,
        scene: findSceneById(scenes, shot.sceneId),
        selectedCandidate,
        modelSelection,
        shotSize,
        seedInput,
        style: findStyleBySlug(styles, shot.skillSlug),
      });
      patchShot(shot.id, { status: "done", imageUrl: url });
      return null;
    } catch (error: unknown) {
      patchShot(shot.id, { status: "failed" });
      setShotError(shot.id, errorMessage(error, "生成失败"));
      return null;
    }
  }

  return { generateShot };
}
