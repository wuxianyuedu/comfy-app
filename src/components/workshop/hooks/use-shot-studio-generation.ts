"use client";

import { errorMessage } from "~/lib/error-message";
import {
  buildLibraryWorkflowInput,
  LOCAL_TASK_TIMEOUT_MS,
  prepareShotReferences,
  startLocalGenerate,
  withGenerationAttribution,
  observeTaskUntilSettled,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import type { Shot } from "~/lib/workshop/types";
import type { TestCandidate } from "../model-test-config-candidates";
import type { Props } from "../ShotStudioParts";
import { generateRemoteShot, resolveSeed } from "../ShotStudioParts";
import { parseShotSize, type ShotSizeState } from "../shot-size-config";

export function useShotStudioGeneration({
  characters,
  flushProgress,
  modelSelection,
  onNotice,
  patchShot,
  projectId,
  reportProgress,
  seedInput,
  selectedCandidate,
  setShotError,
  shotSize,
}: {
  characters: Props["characters"];
  flushProgress: (key: string, value: number) => void;
  modelSelection: Props["modelSelection"];
  onNotice: Props["onNotice"];
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: Props["projectId"];
  reportProgress: (key: string, value: number) => void;
  seedInput: string;
  selectedCandidate: TestCandidate | null;
  setShotError: (id: string, message: string | undefined) => void;
  shotSize: ShotSizeState;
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
          shot.params.size !== undefined && shot.params.size !== "" ? shot.params.size : shotSize,
        );
        /* 参考图（流程 §4 的口径）：镜头级多选（首张为主图）优先，
         * 留空回落出场角色的定妆照；没连参考图口的工作流会经 unmatched 提示，
         * 上传失败只提示失败数。 */
        const refs = await prepareShotReferences(shot, characters);
        if (refs.failedCount > 0) {
          onNotice(`${refs.failedCount} 张参考图上传失败，本次生成未使用它们`);
        }
        /* 没有内置模板作为回落：本地通道必须先在工作流库选好一个生图工作流
         *（封装口径只暴露 提示词 / 尺寸 / 参考图，其余走工作流默认值），否则
         * 没有可执行的图。见 generateShot 入口的门禁。 */
        /* 角色 LoRA（FR-QA-02③ ）：出场角色里第一个绑定的生效
         * （多角色链式加载另立）；工作流没连 lora 口 → unmatched 提示。 */
        const characterIds = new Set(shot.characterIds);
        const loraChar = characters
          .filter((c) => characterIds.has(c.id))
          .find((c) => c.loraName !== undefined && c.loraName !== "");
        const loraName = loraChar?.loraName;
        const loraStrength = loraChar?.loraStrength;
        const built = await buildLibraryWorkflowInput(localWorkflowId, {
          prompt: shot.prompt,
          negativePrompt: shot.negativePrompt || undefined,
          size: sizeSpec,
          ...(loraName !== undefined && loraName !== ""
            ? {
                loraName,
                ...(loraStrength === undefined ? {} : { loraStrength }),
              }
            : {}),
          // 高级 · 种子：默认随机（留空每次新 seed），填数字则 pin 住（见 resolveSeed）。
          seed: resolveSeed(seedInput),
          ...(refs.files.length > 0 ? { referenceImages: refs.files } : {}),
        });
        /* 没落到任何端口的口本次不生效（工作流用图内默认值）—— 静默就是
         * 「改了没反应」（规范 10 §10.3.1），走控制器提示条说清楚。 */
        const unmatchedWarning = describeUnmatchedInputs(built.unmatched);
        if (unmatchedWarning !== null && unmatchedWarning !== "") {
          onNotice(unmatchedWarning);
        }
        const input: GenerateInput = built.input;

        const taskId = await startLocalGenerate(
          withGenerationAttribution(input, { projectId, shotId: shot.id }),
        );
        patchShot(shot.id, { taskId, status: "running" });
        await runLocalTask(shot.id, taskId);
        return taskId;
      }
      const url = await generateRemoteShot({
        shot,
        characters,
        selectedCandidate,
        modelSelection,
        shotSize,
        seedInput,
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
