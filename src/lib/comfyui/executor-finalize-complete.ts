/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/* ── `completeInner`：一次成功收口的完整实现（`executor-finalize` 的拆分件）──
 *
 * 拉 /history → 收取产物 → 下载落盘 → 写终态（+ 归档件）。这一条 300 多行，
 * 与「注入接缝」「manifest 辅助」分开后，收口层那份文件回到行数硬口径内。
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
import { promises as fs } from "node:fs";
import { extractRuntimeParams } from "./executor-outputs";
import { taskOutputDir, taskOutputUrl } from "~/lib/media/output-paths";
import { fetchHistoryEntry, type ComfyHistoryEntry } from "./executor-history";
import { kickQueue } from "./executor-continuation";
import { writeTerminal } from "./executor-write-retry";
import { log, claimFinalize, releaseDispatchSlot } from "./runner-state";
import { resolveTaxonomy } from "./executor-finalize-manifest";
import {
  buildTaskParamsPatched,
  buildWorkflowSnapshot,
  discardSavedArtifacts,
  downloadArtifacts,
  finishSuccess,
  type SavedArtifact,
} from "./executor-finalize-complete-helpers";
import {
  collectDeliverables,
  completionSummary,
  finalizeZeroOutput,
  handleExecutionError,
  handleMissingHistoryEntry,
  hasDeliverableOutput,
  logActualSeed,
  logHistoryVerdict,
  resolveCompleteContext,
} from "./executor-finalize-complete-parts";

export async function completeInner(
  taskId: string,
  promptId: string,
  executedWorkflow: unknown = null,
) {
  const {
    getView,
    onlyNodeIds,
    projectId,
    reqH,
    reqSeed,
    reqW,
    sizeStr,
    taskParams,
    taskRepository,
    taskRow,
    taskRuntimeLog,
    workshopMeta,
  } = await resolveCompleteContext(taskId);

  /* 显式打一行「拉取 history」：让「最后一个节点跑完」到「history 就绪」之间的
   * 空档可见 —— ComfyUI 在这段是异步的（成功信号先到，产物后落盘），所以在
   * 这个窗口里卡住，否则看起来就像「执行器冻住了」。 */
  log(taskId, "info", "🔍 拉取 ComfyUI history（最长 ~3s）…");
  const entry: ComfyHistoryEntry | null = await fetchHistoryEntry(promptId);
  if (!entry) {
    await handleMissingHistoryEntry(taskId, promptId);
    return;
  }
  const outputsCount = Object.keys(entry.outputs ?? {}).length;
  logHistoryVerdict(taskId, promptId, entry, outputsCount);
  if (await handleExecutionError(taskId, promptId, entry)) {
    return;
  }

  const collected = collectDeliverables(taskId, entry, onlyNodeIds, outputsCount);
  if (!hasDeliverableOutput(collected)) {
    await finalizeZeroOutput(taskId, promptId, entry, executedWorkflow, outputsCount);
    return;
  }
  /* 三级目录的取值要等产物收集完才知道媒体类型：首图优先，其次视频 / 音频 / 文本。
   * 地址与磁盘目录同出一份布局，这一句写进 TaskImage.localPath；删除 / 打开侧
   * 改为从 localPath 反推目录，不再各拼一遍。 */
  const taxonomy = resolveTaxonomy(collected.primaryMediaType, taskRow ?? null, workshopMeta);
  const publicBase = taskOutputUrl(taxonomy, taskId);

  // KSampler 的真实 seed 不在 outputs 里，藏在
  // entry.prompt[2] 里（ComfyUI 0.33.1 history 格式）。`control_after_generate=
  // randomize` 时默认值是 UI 占位，server 实际抽的 seed 在 history graph
  // `inputs.seed/noise_seed` 字段。这里抽出后优先覆盖 `reqSeed`（用户填的）
  // 与 workflowHints（workflow 元数据），存到 `TaskImage.seed` + `Task.params.runtime`
  // 里让前端历史详情「生成参数卡」能展示真 seed。
  const runtime = extractRuntimeParams(entry);
  const actualSeed: number | undefined = runtime.seed;
  logActualSeed(taskId, actualSeed, runtime);
  log(taskId, "success", `✓ 生成完成，开始下载 ${completionSummary(collected)}`);

  /* 落盘目录：与 publicBase 同源。越界判据也在这里生效 —— projectId 由客户端
   * 生成，一个 `../../x` 形状过去能把产物写到产物根之外，而
   * `/api/generated/[...path]` 的白名单只认根内，写出去等于文件永远读不到；
   * 现在它变成一次硬失败（由 complete() 收口成 finalizeFailure，用户看得见）。 */
  const dir = taskOutputDir(taxonomy, taskId);
  if (dir === null) {
    throw new Error(`产物目录越界，已拒绝落盘：taskId=${taskId} projectId=${projectId ?? "(无)"}`);
  }
  await fs.mkdir(dir, { recursive: true });
  /* `saved` 由这里持有、由下载侧逐条填：下载半途抛错时仍看得见已经写下去哪几条，
   * 从而能把它们清掉（否则那几条没有库行指向，成了永久孤儿）。 */
  const saved: Array<SavedArtifact> = [];
  try {
    await downloadArtifacts({
      audios: collected.audios,
      dir,
      getView,
      images: collected.images,
      others: collected.others,
      publicBase,
      saved,
      taskId,
      texts: collected.texts,
      videos: collected.videos,
    });
  } catch (error) {
    await discardSavedArtifacts({ dir, saved, taskId });
    throw error;
  }

  // 把真 seed + 采样器元数据一起回写 Task。
  // priority：actualSeed (history) > reqSeed (用户填) > null。`runtime` 块独立于
  // `params.seed` 字段（用户输入），便于审计「用户填了什么 vs server 跑的是什么」。
  const taskParamsPatched = buildTaskParamsPatched(taskParams, runtime, actualSeed);

  // ── 方案 B: 任务完成时双写执行快照到 DB 行 ──
  // WorkflowTemplate 是覆盖式单行存储，模板重新导入会整体覆盖 rawJson/graph，
  // 导致历史任务无法精确复现当时实际跑的工作流。这里把本次执行实际用到的
  // workflow 一并写进 Task.workflowSnapshot，使「任务」与「模板当前版本」彻底
  // 解耦、可独立复现。`source: "execution"` 标记这是执行时自动捕获的独立副本。
  const workflowSnapshot = buildWorkflowSnapshot(executedWorkflow);

  /* 与 finalizeFailure 共用同一把「DB 终态一次写入」锁：若 reaper 已把
   *  这条任务判过终态，就不再覆盖，避免「执行日志说成功、应用日志说失败」
   *  这类矛盾（反之亦然）。 */
  if (!claimFinalize(taskId)) {
    log(taskId, "warn", "跳过重复收口：终态已由其它路径落库（本次结果：成功）");
    /* 产物是本次刚下载的，但终态归别人 ⇒ 不会有 TaskImage 行指向它们，留在盘上
     * 就是永久孤儿（删除链从 `localPath` 反推目录，那些行压根不存在）。 */
    await discardSavedArtifacts({ dir, saved, taskId });
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }
  /* 成功收口与产物行同事务（ISSUE #3881）：原先 finalizeSuccess 提交后
   * createImages 失败会留下「SUCCEEDED 但 0 行产物」的半态；两写同为同连接
   * 纯 DB 写，收进一个 immediate 事务，失败整体回滚（任务保持 RUNNING，
   * 回收器下一轮对账）。重试预算仍只罩这一整段（writeTerminal 的口径不变）。 */
  let outcome: Awaited<ReturnType<typeof taskRepository.finalizeSuccessWithImages>>;
  try {
    outcome = await writeTerminal(taskId, "成功收口", () =>
      taskRepository.finalizeSuccessWithImages(
        taskId,
        {
          resultImages: saved,
          params: taskParamsPatched,
          ...(workflowSnapshot ? { workflowSnapshot } : {}),
        },
        saved.map((s2, i) => ({
          localPath: s2.localPath,
          sortIndex: i,
          isCover: i === 0,
          mediaType: s2.mediaType,
          seed: actualSeed === undefined ? (reqSeed ?? null) : String(actualSeed),
          width: s2.mediaType === "image" ? (reqW ?? null) : null,
          height: s2.mediaType === "image" ? (reqH ?? null) : null,
        })),
      ),
    );
  } catch (error) {
    /* 写库没成（重试穷尽 / 不可重试）：产物行一行都没落，这批文件同样没有引用。 */
    await discardSavedArtifacts({ dir, saved, taskId });
    throw error;
  }
  /* 只把「状态那一次写」纳入重试预算：下面的产物行与日志刷盘若失败，行已经是
   * SUCCEEDED（用户看得见终态），属于另一种坏法（少几行产物），不在 #1250 这条上。 */
  if (outcome !== "written") {
    /* 进程内的 claimFinalize 挡得住同进程的重复收口，挡不住跨进程：这一行
     *  可能已被对侧宿主收口（或压根不归本宿主）。此时**不再补 TaskImage 行**——
     *  给一条不归自己、且终态已由别人落定的行挂产物，等于凭空多出两套结果。 */
    log(
      taskId,
      "warn",
      `成功收口未落库（${outcome}）：终态已由别处落定或归属不属于本进程，产物行不补写`,
    );
    await discardSavedArtifacts({ dir, saved, taskId });
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }

  await finishSuccess({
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
    taskRuntimeLog,
    promptId,
  });
}
