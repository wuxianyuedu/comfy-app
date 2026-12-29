/* ── 成功收口的**归档件**（`executor-finalize` 的拆分件）──
 *
 * `manifest.json` + `workflow.json` 的落盘：北京时间戳、产物分类、工坊元数据。
 * 全是尽力而为：落盘失败只 warn，不阻塞收口。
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
import path from "node:path";
import { atomicWriteFile } from "../../../scripts/launcher-core/storage-root.mjs";
import type { RuntimeParams } from "./executor-outputs";
import { friendlyError } from "./executor-errors";
import { taxonomyFrom, type ArtifactTaxonomy } from "~/lib/media/artifact-taxonomy";
import { getWorkflowType, parseModesJson } from "~/lib/workflow/workflow-types";
import { resolveEffectiveWorkflowIO } from "~/lib/workflow/workflow-io-effective";
import { isStringArray, resolveRuntimeLogger } from "./executor-finalize-deps";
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
export function resolveTaxonomy(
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

export async function loadWorkshopMeta(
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
    /* 两处 `??` 是对**库里那一行**的防御：模板行的 `defaultMode` / `taskType`
     * 在类型上可缺（历史行由不同版本写入）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
    const modeCode = tpl.defaultMode ?? tpl.taskType ?? null;
    return {
      defaultMode: tpl.defaultMode ?? null,
      modeCode,
      modelName: tagRows[0]?.name ?? null,
      /* `getWorkflowType` 对未登记的模式码返回 undefined —— 未知码就到 null。 */
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 未知模式码可能查不到类型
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
type SuccessManifestArgs = {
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
};

function manifestReferenceImages(raw: unknown): Array<string> {
  return isStringArray(raw) ? raw : [];
}

function manifestParams(args: SuccessManifestArgs) {
  const { actualSeed, reqSeed, sizeStr, taskParams, taskRow } = args;
  const seed = actualSeed === undefined ? (reqSeed ?? null) : String(actualSeed);
  const workflowInputs = Array.isArray(taskParams["workflowInputs"])
    ? taskParams["workflowInputs"]
    : [];
  return {
    prompt: taskRow?.prompt ?? null,
    negativePrompt: taskRow?.negativePrompt ?? null,
    seed,
    size: sizeStr || null,
    referenceImages: manifestReferenceImages(taskRow?.referenceImages),
    workflowInputs,
  };
}

function buildSuccessManifest(
  args: SuccessManifestArgs,
  templateId: string | null,
  workshopMeta: Awaited<ReturnType<typeof loadWorkshopMeta>>,
) {
  const { projectId, runtime, saved, taskId, taskRow } = args;
  return {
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
    params: manifestParams(args),
    workflow: {
      id: templateId,
      name: taskRow?.workflowName ?? null,
      modes: workshopMeta?.modes ?? [],
      defaultMode: workshopMeta?.defaultMode ?? null,
      runtime,
    },
  };
}

async function writeArchiveJson(
  taskRuntimeLog: Awaited<ReturnType<typeof resolveRuntimeLogger>>,
  dir: string,
  filename: string,
  text: string,
): Promise<void> {
  await atomicWriteFile(path.join(dir, filename), text, "utf8").catch((writeError: unknown) => {
    /* 落盘失败要看得见：DB 说有产物、盘上没有的那类「磁盘状态对不上」故障，
     * 没有这条 warn 就只能靠人肉对账发现。 */
    taskRuntimeLog?.warn(
      `[finalize] ${filename} 落盘失败（dir=${dir}）：${friendlyError(writeError)}`,
    );
  });
}

export async function writeSuccessManifest(args: SuccessManifestArgs): Promise<void> {
  const taskRuntimeLog = await resolveRuntimeLogger();
  const templateId =
    typeof args.taskParams["workflow"] === "string" ? args.taskParams["workflow"] : null;
  const workshopMeta = await loadWorkshopMeta(args.taskRow?.userId ?? null, templateId);
  const manifest = buildSuccessManifest(args, templateId, workshopMeta);
  await writeArchiveJson(
    taskRuntimeLog,
    args.dir,
    "manifest.json",
    JSON.stringify(manifest, null, 2),
  );

  if (args.executedWorkflow !== null && args.executedWorkflow !== undefined) {
    await writeArchiveJson(
      taskRuntimeLog,
      args.dir,
      "workflow.json",
      JSON.stringify(args.executedWorkflow, null, 2),
    );
  }
}
