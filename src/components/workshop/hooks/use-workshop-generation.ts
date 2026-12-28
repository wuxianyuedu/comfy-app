"use client";

// ── 工坊生成链路（第②层）：单镜生图的执行态与编排 ────────────────────────────
// 从 `use-workshop-pipeline` 拆出（规范 12 §12.8 行数拆分线）：`generating` /
// `shotProgress` / `progressGate` / `buildShotInput` / `generateShot` 只服务于
//「跑一次生成」。本 hook **只搬不改**：判据、文案、节流口径、失败回写路径与拆分前一致。

import React from "react";

import { createThrottleGate } from "~/components/ui/use-throttled-progress";
import { errorMessage } from "~/lib/error-message";
import { isWantedOutput } from "~/lib/workshop/output-filter";
import {
  buildLibraryWorkflowInput,
  fetchWorkshopWorkflows,
  LOCAL_TASK_TIMEOUT_MS,
  prepareShotReferences,
  startLocalGenerate,
  observeTaskUntilSettled,
  withGenerationAttribution,
  type GenerateInput,
} from "~/lib/workshop/generation-client";
import { resolveWorkflowOptionDialect } from "~/lib/workshop/generation-client-workflows";
import { describeUnmatchedInputs } from "~/lib/workshop/workflow-encapsulation";
import { planShotImage } from "~/lib/workshop/shot-media-plan";
import type { Character, ProjectMeta, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import { omitKey } from "~/lib/omit-key";

/** 每个镜头节点的实时生成进度（pct + 当前 ComfyUI 节点类别）。 */
export type ShotProgressMap = Record<string, { label?: string; pct: number }>;

export type WorkshopGenerationDeps = {
  /** 角色卡表：镜头相关角色选了定妆照时，按它取参考图下发（流程 §4）。 */
  characters: Array<Character>;
  /** 项目元信息：视觉圣经 / 负向清单与 MCP、run 共用同一份提示词口径。 */
  meta: Pick<ProjectMeta, "negativeExtra" | "visualBible">;
  /** 需要引起用户注意的失败/阻断文案通道（由主管线决定怎么渲染，不用 alert）。 */
  notify: (message: string | null) => void;
  /**
   * 当前项目 id（空串 = 还没有活跃项目），写进任务行让「这一镜出过图吗」由数据库回答。
   * 这里是**原始字符串**而不是对象：它要被 `generateShot` 的 useCallback 吃进去，
   * 传对象会让回调每次渲染换身份，下游 memo 全废。
   */
  projectId: string;
  /** 场景表：模型提示词编译时补空间信息（与界面同口径）。 */
  scenes: Array<Scene>;
  /** 回写目标镜头的 status / taskId / imageUrl —— 镜头数据仍归主管线持有。 */
  setShots: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  /** 风格卡：画风触发词前置用（与界面同口径）。 */
  styles: Array<StyleRef>;
  /** 本地链路的唯一可执行来源（空串 = 未选工作流）。 */
  workflowId: string;
};

export type WorkshopGenerationApi = {
  generateShot: (shot: Shot) => Promise<void>;
  generating: boolean;
  shotProgress: ShotProgressMap;
  /** 观察一个本地任务直到落定，结果回写对应镜头（生图 / 视频共用）。
   *  主管线的「恢复失联任务」也走它 —— 重挂载后要有人重新订阅那条 SSE。 */
  watchShotTask: (shotId: string, taskId: string, target?: "image" | "video") => Promise<void>;
};

/** 单镜本地生成请求组装：参考图与职责注解、LoRA、尺寸交给封装层，提示合并成一条。
 * 提示词 / 负向词 / 参考图 / 尺寸 / 种子统一取自 `planShotImage`（与 MCP、run 同口径）。 */
async function buildWorkshopShotInput(args: {
  characters: Array<Character>;
  meta: Pick<ProjectMeta, "negativeExtra" | "visualBible">;
  scenes: Array<Scene>;
  shot: Shot;
  styles: Array<StyleRef>;
  workflowId: string;
}): Promise<{ input: GenerateInput; seed: number; unmatchedWarning: string | null }> {
  const { shot, workflowId, characters, meta, scenes, styles } = args;
  /* 工作流条目上的方言声明 / 模型标签：用于模型提示词按方言编译（读不到时按底模族推断）。 */
  let workflowOption: Awaited<ReturnType<typeof fetchWorkshopWorkflows>>[number] | undefined;
  try {
    const options = await fetchWorkshopWorkflows();
    workflowOption = options.find((option) => option.id === workflowId);
  } catch {
    /* catch-ignore: 工作流列表读取失败不阻断生成，按缺省方言推断 */
  }
  const dialect =
    workflowOption === undefined ? undefined : resolveWorkflowOptionDialect(workflowOption);
  const scene = scenes.find((item) => item.id === shot.sceneId);
  const style = styles.find((item) => item.slug === shot.skillSlug);
  const plan = planShotImage(shot, characters, meta, {
    ...(dialect === undefined
      ? {}
      : {
          dialectContext: {
            modes: workflowOption?.modes,
            modelTags: workflowOption?.modelTags,
            taskType: workflowOption?.taskType,
            workflowName: workflowOption?.name,
          },
          promptDialect: dialect.dialect,
        }),
    ...(scene === undefined ? {} : { scene }),
    ...(style === undefined ? {} : { style }),
  });
  /* 参考图（流程 §4）：镜头级多选优先，留空回落出场角色定妆照；上传失败不拖垮生成。 */
  const refs = await prepareShotReferences(shot, characters);
  const { input, unmatched, warnings } = await buildLibraryWorkflowInput(workflowId, {
    prompt: plan.prompt,
    ...(plan.negative === undefined ? {} : { negativePrompt: plan.negative }),
    size: plan.size,
    seed: plan.seed,
    ...(refs.files.length > 0 ? { referenceImages: refs.files } : {}),
    ...(plan.loras.length > 0 ? { loras: plan.loras } : {}),
  });
  const notices = [
    ...(refs.failedCount > 0 ? [`${refs.failedCount} 张参考图上传失败，本次生成未使用它们`] : []),
    ...refs.warnings,
    describeUnmatchedInputs(unmatched),
    ...(warnings ?? []),
  ].filter((part): part is string => part !== null && part !== "");
  return {
    input,
    seed: plan.seed,
    unmatchedWarning: notices.length === 0 ? null : [...new Set(notices)].join("；"),
  };
}

export function useWorkshopGeneration({
  workflowId,
  characters,
  scenes,
  styles,
  meta,
  projectId,
  setShots,
  notify,
}: WorkshopGenerationDeps): WorkshopGenerationApi {
  /** 在途生成链的条数（不是布尔）：批量并发下同刻可能有两条链在跑，
   *  布尔会被先结束的那条提前复位。对外仍表现为 generating = 条数 > 0。 */
  const [generatingDepth, setGeneratingDepth] = React.useState(0);
  const [shotProgress, setShotProgress] = React.useState<ShotProgressMap>({});
  /* 按条目独立节流的闸门（规范 16 §16.2.4.68）：值为「百分比 + 节点名」的
   * 复合体，故只用闸门、不用 hook。 */
  const progressGate = React.useRef(createThrottleGate());

  /**
   * 分镜阶段的单镜生图(StoryboardPlanner 的 onGenerate 契约不变):
   * 走与画布一致的本地 ComfyUI 链路(tRPC generate → SSE 任务流),
   * 结果回写 Shot.imageUrl / status,镜头生图阶段自动继承。
   */
  /** 单镜生成请求的封装：本地通道一律走工作流库工作流（内置模板已移除），按
   *  ISSUE #145 只暴露 提示词/尺寸/参考图。尺寸只表达一次，整块交给封装层现算；
   *  没落到任何端口的口随结果以提示文案返回 ——「给了值却没生效」必须让用户知道
   *（规范 10 §10.3.1），不静默丢。 */
  const buildShotInput = React.useCallback(
    async (shot: Shot) =>
      buildWorkshopShotInput({ shot, workflowId, characters, meta, scenes, styles }),
    [workflowId, characters, scenes, styles, meta],
  );

  /** 观察一个本地任务直到落定，结果回写对应镜头（`target` 决定写生图还是视频字段）。
   *  回写前核对任务归属 —— 恢复期间用户可能已对同一镜头重新发起，旧观察不得覆盖
   *  新结果。安全阀走 `observeTaskUntilSettled` 的无响应看门狗（#4597，与
   *  ShotStudio / VideoStudio 同口径同常量）：进展帧续期、连续 30 分钟静默才触发，
   *  批量循环永不卡死在一条沉默的流上。 */
  const watchShotTask = React.useCallback(
    (shotId: string, taskId: string, target: "image" | "video" = "image"): Promise<void> => {
      /** 回写只认「仍归属本任务」的镜头（生图与视频的归属字段不同）。 */
      const patchIfOwned = (p: Partial<Shot>) => {
        setShots((prev) =>
          prev.map((item) => {
            if (item.id !== shotId) {
              return item;
            }
            const owned = target === "video" ? item.clipTaskId === taskId : item.taskId === taskId;
            return owned ? { ...item, ...p } : item;
          }),
        );
      };
      return new Promise<void>((resolve) => {
        observeTaskUntilSettled({
          taskId,
          timeoutMs: LOCAL_TASK_TIMEOUT_MS,
          onProgress: (pct, node) => {
            /* 高频回调：按条目独立节流（规范 16 §16.2.4.68）。这条的值是
             * 「百分比 + 当前节点名」的复合体，故只用闸门、不用 hook。 */
            if (!progressGate.current.allow(shotId)) {
              return;
            }
            const label = node?.label;
            setShotProgress((prev) => ({
              ...prev,
              [shotId]: {
                pct,
                ...(label !== undefined && label !== "" ? { label } : {}),
              },
            }));
          },
          onOutput: (out) => {
            /* 生图只要图片产物、视频只要视频产物（#4596）：按「命中本媒体」
             * 精确收，不按「排除另一种」——后者会把 text/other 产物覆盖进
             * 已写入的 imageUrl / clipUrl。 */
            if (!isWantedOutput(target, out)) {
              return;
            }
            patchIfOwned(target === "video" ? { clipUrl: out.url } : { imageUrl: out.url });
          },
          onSettled: (result) => {
            setShotProgress((prev) => omitKey(prev, shotId));
            patchIfOwned(
              target === "video"
                ? { clipStatus: result.ok ? "done" : "failed" }
                : { status: result.ok ? "done" : "failed" },
            );
            if (!result.ok && result.message !== undefined && result.message !== "") {
              /* 用户主动取消走的是 CANCELLED 终态：不是故障，文案要分开 ——
               * 否则一次正常取消会被报成红色「生成失败」。 */
              const cancelled = result.message.includes("CANCELLED");
              notify(
                cancelled
                  ? `${target === "video" ? "视频" : "镜头"}任务已取消，可重新生成`
                  : `${target === "video" ? "视频" : "镜头"}生成失败：${result.message}`,
              );
            }
            resolve();
          },
          onIdleTimeout: (snapshot) => {
            /* 安全阀（#4597）：连续 30 分钟无任何帧才走到这里；先对账任务真值
             * ——其实已成功就采纳产物，不冤枉成失败（批量循环得以继续下一镜）。 */
            const wantKind = target === "video" ? "video" : "image";
            const out =
              snapshot?.status === "SUCCEEDED"
                ? (snapshot.outputs.find((o) => o.kind === wantKind) ?? undefined)
                : undefined;
            setShotProgress((prev) => omitKey(prev, shotId));
            if (out) {
              patchIfOwned(
                target === "video"
                  ? { clipStatus: "done", clipUrl: out.url }
                  : { status: "done", imageUrl: out.url },
              );
            } else {
              patchIfOwned(target === "video" ? { clipStatus: "failed" } : { status: "failed" });
              notify("任务超时（30 分钟无进展），已按失败收尾");
            }
            resolve();
          },
        });
      });
    },
    [notify, setShots],
  );

  const generateShot = React.useCallback(
    async (shot: Shot) => {
      // 本地通道没有内置模板可回落：必须先选好一个工作流库生图工作流。
      if (!workflowId) {
        notify("请先在右侧「生成资源」选择一个生图工作流（工作流库）");
        return;
      }
      setGeneratingDepth((depth) => depth + 1);
      setShots((prev) =>
        prev.map((item) => (item.id === shot.id ? { ...item, status: "running" } : item)),
      );
      try {
        const { input, seed, unmatchedWarning } = await buildShotInput(shot);
        /* 种子随镜头落盘：界面 / MCP / run 下一次生成拿同一颗种子可复现同一张图。 */
        setShots((prev) =>
          prev.map((item) =>
            item.id === shot.id ? { ...item, params: { ...item.params, seed } } : item,
          ),
        );
        /* 未生效的口在发起前提示：生成要跑几十秒到几十分钟，事后说就晚了。 */
        if (unmatchedWarning !== null && unmatchedWarning !== "") {
          notify(unmatchedWarning);
        }
        /* 归属在这里补，不进 `buildLibraryWorkflowInput`：那个封装同时服务封装页签的
         * 流程测试，那边既没有项目也没有镜头，塞进去会让它长出一个多数调用方都得传
         * null 的参数。 */
        const taskId = await startLocalGenerate(
          withGenerationAttribution(input, { projectId, shotId: shot.id }),
        );
        setShots((prev) => prev.map((item) => (item.id === shot.id ? { ...item, taskId } : item)));
        await watchShotTask(shot.id, taskId);
      } catch (error: unknown) {
        setShots((prev) =>
          prev.map((item) => (item.id === shot.id ? { ...item, status: "failed" } : item)),
        );
        const message = errorMessage(error, "生成失败");
        // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
        console.error(message);
        notify(message);
      } finally {
        setGeneratingDepth((depth) => Math.max(0, depth - 1));
      }
    },
    /* 依赖比拆分前多两个：`notify` / `setShots` 在原来那层是 useState 直接给出的
     * 稳定引用，不必写；搬进本 hook 后它们变成**入参**，不写进依赖就是 lint 掩盖。
     * 调用侧传的是 useState 的 setter（同一组件生命周期内引用不变），所以回调身份
     * 与拆分前一致，不会多触发下游重渲染。 */
    [workflowId, projectId, buildShotInput, notify, setShots, watchShotTask],
  );
  return {
    generating: generatingDepth > 0,
    shotProgress,
    generateShot,
    watchShotTask,
  };
}
