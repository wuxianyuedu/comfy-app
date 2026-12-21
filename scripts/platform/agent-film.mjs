#!/usr/bin/env node
// ── agent-film —— 一条命令把「剧本 → 成片」跑到底（Phase 7 · AI 自主执行的对外入口）──
//
// 面向「让编码代理 / 人直接从一句话创意跑到成片」：对一个跑起来的 App（默认本机 dev 端口），
// 通过它的 tRPC `run` 端点发起一次自主执行（`run.start`，默认全自动），再轮询 `run.status`
// 直到 done / failed / awaiting_approval / paused，逐步打印进度，最后回报成片状态。
//
// 引擎在服务端 fire-and-forget 推进（`advanceRunLoop`，见 src/server/agent/run-engine.ts）；
// 本 CLI 只负责「发起 + 观察」，不碰 server-only、不在本机跑模型 —— 真模型/ComfyUI 由目标 App 承担。
//
// 用法：
//   pnpm agent:film --project <proj_..> --idea "一句话创意" \
//       --image-workflow <图类工作流id> --video-workflow <视频工作流id> \
//       [--approval auto|stage|shot] [--url http://127.0.0.1:<端口>] [--dry-run] [--json] ← 可选
//
// 纯逻辑（parseArgs / build*Call / superjson 解析 / 轮询状态机）都单独导出，便于离线单测；
// 真实网络只在 main() 里发生，`--dry-run` 只打印将要发出的请求。
// @ts-nocheck -- 对外 CLI 入口：一次跑到底的编排，读 tRPC 回包（形状由服务端路由决定）

import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { resolveAppPort, resolveRepoRoot } from "../app-port.mjs";

/**
 * 默认目标地址：走与应用同一个端口解析器（scripts/app-port.mjs 是唯一事实源），
 * CLI 不再自带一个会跟解析链脱钩的常量。`root` 可由用例注入一个临时检出（`.env` 里
 * 写了 COMFYAPP_PORT 就跟着变），生产调用点用默认的仓库根。
 * @param {string} [root] @returns {string} */
export function defaultBaseUrl(root = resolveRepoRoot()) {
  return `http://127.0.0.1:${resolveAppPort(root)}`;
}

/**
 * @typedef {"auto"|"stage"|"shot"} Approval
 * @typedef {{
 *   url:string; project:string; idea:string; imageWorkflowId:string; videoWorkflowId:string;
 *   approval:Approval; autoReview:boolean; pollMs:number; timeoutMs:number; dryRun:boolean; json:boolean;
 *   status:boolean; help?:boolean; unknown?:string[];
 * }} FilmCliOpts
 * @typedef {{ method:"POST"|"GET"; url:string; body?:{ json:Record<string,unknown> } }} HttpCall
 * 后端回包是**运行时数据**（tRPC `run.status`），缺字段、`log` 不是数组都发生过，
 * 所以整份按可缺声明：读的时候才需要 `?.`，标成必填会把这层防御判成多余条件。
 *
 * @typedef {{
 *   status?:string;
 *   source?:string|null;
 *   currentStep?:{ detail?:string; kind?:string; label?:string; progress?:{done?:number;total?:number;unit?:string}|null; startedAt?:string }|null;
 *   liveActivity?:{ source?:string; currentStep?:{ detail?:string; kind?:string; label?:string } }|null;
 *   log?:Array<{ ts?:number; ok?:boolean; kind?:string; detail?:string }>;
 * }} RunState
 * @typedef {{
 *   run?: RunState | null;
 *   action?: { kind?:string; shotIds?:string[] } | null;
 * } | null} RunSnapshot
 */

/** @param {string[]} argv @returns {FilmCliOpts} */
export function parseArgs(argv) {
  /** @type {FilmCliOpts} */
  const opts = {
    url: defaultBaseUrl(),
    project: "",
    idea: "",
    imageWorkflowId: "",
    videoWorkflowId: "",
    approval: "auto",
    autoReview: false,
    pollMs: 3000,
    timeoutMs: 30 * 60 * 1000,
    dryRun: false,
    json: false,
    status: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i] ?? "";
    switch (a) {
      case "--url": {
        opts.url = next();
        break;
      }
      case "--project": {
        opts.project = next();
        break;
      }
      case "--idea": {
        opts.idea = next();
        break;
      }
      case "--image-workflow": {
        opts.imageWorkflowId = next();
        break;
      }
      case "--video-workflow": {
        opts.videoWorkflowId = next();
        break;
      }
      case "--approval": {
        const v = next();
        opts.approval = v === "auto" || v === "stage" || v === "shot" ? v : "auto";
        break;
      }
      case "--auto-review": {
        opts.autoReview = true;
        break;
      }
      case "--poll": {
        opts.pollMs = Number(next()) || opts.pollMs;
        break;
      }
      case "--timeout": {
        opts.timeoutMs = Number(next()) || opts.timeoutMs;
        break;
      }
      case "--dry-run": {
        opts.dryRun = true;
        break;
      }
      case "--json": {
        opts.json = true;
        break;
      }
      case "--status": {
        opts.status = true;
        break;
      }
      case "--help":
      case "-h": {
        opts.help = true;
        break;
      }
      default: {
        opts.unknown = [...(opts.unknown ?? []), a];
      }
    }
  }
  if (!["auto", "stage", "shot"].includes(opts.approval)) {
    opts.approval = "auto";
  }
  return opts;
}

/** @param {FilmCliOpts} opts @returns {string[]} 错误信息（空=通过） */
export function validateArgs(opts) {
  const errors = [];
  if (!opts.project) {
    errors.push("缺少 --project <proj_..>");
  }
  if (!opts.status && !opts.idea) {
    errors.push('缺少 --idea "<一句话创意>"');
  }
  return errors;
}

/** @param {FilmCliOpts} opts @returns {HttpCall} */
export function buildStartCall(opts) {
  /** @type {Record<string,unknown>} */
  const json = {
    projectId: opts.project,
    goal: opts.idea,
    approvalMode: opts.approval,
    source: "cli",
  };
  if (opts.imageWorkflowId) {
    json.imageWorkflowId = opts.imageWorkflowId;
  }
  if (opts.videoWorkflowId) {
    json.videoWorkflowId = opts.videoWorkflowId;
  }
  if (opts.autoReview) {
    json.autoReview = true;
  }
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/run.start`,
    body: { json },
  };
}

/** @param {Pick<FilmCliOpts,"url"|"project">} opts @returns {HttpCall} */
export function buildStatusCall(opts) {
  const input = encodeURIComponent(JSON.stringify({ json: { projectId: opts.project } }));
  return {
    method: "GET",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/run.status?input=${input}`,
  };
}

/** 从 superjson 的 tRPC 回包里取 .result.data.json（无信封原样返回）。 @param {unknown} payload @returns {RunSnapshot} */
export function parseSuperjsonEnvelope(payload) {
  const obj = typeof payload === "object" && payload !== null ? payload : undefined;
  // `payload` 是 fetch 回来 JSON.parse 的运行时值：缺 `result` / 缺 `data` 都正常。
  const result = obj && "result" in obj ? obj.result : undefined;
  const data =
    typeof result === "object" && result !== null && "data" in result ? result.data : undefined;
  if (typeof data === "object" && data !== null && "json" in data) {
    return data.json;
  }
  // 这里刻意保留 ||：`data` 与 `payload` 都可能是假值（含空串 / 0），一律兜成空快照。
  return (data ?? payload) || {};
}

/** 人读一行进度文本。 @param {RunSnapshot} snapshot @returns {string} */
export function formatStep(snapshot) {
  // 回包可能整个是 null（非 JSON 响应）/ 是 `{}`（信封里没有 json 键），两条都走到这里。
  const status = snapshot?.run?.status ?? "unknown";
  return `status=${status} 下一步=${describeAction(snapshot?.action)}`;
}

/** 状态查询的详细文本（含来源/当前动作/liveActivity）。 @param {RunSnapshot} snapshot @returns {string} */
export function formatStatus(snapshot) {
  const run = snapshot?.run;
  const status = run?.status ?? "unknown";
  const source = typeof run?.source === "string" ? run.source : "-";
  const step = run?.currentStep;
  const live = run?.liveActivity?.currentStep;
  const stepText = step?.label
    ? `${step.label}${step.detail ? `（${step.detail}）` : ""}`
    : live?.label
      ? `[MCP] ${live.label}${live.detail ? `（${live.detail}）` : ""}`
      : "-";
  return `status=${status} source=${source} step=${stepText} 下一步=${describeAction(snapshot?.action)}`;
}

/** @param {RunSnapshot["action"]} action @returns {string} */
function describeAction(action) {
  switch (action?.kind) {
    case "generate_script": {
      return "生成剧本";
    }
    case "extract_characters": {
      return "提取角色";
    }
    case "plan_storyboard": {
      return "规划分镜";
    }
    case "render_images": {
      return `逐镜生图(${action.shotIds?.length ?? 0})`;
    }
    case "render_film": {
      return "生成视频并合成成片";
    }
    case "await_approval": {
      return "等待确认";
    }
    case "done": {
      return "已完成";
    }
    default: {
      return "空闲";
    }
  }
}

/**
 * 发起 + 轮询的可注入执行：deps.request 发一次 HttpCall、doSleep 可注入（离线单测不发真网络）。
 * @param {FilmCliOpts} opts
 * @param {{ request:(c:HttpCall)=>Promise<unknown>; doSleep?:(ms:number)=>Promise<void>; log?:(s:string)=>void }} deps
 * @returns {Promise<{ snapshot:RunSnapshot; timedOut:boolean; polls:number }>}
 */
export async function driveFilmRun(opts, deps) {
  const { request, doSleep = (/** @type {number} */ ms) => sleep(ms), log = () => {} } = deps;
  /** 已打印过的日志时间戳，避免每次轮询重复输出。 */
  const seen = new Set();
  /** 打印 snapshot.run.log 里新增的执行日志条目（引擎每步一条；run.log 缺失时安全跳过）。 */
  const flushLog = (snap) => {
    for (const step of snap?.run?.log ?? []) {
      if (!step || seen.has(step.ts)) {
        continue;
      }
      seen.add(step.ts);
      log(`  ${step.ok ? "✓" : "✗"} [${step.kind}] ${step.detail}`);
    }
  };
  /** @type {RunSnapshot} */
  let snapshot = parseSuperjsonEnvelope(await request(buildStartCall(opts)));
  log(formatStep(snapshot));
  flushLog(snapshot);
  const deadline = Date.now() + opts.timeoutMs;
  let polls = 0;
  while (snapshot?.run?.status === "running") {
    if (Date.now() > deadline) {
      return { snapshot, timedOut: true, polls };
    }
    // oxlint-disable-next-line no-await-in-loop -- 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序
    await doSleep(opts.pollMs);
    polls++;
    // oxlint-disable-next-line no-await-in-loop -- 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序
    snapshot = parseSuperjsonEnvelope(await request(buildStatusCall(opts)));
    flushLog(snapshot);
  }
  return { snapshot, timedOut: false, polls };
}

const HELP = `用法:
  pnpm agent:film --project <proj_..> --idea "创意" [选项]   # 发起并观察一次自主成片
  pnpm agent:status --project <proj_..> [--url <appBase>] [--json]   # 只查询当前 run 状态
  --image-workflow <id> 逐镜生图  --video-workflow <id> 出片视频工作流
  --approval auto|stage|shot (默认 auto)  --auto-review 生图后自动评审、不合格抽卡重出
  --url <appBase> (默认 ${defaultBaseUrl()}，来自 .env 的 COMFYAPP_PORT → 按检出路径推导 → 兜底)
  --poll <ms> (默认3000)  --timeout <ms> (默认1800000)  --dry-run  --json  --status
`;

/**
 * fetch 失败时的可读归因：把连接类错误从一句 `fetch failed` 变成
 * 「解析到的端口 + 怎么覆盖 + 怎么起应用」。非连接错误原样透传，别乱归因。
 * @param {string} url @param {unknown} error @returns {string} */
export function describeConnectionFailure(url, error) {
  const msg = error instanceof Error ? error.message : String(error);
  if (!/fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND/i.test(msg)) {
    return msg;
  }
  const port = /:(?<port>\d+)(?:$|\/)/.exec(url)?.groups?.port ?? "未知";
  return (
    `${msg}；应用未在 ${url} 监听（端口 ${port} 来自 .env 的 COMFYAPP_PORT → 按检出路径推导 → 兜底）。` +
    `应用在别的端口时加 --url http://127.0.0.1:<端口>；先起应用 pnpm dev。`
  );
}

/** @param {string[]} [argv] @returns {Promise<number>} 进程退出码 */
export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const errors = validateArgs(opts);
  if (errors.length) {
    process.stderr.write(`${errors.join("\n")}\n\n${HELP}`);
    return 2;
  }
  if (opts.status) {
    if (opts.dryRun) {
      process.stdout.write(`${JSON.stringify(buildStatusCall(opts), null, 2)}\n`);
      return 0;
    }
    /** @type {(c:HttpCall)=>Promise<unknown>} */
    const request = async (call) => {
      const res = await fetch(call.url, {
        method: call.method,
        headers: { "content-type": "application/json" },
        ...(call.body ? { body: JSON.stringify(call.body) } : {}),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      return text ? JSON.parse(text) : null;
    };
    try {
      const snapshot = parseSuperjsonEnvelope(await request(buildStatusCall(opts)));
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(snapshot)}\n`);
      } else {
        process.stdout.write(`${formatStatus(snapshot)}\n`);
      }
      return 0;
    } catch (error) {
      process.stderr.write(`agent-status 失败：${describeConnectionFailure(opts.url, error)}\n`);
      return 1;
    }
  }
  if (opts.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        { start: buildStartCall(opts), status: buildStatusCall(opts) },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  /** @type {(c:HttpCall)=>Promise<unknown>} */
  const request = async (call) => {
    const res = await fetch(call.url, {
      method: call.method,
      headers: { "content-type": "application/json" },
      ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return text ? JSON.parse(text) : null;
  };
  const log = (/** @type {string} */ line) => process.stdout.write(`${line}\n`);
  try {
    const { snapshot, timedOut, polls } = await driveFilmRun(opts, {
      request,
      log,
    });
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(snapshot)}\n`);
    } else {
      log(timedOut ? `超时（${polls} 次轮询）` : `结束：${formatStep(snapshot)}`);
    }
    const status = snapshot?.run?.status;
    return status === "failed" || timedOut ? 1 : 0;
  } catch (error) {
    process.stderr.write(`agent-film 失败：${describeConnectionFailure(opts.url, error)}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
