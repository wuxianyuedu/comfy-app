// 提交前的**工作流准备**（#6444 从 `executor-cli.ts` 拆出）：参考图链路目录的解析，
// 以及把 RAW / API 两种载荷整理成 comfy-cli 能吃的临时工作流文件。

import { sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import { fireAndForget } from "~/lib/async/async-action";
import { promises as fs } from "node:fs";
import path from "node:path";
import { primaryModelName } from "./executed-model";
import {
  augmentReferenceImageLoadersApi,
  augmentReferenceImageLoadersRaw,
} from "./reference-loader-augment";
import {
  applyReferenceLoaderChainsApi,
  applyReferenceLoaderChainsRaw,
} from "./reference-loader-chain";
import { buildReferenceChainCatalog } from "./reference-loader-catalog";
import { cliWarn, TEMP_WORKFLOW_DIR } from "./executor-cli-deps";
import { fetchObjectInfo } from "./raw";
import { state, log } from "./runner-state";
import type { Job } from "./runner-state";
import { fail } from "./executor-finalize";
import { prepareGraphForExecution } from "./execution-graph";
import { stripUiOnlyNodes } from "./raw-ui-only-nodes";
import { applyApiOverrides, applyRawOverrides, type JsonRecord } from "./raw-overrides";

async function resolveChainCatalog(
  taskId: string,
  loaderPlan: Job["loaderPlan"],
): Promise<ReturnType<typeof buildReferenceChainCatalog>> {
  if (!loaderPlan || Object.keys(loaderPlan).length === 0) {
    return null;
  }
  const catalog = buildReferenceChainCatalog(await fetchObjectInfo());
  if (catalog === null) {
    log(taskId, "warn", "参考图装载计划未生效：ComfyUI 节点目录不可用，相关入口回落裸 LoadImage");
  }
  return catalog;
}

/** 工作流就绪段（从 `executeViaComfyCli` 按职责拆出，规范 §12.13）：
 *  RAW / API 两条分支的图收拾 + 临时工作流文件落盘 + 主模型名入日志。
 *  返回 null 表示空图（没有可执行节点）——失败已在本函数内收口，调用方直接返回。 */
export async function prepareCliWorkflow(
  job: Job,
  taskId: string,
  isRaw: boolean,
): Promise<{ patched: JsonRecord; tmpFile: string } | null> {
  const { rawJson, prompt, overrides } = job;
  let patched: JsonRecord;
  /* 装载链目录（#4376）：计划命中的端点按预设实例化子图时要用节点类定义。 */
  const chainCatalog = await resolveChainCatalog(taskId, job.loaderPlan);
  if (isRaw) {
    /* 装载链（#4376）：计划命中的端点按预设实例化 LoadImage → 处理链子图，
     * 再把剩余覆盖项交给裸增强。 */
    const chained = applyReferenceLoaderChainsRaw(rawJson, overrides, job.loaderPlan, chainCatalog);
    if (chained.added > 0) {
      log(taskId, "info", `参考图装载链：${chained.added} 个入口按预设生成装载子图`);
    }
    /* 图增强（#4355）：参考图落点是张量图片入口（无 widget）时，先自动补
     * LoadImage 装载节点再应用覆盖 —— 否则多参考图工作流第 2~N 张图没有可写之处
     * （只能在每个工作流的画布里手工加节点）。 */
    const augmented = augmentReferenceImageLoadersRaw(chained.graph, chained.overrides);
    if (augmented.added > 0) {
      log(taskId, "info", `图增强：为 ${augmented.added} 个张量图片入口自动补 LoadImage 装载节点`);
    }
    patched = applyRawOverrides(augmented.graph, augmented.overrides);
    const stripped = stripUiOnlyNodes(patched);
    patched = stripped.raw;
    if (stripped.removed > 0) {
      log(
        taskId,
        "info",
        `已剔除 ${stripped.removed} 个纯 UI 控制节点（无后端实现），避免 comfy-cli 校验失败`,
      );
    }
  } else {
    /* API 图：comfy-cli 对 API 格式是原样提交，**既不会应用画布覆盖，也不会做
     * 前端语义**（剔除 bypass / 静音节点、穿透断掉的连线）——两者都在这里做。
     *
     * 顺序不能反：先注入覆盖、再收拾图。被旁路/静音的节点会被收拾掉，写给它们的
     * 覆盖项本就该随之丢弃（它们不会执行）。 */
    /* 装载链（#4376）：同 RAW 侧，先按计划实例化装载子图，剩余端点再走裸增强。 */
    const chained = applyReferenceLoaderChainsApi(prompt, overrides, job.loaderPlan, chainCatalog);
    if (chained.added > 0) {
      log(taskId, "info", `参考图装载链：${chained.added} 个入口按预设生成装载子图`);
    }
    const augmented = augmentReferenceImageLoadersApi(chained.graph, chained.overrides);
    if (augmented.added > 0) {
      log(taskId, "info", `图增强：为 ${augmented.added} 个张量图片入口自动补 LoadImage 装载节点`);
    }
    const withOverrides = applyApiOverrides(augmented.graph, augmented.overrides);
    const prep = prepareGraphForExecution(withOverrides);
    if (!Object.keys(prep.graph).length) {
      log(taskId, "error", "工作流没有可执行的节点（可能全部被禁用）");
      fireAndForget(fail(taskId, "", "工作流没有可执行的节点（可能全部被禁用）"), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 空图收口异常`)}`);
      });
      return null;
    }
    if (prep.removed.length) {
      log(
        taskId,
        "info",
        `执行前跳过 ${prep.removed.length} 个禁用/纯前端节点${
          prep.droppedInputs ? `，丢弃 ${prep.droppedInputs} 个悬空输入` : ""
        }`,
      );
    }
    patched = prep.graph;
  }
  /* 临时工作流文件统一放到项目根目录 temp/comfy-cli/，便于清理和跨平台管理。 */
  await fs.mkdir(TEMP_WORKFLOW_DIR, { recursive: true });
  const tmpFile = path.join(TEMP_WORKFLOW_DIR, `wf-${taskId}.json`);
  log(taskId, "info", `写入临时工作流文件：${tmpFile}`);
  await fs.writeFile(tmpFile, JSON.stringify(patched), "utf8");
  // 记下本次实际提交出去的工作流：RAW 是（覆盖 + 剔除后的）未展开原件，
  // API 是（剔除/穿透后的）图。任务完成落盘为 workflow.json 供完整复现。
  state().executedWorkflow.set(taskId, patched);
  log(
    taskId,
    "info",
    `工作流文件就绪（${Object.keys(patched["nodes"] ?? {}).length || Object.keys(patched).length} 节点）`,
  );
  /* 主模型名入日志（复用 `executed-model.ts` 的双格式识别，与状态栏同一份
   * 口径）：模型名是执行日志里最常被追问的上下文，出问题时「当时用的哪个
   * 模型」必须能直接从面板读到，不必去翻 trace 或工作流文件。识别不出
   * （图里没有主模型加载节点）就不打这一行，别用占位文案添噪。 */
  const modelName = primaryModelName(patched);
  if (modelName !== null) {
    log(taskId, "info", `使用模型：${modelName}`);
  }
  return { patched, tmpFile };
}
