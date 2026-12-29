/* sequential-await: 产物逐个下载并落盘，顺序写入同一目录且日志按序号输出 */
import path from "node:path";
import { atomicWriteFile } from "../../../scripts/launcher-core/storage-root.mjs";
import type { collectOutputs, extractRuntimeParams } from "./executor-outputs";
import { writeSuccessManifest } from "./executor-finalize-manifest";
import { state, log, persistLogs, persistRawCli, forgetTaskFootprint } from "./runner-state";
import { kickQueue } from "./executor-continuation";
import type { GetViewLike, resolveRuntimeLogger } from "./executor-finalize-deps";

export type SavedArtifact = { localPath: string; mediaType: string };

/**
 * 读一个产物的字节：`subfolder` / `type` 来自 ComfyUI 的 history 回执（外部 JSON），
 * 类型上可缺 —— 缺就按根目录 / 默认类型读。四处产物循环共用这一处口径。
 */
/**
 * 读一个产物的字节：`subfolder` / `type` 来自 ComfyUI 的 history 回执（外部 JSON），
 * 类型上可缺 —— 缺就按根目录 / 默认类型读。四处产物循环共用这一处口径。
 */
async function fetchArtifactBytes(
  getView: GetViewLike,
  item: { filename: string; subfolder?: string | null; type?: string | null },
): Promise<Buffer> {
  return getView(item.filename, item.subfolder ?? "", item.type ?? "");
}

/** 把本次产物按媒体类别下载 / 落盘到产物目录，返回写入记录。 */
export async function downloadArtifacts({
  audios,
  dir,
  getView,
  images,
  others,
  publicBase,
  taskId,
  texts,
  videos,
}: {
  audios: ReturnType<typeof collectOutputs>["audios"];
  dir: string;
  getView: GetViewLike;
  images: ReturnType<typeof collectOutputs>["images"];
  others: ReturnType<typeof collectOutputs>["others"];
  publicBase: string;
  taskId: string;
  texts: ReturnType<typeof collectOutputs>["texts"];
  videos: ReturnType<typeof collectOutputs>["videos"];
}): Promise<Array<SavedArtifact>> {
  const saved: Array<SavedArtifact> = [];
  /* 这批循环都靠 `entries()` 同时拿下标与元素：写 `images[i]` 就得多一次 `!`
   * 把 `noUncheckedIndexedAccess` 加上的 `undefined` 抹掉，而 `i` 只用于
   * 文件命名与日志序号。 */
  // Images
  for (const [i, im] of images.entries()) {
    const buf = await fetchArtifactBytes(getView, im);
    const ext = path.extname(im.filename) || ".png";
    const fname = `img_${i}${ext}`;
    await atomicWriteFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "image" });
    log(taskId, "info", `下载第 ${i + 1} 张图像`);
  }
  // 视频（mp4 / gif / webm）
  for (const [i, v] of videos.entries()) {
    const buf = await fetchArtifactBytes(getView, v);
    const ext = path.extname(v.filename) || ".mp4";
    const fname = `vid_${i}${ext}`;
    await atomicWriteFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "video" });
    log(taskId, "info", `下载第 ${i + 1} 个视频`);
  }
  // 音频（SaveAudio / AudioComposite）
  for (const [i, a] of audios.entries()) {
    const buf = await fetchArtifactBytes(getView, a);
    const ext = path.extname(a.filename) || ".wav";
    const fname = `aud_${i}${ext}`;
    await atomicWriteFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "audio" });
    log(taskId, "info", `下载第 ${i + 1} 个音频`);
  }
  // 通用 3D / 未知文件产物（mesh、gltf、obj …）
  for (const [i, o] of others.entries()) {
    const buf = await fetchArtifactBytes(getView, o);
    const ext = path.extname(o.filename) || ".bin";
    const fname = `file_${i}${ext}`;
    await atomicWriteFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "other" });
    log(taskId, "info", `下载第 ${i + 1} 个文件`);
  }
  // 文本产物（ShowText）：存成 .txt，结果可读可查。
  for (const [i, text] of texts.entries()) {
    const fname = `txt_${i}.txt`;
    await atomicWriteFile(path.join(dir, fname), text, "utf8");
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "text" });
    log(taskId, "info", `保存第 ${i + 1} 段文本`);
  }
  return saved;
}

/** 把真实 seed / 采样器元数据合并进 Task.params 的 runtime 块。 */
export function buildTaskParamsPatched(
  taskParams: Record<string, unknown>,
  runtime: ReturnType<typeof extractRuntimeParams>,
  actualSeed: number | undefined,
): Record<string, unknown> {
  const taskParamsPatched: Record<string, unknown> = { ...taskParams };
  if (Object.keys(runtime).length > 0) {
    const prevRuntime = taskParamsPatched["runtime"];
    taskParamsPatched["runtime"] = {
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
  return taskParamsPatched;
}

/** 任务完成时双写执行快照到 DB 行的快照对象。 */
export function buildWorkflowSnapshot(executedWorkflow: unknown) {
  return executedWorkflow === null || executedWorkflow === undefined
    ? undefined
    : {
        workflow: executedWorkflow,
        capturedAt: new Date().toISOString(),
        source: "execution",
      };
}

/** 成功收口后的归档件、日志与收尾清理。 */
export async function finishSuccess({
  actualSeed,
  dir,
  executedWorkflow,
  projectId,
  promptId,
  reqSeed,
  runtime,
  saved,
  sizeStr,
  taskId,
  taskParams,
  taskRow,
  taskRuntimeLog,
}: {
  actualSeed: number | undefined;
  dir: string;
  executedWorkflow: unknown;
  projectId: string | null;
  promptId: string;
  reqSeed: string | undefined;
  runtime: ReturnType<typeof extractRuntimeParams>;
  saved: Array<SavedArtifact>;
  sizeStr: string;
  taskId: string;
  taskParams: Record<string, unknown>;
  taskRow: Parameters<typeof writeSuccessManifest>[0]["taskRow"];
  taskRuntimeLog: Awaited<ReturnType<typeof resolveRuntimeLogger>>;
}) {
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
  const startedAt = state().startedAt.get(taskId);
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
