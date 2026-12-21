// 服务端 run 执行引擎（Phase 6 · P6-2）：消费 P6-1 的 run + 规划器，把「AI 自主把整条流水线跑到成片」
// 落成一次**可重入的推进循环**。每步重读 `production` + run 再决定动作、执行、写回，按 `approvalMode`
// 决定是否停下；于是用户「暂停/取消」下一 tick 见 status≠running 即让位（引擎在服务端，不随视图切换
// 而死），改镜（rev 变新）则重新纳入待办、不覆盖手改。由 `run.start / resume / approve` fire-and-forget
// 拉起。LLM/ComfyUI 真实产出需端到端验证；循环控制（计划→执行→审批/暂停/字段所有权）由 mock 单测覆盖。
import "server-only";

import { productionRepository } from "~/lib/core/repository-production";
import { filmWaitTicksFor } from "~/lib/film/film-wait";
import {
  normalizeProductionRun,
  planNextRunAction,
  toRunView,
  appendRunStep,
  type ProductionRun,
  type RunAction,
} from "~/lib/production/run-types";
import { execVideos } from "~/server/agent/run-videos";
import type { ProductionStage } from "~/lib/production/progress";
import { errorMessage } from "~/lib/error-message";
import { execImages } from "~/server/agent/run-images";
import { execCharacterRefs, execCharacterThreeViews } from "~/server/agent/run-character-refs";
import { execCharacterRedo } from "~/server/agent/run-character-redo";
import { sleep } from "~/lib/with-timeout";
import { isShotArray, type ExecResult } from "./run-engine-execs-shared";
import {
  execCharacters,
  execReviseScript,
  execReviewScript,
  execScript,
  execStoryboard,
} from "./run-engine-execs-script";
import { execFilm, execReviewShots } from "./run-engine-execs-shot";

const MAX_TICKS = 240;
const TICK_MS = 4000;
/* render_film 等待拍挂 film 终态收口、**不消耗**执行步数预算（#4223）。
 * 上界与成片监看侧共用 filmWaitTicksFor(shotCount)（#5142）：此前写死 300 拍
 *（20 分钟），多镜头片子还在正常生成时 run 先判超时。测试可经 opts 注入小预算。 */
const nowIso = () => new Date().toISOString();

/**
 * per-project 在飞互斥（ISSUE #3829/#3840）：同一 (user, project) 只允许一个推进循环并发运行，
 * 后续 kick 复用同一条 promise 让位，避免重复执行动作与状态竞态。
 *
 * 挂 `globalThis`（ISSUE #3880）：dev 的 HMR 会重新求值本模块，模块级 Map 会换新、
 * 旧循环的 promise 从新表里消失 → 同一项目被再起一条推进循环（重复执行动作）。
 * film 侧监看表（orchestrator 的 `filmWatchInFlight_v1`）是同款问题同款修法；
 * 键名带版本号是既定坑位写法（`??=` 只认键名，不给旧单例补字段）。
 */
declare global {
  var runEngineActiveLoops_v1: Map<string, Promise<void>> | undefined;
}

function activeLoops(): Map<string, Promise<void>> {
  return (globalThis.runEngineActiveLoops_v1 ??= new Map<string, Promise<void>>());
}

/** 仅测试用：清空推进循环互斥状态，避免跨用例/异常泄漏导致后续调用被误判为“已在运行”。 */
export function resetRunLoopGuardsForTest(): void {
  activeLoops().clear();
}

/** 动作 kind → 日志里的动作名。 */
function actionLabel(action: RunAction): string {
  switch (action.kind) {
    case "generate_script": {
      return "生成剧本";
    }
    case "review_script": {
      return "剧本评审";
    }
    case "revise_script": {
      return "按评审意见改写剧本";
    }
    case "extract_characters": {
      return "提取角色";
    }
    case "redo_character": {
      return action.mode === "reextract" ? "重提取角色卡" : "定向改写角色卡";
    }
    case "render_character_refs": {
      return "生成角色定妆照";
    }
    case "render_character_three_views": {
      return "生成角色三视图";
    }
    case "plan_storyboard": {
      return "规划分镜";
    }
    case "render_images": {
      return `逐镜生图（${action.shotIds.length} 个）`;
    }
    case "review_shots": {
      return `逐镜评审（${action.shotIds.length} 个）`;
    }
    case "render_videos": {
      return `逐镜生成视频（${action.shotIds.length} 个）`;
    }
    case "render_film": {
      return "合成成片";
    }
    default: {
      return action.kind;
    }
  }
}

/** 动作 → 完成后要 gate / 推进到的阶段。 */
export function gateStageFor(action: RunAction): ProductionStage | null {
  switch (action.kind) {
    case "generate_script":
    case "review_script":
    case "revise_script": {
      return "script";
    }
    case "extract_characters":
    case "redo_character":
    case "render_character_refs":
    case "render_character_three_views": {
      return "character";
    }
    case "plan_storyboard": {
      return "storyboard";
    }
    case "render_images":
    case "review_shots": {
      return "shots";
    }
    case "render_videos": {
      /* 生视频后独立停点（ISSUE #5504）：先过质检 / 片段审批，再进成片合成。
       * 与 render_film 的 "render" 分开，三个停点才各自可控。 */
      return "video";
    }
    case "render_film": {
      return "render";
    }
    default: {
      return null;
    }
  }
}

async function saveRun(userId: string, projectId: string, run: ProductionRun) {
  /* 原子回写（ISSUE #3960 / #3850）：事务内重读当前 run 并按控制态优先级合并，
   * 关闭「读 → 分支 → 整列写」跨语句窗口。cancelled 终态不被覆盖；paused 优先于
   * 引擎推进/失败收口（吸收进度与日志但保持 paused），避免执行窗口内状态回退。 */
  await productionRepository.saveEngineRun(userId, projectId, run, nowIso());
}

/**
 * 推进 run 到下一个停点（等点头 / 完成 / 失败 / 被暂停）。fire-and-forget 调用即可；
 * 内部对每步失败落 failed，不抛给调用方。同一 (user, project) 已有循环在跑时复用同一 promise。
 * `filmWaitMaxTicks` 只给测试注入小预算用（#4223 的用例要能当场跑完等待上界）。
 */
export async function advanceRunLoop(
  userId: string,
  projectId: string,
  opts: { filmWaitMaxTicks?: number } = {},
): Promise<void> {
  const key = `${userId}:${projectId}`;
  const existing = activeLoops().get(key);
  if (existing) {
    return existing;
  }
  const loop = advanceRunLoopOnce(userId, projectId, opts).finally(() => {
    if (activeLoops().get(key) === loop) {
      activeLoops().delete(key);
    }
  });
  activeLoops().set(key, loop);
  return loop;
}

async function advanceRunLoopOnce(
  userId: string,
  projectId: string,
  opts: { filmWaitMaxTicks?: number } = {},
): Promise<void> {
  let filmWaitMaxTicks = opts.filmWaitMaxTicks ?? 0;
  /* render_film 的等待拍独立计数：等待不是执行，不该花执行步数（#4223）。 */
  let filmWaitTicks = 0;
  try {
    for (let tick = 0; tick < MAX_TICKS; tick++) {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const row = await productionRepository.getForUser(userId, projectId);
      if (!row) {
        return;
      }
      if (opts.filmWaitMaxTicks === undefined) {
        filmWaitMaxTicks = filmWaitTicksFor(isShotArray(row.shots) ? row.shots.length : 0);
      }
      let run = normalizeProductionRun(row.run);
      // 用户暂停 / 取消 / 待确认 / 已收尾 → 引擎让位（编辑改的内容靠 rev 在下次 resume 生效）。
      if (run.status !== "running") {
        return;
      }

      const view = toRunView(row);
      const action = planNextRunAction(view, run);
      if (action.kind === "idle" || action.kind === "await_approval") {
        return;
      }
      if (action.kind === "done") {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await saveRun(userId, projectId, {
          ...appendRunStep(run, {
            ts: nowIso(),
            kind: "done",
            ok: true,
            detail: "全流程完成，已出片",
          }),
          status: "done",
          awaitingStage: null,
          currentStep: null,
        });
        return;
      }

      const actionLabelText = actionLabel(action);
      const totalShots =
        action.kind === "render_images" ||
        action.kind === "render_videos" ||
        action.kind === "review_shots"
          ? action.shotIds.length
          : 0;
      // 先把「正在执行」写进 run，让界面轮询能立刻看到（长步骤期间不再只有事后日志）。
      run = {
        ...run,
        currentStep: {
          kind: action.kind,
          label: actionLabelText,
          startedAt: nowIso(),
          ...(totalShots > 0 ? { progress: { done: 0, total: totalShots, unit: "镜" } } : {}),
        },
      };
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await saveRun(userId, projectId, run);

      let res: ExecResult = { ok: true };
      /* `default` 分支里 `action` 已收窄成 `never`（读不到属性），先把 kind 的文字值留住。 */
      const actionKindText = String(action.kind);
      switch (action.kind) {
        case "generate_script": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execScript(userId, projectId, run, row);
          break;
        }
        case "review_script": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execReviewScript(userId, projectId, run, row);
          break;
        }
        case "revise_script": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execReviseScript(userId, projectId, run);
          break;
        }
        case "extract_characters": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execCharacters(userId, projectId, row);
          break;
        }
        case "redo_character": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execCharacterRedo(userId, projectId, run, row, action);
          break;
        }
        case "render_character_refs": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execCharacterRefs(userId, projectId, run, row);
          break;
        }
        case "render_character_three_views": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execCharacterThreeViews(userId, projectId, run, row);
          break;
        }
        case "plan_storyboard": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execStoryboard(userId, projectId, run, row);
          break;
        }
        case "render_images": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execImages(userId, projectId, run, row, {
            view,
            shotIds: action.shotIds,
            onProgress: async (done, total) => {
              await saveRun(userId, projectId, {
                ...run,
                currentStep: {
                  kind: action.kind,
                  label: actionLabelText,
                  startedAt: run.currentStep?.startedAt ?? nowIso(),
                  progress: { done, total, unit: "镜" },
                  detail: `第 ${done}/${total} 镜`,
                },
              });
            },
          });
          break;
        }
        case "review_shots": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execReviewShots(userId, projectId, run, view, action.shotIds);
          break;
        }
        case "render_videos": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execVideos(userId, projectId, run, view, action.shotIds);
          break;
        }
        case "render_film": {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          res = await execFilm(userId, projectId, run);
          break;
        }
        default: {
          /* `AgentAction["kind"]` 是闭集合，这里类型上是 `never`。默认分支必须抛：
           * 漏接一个新动作时，静默走 `{ ok: true }` 会把没跑的动作记成成功。 */
          throw new Error(`未知的执行动作：${actionKindText}`);
        }
      }

      if (res.run) {
        run = res.run;
      }
      // 动作结束：清掉活性状态；纯等待步（render_film 轮询）保留一条等待态活性状态。
      if (res.skipLog === true && action.kind === "render_film") {
        run = {
          ...run,
          currentStep: {
            kind: action.kind,
            label: actionLabelText,
            startedAt: run.currentStep?.startedAt ?? nowIso(),
            detail: res.summary ?? "成片生成中，等待合成完成",
          },
        };
      } else {
        run = { ...run, currentStep: null };
      }
      // 每执行一个动作追加一条执行日志（含成功/失败与产出摘要），随后续 saveRun 落库。
      // 纯等待步（skipLog）不追加，避免出片轮询把日志刷爆。
      if (res.skipLog !== true) {
        run = appendRunStep(run, {
          ts: nowIso(),
          kind: action.kind,
          ok: res.ok,
          detail: res.ok ? (res.summary ?? actionLabel(action)) : (res.error ?? "失败"),
        });
      }
      if (!res.ok) {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await saveRun(userId, projectId, {
          ...run,
          status: "failed",
          error: res.error ?? "执行失败",
        });
        return;
      }

      // 出片这一步不 gate：起片后睡一拍再看 rendered（合成完由 syncFilmToProject 回写）。
      // 等待拍挂 film 终态收口、退还执行预算（#4223，上界见 FILM_WAIT_MAX_TICKS 的注释）。
      if (action.kind === "render_film") {
        filmWaitTicks += 1;
        if (filmWaitTicks > filmWaitMaxTicks) {
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          await saveRun(userId, projectId, {
            ...run,
            status: "failed",
            error: `成片等待超时（超过 ${Math.round((filmWaitMaxTicks * TICK_MS) / 60_000)} 分钟仍未收口）：请到成片页签看实际状态后重试`,
          });
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await saveRun(userId, projectId, run);
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await sleep(TICK_MS);
        tick -= 1; // 本拍只是等待，退还给执行步数预算
        continue;
      }

      const stage = gateStageFor(action) ?? run.stage;
      if (run.approvalMode !== "auto") {
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
        await saveRun(userId, projectId, {
          ...run,
          stage,
          status: "awaiting_approval",
          awaitingStage: stage,
        });
        return;
      }
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await saveRun(userId, projectId, { ...run, stage });
    }
    // 步数耗尽仍 running → 落 failed，避免僵尸 run。
    const last = await productionRepository.getForUser(userId, projectId);
    const lastRun = normalizeProductionRun(last?.run);
    if (lastRun.status === "running") {
      await saveRun(userId, projectId, {
        ...lastRun,
        status: "failed",
        error: "执行引擎步数超限",
      });
    }
  } catch (error: unknown) {
    try {
      const row = await productionRepository.getForUser(userId, projectId);
      const run = normalizeProductionRun(row?.run);
      if (run.status === "running") {
        await saveRun(userId, projectId, {
          ...run,
          status: "failed",
          error: errorMessage(error, "执行引擎异常"),
        });
      }
    } catch {
      /* catch-ignore: 落 failed 也失败：放弃，靠下一次 status 轮询暴露僵尸 run */
    }
  }
}
