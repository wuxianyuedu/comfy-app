/**
 * 自主成片 run 的统一 MCP 起 / 管入口：
 *   - `workshop_start_run`：薄封装应用内 run.start，默认立即返回 runId / handle（不阻塞）；
 *     可带 `wait` / `waitSeconds` 做有界等待（approvalMode=auto + wait 即一键跑到终态）。
 *   - `workshop_control_run`：统一控制动词 action=pause|resume|approve|cancel|regenerate_shot，
 *     pause/resume/approve/cancel 与 tRPC `run.*` 共用 `runControlDecision`；
 *     regenerate_shot 经应用媒体执行器转调同一重出执行器。
 * 与既有细粒度 `workshop_run_to_next_stop` / `workshop_run_pause` 等工具并存，读写同一份 production.run。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { RunControlVerb, RunStartInput } from "~/lib/production/run-control";
import type { ProductionRun } from "~/lib/production/run-types";
import type { StartRunResult, WorkshopMediaExecutor } from "./media-executor";
import { runStartInputOf, runStartInputShape } from "./workshop-run-input";
import { waitForRunStop, waitSecondsBudget, type RunStatusSnapshot } from "./workshop-run-wait";
import { DESTRUCTIVE_ANNOTATIONS } from "./mcp-tool-annotations";

export type WorkshopRunToolOrchestrator = {
  controlRun(
    sessionId: string,
    verb: RunControlVerb,
    opts?: { appendBudget?: number },
  ): Promise<unknown>;
  getRunStatus(sessionId: string): Promise<RunStatusSnapshot>;
  startRun(sessionId: string, input?: RunStartInput): Promise<StartRunResult>;
};

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

const WAIT_ARGS = {
  wait: z
    .boolean()
    .optional()
    .describe("是否等待到下一停点或预算耗尽；缺省 false（立即返回 runId/handle）"),
  waitSeconds: z
    .number()
    .int()
    .min(1)
    .max(60)
    .optional()
    .describe("本次最多等待秒数（给了即视为等待；默认 50，上限 60）"),
};

const CONTROL_ACTIONS = ["pause", "resume", "approve", "cancel", "regenerate_shot"] as const;

function runIdOf(run: ProductionRun | undefined): string {
  return typeof run?.runId === "string" ? run.runId : "";
}

function pendingNote(engineKick: StartRunResult["engineKick"] | undefined): string {
  if (engineKick === "unavailable") {
    return "当前宿主无法拉起执行引擎（stdio 直连时请连接应用内 MCP，或改用 CLI / 界面推进）；可用 workshop_get_run_status 查看状态，workshop_control_run(action=cancel) 取消";
  }
  return "尚未到下一个停点，可用 workshop_get_run_status(wait=true, waitSeconds≤60) 续等，或 workshop_control_run 暂停 / 取消";
}

/** 注册统一启动 / 控制工具。 */
export function registerWorkshopRunTool(
  server: McpServer,
  orchestrator: WorkshopRunToolOrchestrator,
  media: WorkshopMediaExecutor | undefined,
): void {
  server.registerTool(
    "workshop_start_run",
    {
      title: "启动自主成片",
      description:
        "立即启动绑定项目的自主执行 run（与界面 / CLI / run.start 同一份 run），不阻塞地返回 runId（同时作为 handle）与当前 run/action；可用于驱动「剧本→成片」或从已有进度续跑。approvalMode=auto 自动推进，stage/shot 在审批停点停下。可选 wait=true 或 waitSeconds（1–60，默认 50）做有界等待到下一停点；超时回 pending=true，可再用 workshop_get_run_status(wait=true) 续等；取消用 workshop_control_run(action=cancel)。destructive：启动执行会消耗预算并自动生成 / 覆盖项目内产物（旧产物可能不再被采用，不可恢复），不删除绑定项目。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("工坊会话 id（绑定项目）"),
        ...runStartInputShape,
        ...WAIT_ARGS,
      },
    },
    async (args) => {
      const runInput = runStartInputOf(args);
      const started = media
        ? await media.startRun({ ...runInput, sessionId: args.sessionId })
        : await orchestrator.startRun(args.sessionId, runInput);
      const runId = runIdOf(started.run);
      const waitSeconds = waitSecondsBudget(args.wait, args.waitSeconds);
      if (waitSeconds === 0) {
        return json({
          action: started.action,
          engineKick: started.engineKick,
          handle: runId,
          outcome: started.run.status,
          pending: false,
          projectId: started.projectId,
          run: started.run,
          runId,
          sessionId: args.sessionId,
          wrote: started.wrote,
        });
      }
      const waited = await waitForRunStop(orchestrator, args.sessionId, {
        engineKick: started.engineKick,
        waitSeconds,
      });
      const statusRunId = runIdOf(waited.status.run) || runId;
      return json({
        ...waited.status,
        engineKick: started.engineKick,
        handle: statusRunId,
        outcome: waited.status.run.status,
        pending: waited.pending,
        runId: statusRunId,
        sessionId: args.sessionId,
        waitSeconds,
        ...(waited.pending ? { note: pendingNote(started.engineKick) } : {}),
      });
    },
  );

  server.registerTool(
    "workshop_control_run",
    {
      title: "控制自主成片",
      description:
        "统一控制绑定项目的自主执行 run：action=pause|resume|approve|cancel 与 tRPC run.pause/resume/approve/cancel 同一份 production.run 裁决（界面刷新即见，应用内宿主会拉起执行引擎；approve 可带 appendBudget 追加预算）；action=regenerate_shot 需 shotId 与 mode=gacha|reprompt（可带 newPrompt），经应用媒体执行器重出单镜（两种模式都会换新种子）并让 rev 自增。返回当前 run/action 或重出结果。destructive：cancel 会中止当前 run，未完成进度不再推进（不可恢复）；resume/approve 会继续自动生成、消耗预算并可能产生 / 覆盖产物；regenerate_shot 会退回并重出该镜、已有评审失效且旧产物不再被采用；均不删除绑定项目。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("工坊会话 id（绑定项目）"),
        action: z
          .enum(CONTROL_ACTIONS)
          .describe("控制动词：pause / resume / approve / cancel / regenerate_shot"),
        appendBudget: z
          .number()
          .positive()
          .optional()
          .describe("action=approve 时追加的预算额度（单位同 run.spend.unit）"),
        shotId: z.string().min(1).optional().describe("action=regenerate_shot 时必填：镜头 id"),
        mode: z
          .enum(["gacha", "reprompt"])
          .optional()
          .describe(
            "action=regenerate_shot 时必填：gacha 同提示词换种子 / reprompt 改写提示词并换新种子",
          ),
        newPrompt: z
          .string()
          .max(2000)
          .optional()
          .describe("action=regenerate_shot 且 mode=reprompt 时可选的新提示词"),
      },
    },
    async (args) => {
      if (args.action === "regenerate_shot") {
        if (!media) {
          throw new Error(
            "action=regenerate_shot 需要应用媒体执行器（请通过带执行器的 MCP 入口调用）",
          );
        }
        if (args.shotId === undefined || args.mode === undefined) {
          throw new Error("action=regenerate_shot 需要 shotId 与 mode（gacha|reprompt）");
        }
        return json(
          await media.regenerateShot({
            sessionId: args.sessionId,
            shotId: args.shotId,
            mode: args.mode,
            ...(args.newPrompt === undefined ? {} : { newPrompt: args.newPrompt }),
          }),
        );
      }
      return json(
        await orchestrator.controlRun(
          args.sessionId,
          args.action,
          args.appendBudget === undefined ? undefined : { appendBudget: args.appendBudget },
        ),
      );
    },
  );
}
