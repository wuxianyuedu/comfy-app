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
import path from "node:path";
import { collectOutputs, extractRuntimeParams, selectedOutputNodeIds } from "./executor-outputs";
import { describeZeroOutputFailure } from "./zero-output-reason";
import { taskOutputDir, taskOutputUrl } from "~/lib/media/output-paths";
import { isRecord } from "~/lib/is-record";
import { fetchHistoryEntry, traceComfyQueue, type ComfyHistoryEntry } from "./executor-history";
import { historyTraceSummary, historyOutputKeys, trace } from "./trace";
import { kickQueue } from "./executor-continuation";
import { writeTerminal } from "./executor-write-retry";
import {
  state,
  log,
  persistLogs,
  persistRawCli,
  claimFinalize,
  releaseDispatchSlot,
  forgetTaskFootprint,
} from "./runner-state";
import {
  executionErrorMessageOf,
  type GetViewLike,
  resolveGetView,
  resolveRuntimeLogger,
  resolveTaskRepo,
  statusMessageTypeOf,
} from "./executor-finalize-deps";
import {
  loadWorkshopMeta,
  resolveTaxonomy,
  writeSuccessManifest,
} from "./executor-finalize-manifest";
import { finalizeFailure } from "./executor-finalize-failure";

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

export async function completeInner(
  taskId: string,
  promptId: string,
  executedWorkflow: unknown = null,
) {
  // 三条依赖在函数入口一次性解析；后续 call site 沿用旧名字（`taskRepository` /
  // `getView` / `taskRuntimeLog`），改动面小、review 友好。
  // taskRepository / getView 是关键路径（拿不到 → 抛错让 caller 感知）；
  // taskRuntimeLog 是诊断通道（可为 null，两个 call site 用 `?.`）。
  const taskRepository = await resolveTaskRepo();
  const getView = await resolveGetView();
  const taskRuntimeLog = await resolveRuntimeLogger();

  const s = state();

  // 项目级产出：读取任务归属的项目与请求参数，决定磁盘落点 +
  // 复现元数据。projectId 为 localStorage 的 CanvasProject.id（client 侧字符串）。
  const taskRow = await taskRepository.findExecutionMeta(taskId);
  const projectId: string | null = taskRow?.projectId ?? null;
  const paramsRaw: unknown = taskRow?.params;
  const taskParams: Record<string, unknown> = isRecord(paramsRaw) ? paramsRaw : {};
  /* 工坊元数据（含 IO 勾选）只取一次：目录分类与「哪些节点算产物」都吃它。
   * 查不到就给 null，下面按旧行为收全部输出，不阻塞收口。 */
  const templateId = typeof taskParams.workflow === "string" ? taskParams.workflow : null;
  const workshopMeta = await loadWorkshopMeta(taskRow?.userId ?? null, templateId);
  const onlyNodeIds = selectedOutputNodeIds(workshopMeta?.workflowIO ?? null);
  const reqSeed =
    typeof taskParams.seed === "number" || typeof taskParams.seed === "string"
      ? String(taskParams.seed)
      : undefined;
  let reqW: number | undefined, reqH: number | undefined;
  const sizeStr = typeof taskParams.size === "string" ? taskParams.size : "";
  const sizeMatch = /(?<width>\d+)\s*[x×]\s*(?<height>\d+)/i.exec(sizeStr);
  if (sizeMatch) {
    reqW = Number(sizeMatch.groups?.width);
    reqH = Number(sizeMatch.groups?.height);
  }
  /* 显式打一行「拉取 history」：让「最后一个节点跑完」到「history 就绪」之间的
   * 空档可见 —— ComfyUI 在这段是异步的（成功信号先到，产物后落盘），所以在
   * 这个窗口里卡住，否则看起来就像「执行器冻住了」。 */
  log(taskId, "info", "🔍 拉取 ComfyUI history（最长 ~3s）…");
  const entry: ComfyHistoryEntry | null = await fetchHistoryEntry(promptId);
  if (!entry) {
    /* ISSUE #216：这句结论此前是用户能拿到的全部信息（「未找到生成结果」），
     *  既没有 promptId 也没有 ComfyUI 的原始回执。现在把能确定的事实全部摊开：
     *  promptId 有没有回传、/history 最后一次返回了什么、ComfyUI 队列里还有没有
     *  本任务；结构化原文同时落 comfyui/trace.log（见 trace.ts）。 */
    const detail = promptId
      ? `promptId=${promptId}，但 ComfyUI /history 中无该条目的有效结果`
      : "ComfyUI 全程未回传 prompt_id（工作流可能未被接受或在 comfy-cli 转换阶段失败）";
    log(
      taskId,
      "error",
      `✗ 未找到生成结果：${detail}\n` +
        `  · ComfyUI 原始回执已完整写入 log/comfyui/comfyui-trace.log（含 comfy-cli 全部 stdout/stderr 与 /history、/queue 原文）`,
    );
    await traceComfyQueue(taskId);
    trace("session", taskId, "收口：未找到生成结果", { promptId, detail });
    await finalizeFailure(taskId, promptId, `未找到生成结果：${detail}`);
    return;
  }
  const outputsCount = Object.keys(entry.outputs ?? {}).length;
  log(taskId, "info", `✓ history 就绪（${outputsCount} 个节点有输出）`);
  /* 把 history 的结论摘要打进任务日志：即使后面 outputs 判定为「无输出内容」，
   *  用户也能立刻看到 ComfyUI 自己报的 status（success/error/completed）与
   *  每个节点的输出键，而不是只看到一句收口结论。原文在 trace 文件里。 */
  const verdict = historyTraceSummary(promptId, { [promptId]: entry });
  log(
    taskId,
    "info",
    `ComfyUI history 摘要：status=${verdict.statusStr ?? "(无)"} completed=${
      verdict.completed ?? "(无)"
    } 有输出的节点=${verdict.outputNodeCount}${
      verdict.executionError === undefined ? "" : ` 执行错误=${verdict.executionError}`
    }`,
  );
  const outputKeys = historyOutputKeys({ [promptId]: entry }, promptId);
  if (outputKeys.length) {
    log(
      taskId,
      "info",
      `输出节点明细：\n${outputKeys
        .map((o) => `  · 节点 ${o.nodeId} → ${o.keys.join(", ") || "(空)"}`)
        .join("\n")}`,
    );
  }

  const msgs: Array<unknown> = entry.status?.messages ?? [];
  const errored = msgs.some((msg) => statusMessageTypeOf(msg) === "execution_error");
  if (errored || entry.status?.status_str === "error") {
    const ex = msgs.find((msg) => statusMessageTypeOf(msg) === "execution_error");
    /* ISSUE #216：执行错误此前只留一句 exception_message，status.messages 的
     *  完整结构（含节点 id / traceback）全部丢弃。原文进 trace，面板给摘要。 */
    trace("history", taskId, "ComfyUI 报执行错误", {
      promptId,
      status: entry.status,
    });
    log(
      taskId,
      "error",
      `ComfyUI 报执行错误（status=${entry.status?.status_str ?? "error"}），完整 status.messages 见 log/comfyui/comfyui-trace.log`,
    );
    await finalizeFailure(taskId, promptId, executionErrorMessageOf(ex) ?? "执行错误");
    return;
  }

  /* 只认编辑 IO / App Mode 勾选为输出的节点：没勾选的节点整格不算产物，
   * 连它留下的 images / text 都不下载落库（#5109）。IO 列查不到时 onlyNodeIds
   * 为 null，维持旧行为，避免在没有事实的时候把产物全丢掉。 */
  const { images, videos, audios, others, texts } = collectOutputs(entry.outputs ?? {}, {
    onlyNodeIds,
  });
  const deliverableCount =
    images.length + videos.length + audios.length + others.length + texts.length;
  log(
    taskId,
    "info",
    `可下载产物 ${deliverableCount} 份（有输出的节点 ${outputsCount} 个；只认 IO 勾选的输出节点）`,
  );
  /* 三级目录的取值要等产物收集完才知道媒体类型：首图优先，其次视频 / 音频 / 文本。
   * 地址与磁盘目录同出一份布局，这一句写进 TaskImage.localPath；删除 / 打开侧
   * 改为从 localPath 反推目录，不再各拼一遍。 */
  const primaryMediaType =
    images.length > 0
      ? "image"
      : videos.length > 0
        ? "video"
        : audios.length > 0
          ? "audio"
          : texts.length > 0
            ? "text"
            : "other";
  const taxonomy = resolveTaxonomy(primaryMediaType, taskRow ?? null, workshopMeta);
  const publicBase = taskOutputUrl(taxonomy, taskId);
  const hasOutput =
    images.length || videos.length || audios.length || texts.length || others.length;
  if (!hasOutput) {
    /* ISSUE #216：outputs 非空但收集不到任何产物（未知输出键 / 输出被节点丢弃）
     *  时，把 outputs 原文落 trace，并提示去哪里核对，而不是只报「无输出内容」。
     * ISSUE #4854：失败原因不再停留在这句泛化话术 —— 用现场已有的三份信号
     *  （执行图的输出类节点是否出现在 history.outputs、任务日志的分节点进度）
     *  归因到「输出分支被开关节点短路 / 文本子图顶满 max_length 仍无输出」，
     *  让下一步动作（调 max_length / 关 thinking / 简化提示词）能直接读出来。 */
    const reason = describeZeroOutputFailure({
      outputs: entry.outputs ?? {},
      executedWorkflow: Array.isArray(entry.prompt) ? entry.prompt[2] : executedWorkflow,
      logs: state().logs.get(taskId) ?? [],
    });
    trace("history", taskId, "history 有 outputs 但未收集到任何产物", {
      promptId,
      outputs: entry.outputs ?? {},
    });
    log(
      taskId,
      "error",
      `ComfyUI history 有 ${outputsCount} 个节点输出，但没识别出任何可下载产物（${reason}）；原文见 log/comfyui/comfyui-trace.log`,
    );
    await finalizeFailure(taskId, promptId, reason);
    return;
  }

  // KSampler 的真实 seed 不在 outputs 里，藏在
  // entry.prompt[2] 里（ComfyUI 0.33.1 history 格式）。`control_after_generate=
  // randomize` 时默认值是 UI 占位，server 实际抽的 seed 在 history graph
  // `inputs.seed/noise_seed` 字段。这里抽出后优先覆盖 `reqSeed`（用户填的）
  // 与 workflowHints（workflow 元数据），存到 `TaskImage.seed` + `Task.params.runtime`
  // 里让前端历史详情「生成参数卡」能展示真 seed。
  const runtime = extractRuntimeParams(entry);
  const actualSeed: number | undefined = runtime.seed;
  if (actualSeed !== undefined) {
    log(
      taskId,
      "info",
      `真实执行 seed = ${actualSeed}（${runtime.samplerClassType ?? "KSampler"}@${runtime.samplerNodeId ?? "?"}）`,
    );
  }

  const parts: Array<string> = [];
  if (images.length) {
    parts.push(`${images.length} 张图像`);
  }
  if (videos.length) {
    parts.push(`${videos.length} 个视频`);
  }
  if (audios.length) {
    parts.push(`${audios.length} 个音频`);
  }
  if (others.length) {
    parts.push(`${others.length} 个文件`);
  }
  if (texts.length) {
    parts.push(`${texts.length} 段文本`);
  }
  log(taskId, "success", `✓ 生成完成，开始下载 ${parts.join("、") || "结果"}`);

  /* 落盘目录：与 publicBase 同源。越界判据也在这里生效 —— projectId 由客户端
   * 生成，一个 `../../x` 形状过去能把产物写到产物根之外，而
   * `/api/generated/[...path]` 的白名单只认根内，写出去等于文件永远读不到；
   * 现在它变成一次硬失败（由 complete() 收口成 finalizeFailure，用户看得见）。 */
  const dir = taskOutputDir(taxonomy, taskId);
  if (dir === null) {
    throw new Error(`产物目录越界，已拒绝落盘：taskId=${taskId} projectId=${projectId ?? "(无)"}`);
  }
  await fs.mkdir(dir, { recursive: true });
  const saved: Array<{ localPath: string; mediaType: string }> = [];

  /* 这批循环都靠 `entries()` 同时拿下标与元素：写 `images[i]` 就得多一次 `!`
   * 把 `noUncheckedIndexedAccess` 加上的 `undefined` 抹掉，而 `i` 只用于
   * 文件命名与日志序号。 */
  // Images
  for (const [i, im] of images.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await fetchArtifactBytes(getView, im);
    const ext = path.extname(im.filename) || ".png";
    const fname = `img_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "image" });
    log(taskId, "info", `下载第 ${i + 1} 张图像`);
  }
  // 视频（mp4 / gif / webm）
  for (const [i, v] of videos.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await fetchArtifactBytes(getView, v);
    const ext = path.extname(v.filename) || ".mp4";
    const fname = `vid_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "video" });
    log(taskId, "info", `下载第 ${i + 1} 个视频`);
  }
  // 音频（SaveAudio / AudioComposite）
  for (const [i, a] of audios.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await fetchArtifactBytes(getView, a);
    const ext = path.extname(a.filename) || ".wav";
    const fname = `aud_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "audio" });
    log(taskId, "info", `下载第 ${i + 1} 个音频`);
  }
  // 通用 3D / 未知文件产物（mesh、gltf、obj …）
  for (const [i, o] of others.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const buf = await fetchArtifactBytes(getView, o);
    const ext = path.extname(o.filename) || ".bin";
    const fname = `file_${i}${ext}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), buf);
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "other" });
    log(taskId, "info", `下载第 ${i + 1} 个文件`);
  }
  // 文本产物（ShowText）：存成 .txt，结果可读可查。
  for (const [i, text] of texts.entries()) {
    const fname = `txt_${i}.txt`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await fs.writeFile(path.join(dir, fname), text, "utf8");
    saved.push({ localPath: `${publicBase}/${fname}`, mediaType: "text" });
    log(taskId, "info", `保存第 ${i + 1} 段文本`);
  }

  // 把真 seed + 采样器元数据一起回写 Task。
  // priority：actualSeed (history) > reqSeed (用户填) > null。`runtime` 块独立于
  // `params.seed` 字段（用户输入），便于审计「用户填了什么 vs server 跑的是什么」。
  const taskParamsPatched: Record<string, unknown> = { ...taskParams };
  if (Object.keys(runtime).length > 0) {
    const prevRuntime = taskParamsPatched.runtime;
    taskParamsPatched.runtime = {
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

  // ── 方案 B: 任务完成时双写执行快照到 DB 行 ──
  // WorkflowTemplate 是覆盖式单行存储，模板重新导入会整体覆盖 rawJson/graph，
  // 导致历史任务无法精确复现当时实际跑的工作流。这里把本次执行实际用到的
  // workflow 一并写进 Task.workflowSnapshot，使「任务」与「模板当前版本」彻底
  // 解耦、可独立复现。`source: "execution"` 标记这是执行时自动捕获的独立副本。
  const workflowSnapshot =
    executedWorkflow === null || executedWorkflow === undefined
      ? undefined
      : {
          workflow: executedWorkflow,
          capturedAt: new Date().toISOString(),
          source: "execution",
        };

  /* 与 finalizeFailure 共用同一把「DB 终态一次写入」锁：若 reaper 已把
   *  这条任务判过终态，就不再覆盖，避免「执行日志说成功、应用日志说失败」
   *  这类矛盾（反之亦然）。 */
  if (!claimFinalize(taskId)) {
    log(taskId, "warn", "跳过重复收口：终态已由其它路径落库（本次结果：成功）");
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }
  /* 成功收口与产物行同事务（ISSUE #3881）：原先 finalizeSuccess 提交后
   * createImages 失败会留下「SUCCEEDED 但 0 行产物」的半态；两写同为同连接
   * 纯 DB 写，收进一个 immediate 事务，失败整体回滚（任务保持 RUNNING，
   * 回收器下一轮对账）。重试预算仍只罩这一整段（writeTerminal 的口径不变）。 */
  const outcome = await writeTerminal(taskId, "成功收口", () =>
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
    releaseDispatchSlot(taskId);
    kickQueue();
    return;
  }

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
  const startedAt = s.startedAt.get(taskId);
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
