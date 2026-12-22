// ── agent-film 的纯逻辑层（随包 CLI 拆出：参数解析 / 调用构造 / 回包解析 / 展示与退码）──
//
// 从 agent-film.mjs 拆出（文件长度硬闸 §12.6 R5）：纯函数零进程副作用，不发网络、
// 不碰 process（main 在主文件），离线单测直测这里。import 的 app-port.mjs 与主文件同目录。
// @ts-nocheck -- 对外 CLI 逻辑层：读 tRPC 回包（形状由服务端路由决定）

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
 *   url:string; project:string; sessionId:string; idea:string; imageWorkflowId:string; videoWorkflowId:string;
 *   approval:Approval; autoReview:boolean; autoApprove:boolean;
 *   pause:boolean; resume:boolean; approve:boolean; cancel:boolean;
 *   pollMs:number; timeoutMs:number; dryRun:boolean; json:boolean;
 *   status:boolean; listProjects:boolean; newProject:string;
 *   reviewScript:boolean; reviseScript:boolean; reviewShot:string; reviewShotImage:string; reviewCharacter:string;
 *   autoselectShot:string; taskIds:string[]; regenerateShot:string; regenMode:"gacha"|"reprompt"; newPrompt:string;
 *   help?:boolean; unknown?:string[];
 * }} FilmCliOpts
 * @typedef {{ method:"POST"|"GET"; url:string; body?:Record<string,unknown> }} HttpCall
 * 后端回包是**运行时数据**（tRPC `run.status`），缺字段、`log` 不是数组都发生过，
 * 所以整份按可缺声明：读的时候才需要 `?.`，标成必填会把这层防御判成多余条件。
 * RunState / RunSnapshot 两个形状也在本文件（展示与解析共用一份回包形状声明）。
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
    sessionId: "",
    idea: "",
    imageWorkflowId: "",
    videoWorkflowId: "",
    approval: "auto",
    autoReview: false,
    autoApprove: false,
    pause: false,
    resume: false,
    approve: false,
    cancel: false,
    pollMs: 3000,
    timeoutMs: 30 * 60 * 1000,
    dryRun: false,
    json: false,
    status: false,
    listProjects: false,
    newProject: "",
    reviewScript: false,
    reviseScript: false,
    reviewShot: "",
    reviewShotImage: "",
    reviewCharacter: "",
    autoselectShot: "",
    taskIds: [],
    regenerateShot: "",
    regenMode: "gacha",
    newPrompt: "",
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
      case "--auto-approve": {
        opts.autoApprove = true;
        break;
      }
      case "--pause": {
        opts.pause = true;
        break;
      }
      case "--resume": {
        opts.resume = true;
        break;
      }
      case "--approve": {
        opts.approve = true;
        break;
      }
      case "--cancel": {
        opts.cancel = true;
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
      case "--list-projects": {
        opts.listProjects = true;
        break;
      }
      case "--new": {
        opts.newProject = next();
        break;
      }
      case "--session": {
        opts.sessionId = next();
        break;
      }
      case "--review-script": {
        opts.reviewScript = true;
        break;
      }
      case "--revise-script": {
        opts.reviseScript = true;
        break;
      }
      case "--review-shot": {
        opts.reviewShot = next();
        break;
      }
      case "--review-shot-image": {
        opts.reviewShotImage = next();
        break;
      }
      case "--review-character": {
        opts.reviewCharacter = next();
        break;
      }
      case "--autoselect-shot": {
        opts.autoselectShot = next();
        break;
      }
      case "--task-ids": {
        opts.taskIds = next()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      }
      case "--regenerate-shot": {
        opts.regenerateShot = next();
        break;
      }
      case "--mode": {
        const v = next();
        opts.regenMode = v === "reprompt" ? "reprompt" : "gacha";
        break;
      }
      case "--new-prompt": {
        opts.newPrompt = next();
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
/** run 控制面四动词：一次调用只给一个，且与 --idea / --status 互斥。 */
export const CONTROL_VERBS = /** @type {const} */ (["pause", "resume", "approve", "cancel"]);

/** 评审/重出类动作（一次只给一个，需要 --session）。 */
export function reviewActionOf(opts) {
  /** @type {Array<[string, boolean|string]>} */
  const given = [];
  if (opts.reviewScript) given.push(["review-script", true]);
  if (opts.reviseScript) given.push(["revise-script", true]);
  if (opts.reviewShot) given.push(["review-shot", opts.reviewShot]);
  if (opts.reviewShotImage) given.push(["review-shot-image", opts.reviewShotImage]);
  if (opts.reviewCharacter) given.push(["review-character", opts.reviewCharacter]);
  if (opts.autoselectShot) given.push(["autoselect-shot", opts.autoselectShot]);
  if (opts.regenerateShot) given.push(["regenerate-shot", opts.regenerateShot]);
  return given.length === 1 ? given[0][0] : given.length === 0 ? null : "__many__";
}
/** @param {FilmCliOpts} opts @returns {"pause"|"resume"|"approve"|"cancel"|null} 命中的控制动词（多给=null，由 validateArgs 报错） */
export function controlVerbOf(opts) {
  const given = CONTROL_VERBS.filter((v) => opts[v]);
  return given.length === 1 ? given[0] : null;
}
/** @param {FilmCliOpts} opts @returns {string[]} 错误信息（空=通过） */
export function validateArgs(opts) {
  const errors = [];
  const verbs = CONTROL_VERBS.filter((v) => opts[v]);
  const reviewAction = reviewActionOf(opts);
  if (verbs.length > 1) {
    errors.push(
      `--pause / --resume / --approve / --cancel 一次只能给一个（给了 ${verbs.join(" ")}）`,
    );
  }
  if (reviewAction === "__many__") {
    errors.push("评审/重出动作一次只能给一个");
  }
  const hasReview = reviewAction !== null && reviewAction !== "__many__";
  const modes =
    Number(opts.listProjects) +
    Number(opts.newProject !== "") +
    Number(opts.status) +
    Number(verbs.length === 1) +
    Number(hasReview);
  if (modes > 1) {
    errors.push(
      "一次只能用一种模式：--list-projects / --new / --status / 控制动词 / 评审动作 / 发起",
    );
    return errors;
  }
  if (opts.listProjects) {
    return errors;
  }
  if (opts.newProject) {
    if (opts.project) {
      errors.push("--new 自己建项目，不要再给 --project");
    }
    return errors;
  }
  if (hasReview) {
    if (!opts.sessionId) {
      errors.push("评审/重出动作需要 --session <sessionId>");
    }
    if (reviewAction === "autoselect-shot" && opts.taskIds.length < 2) {
      errors.push("--autoselect-shot 需要 --task-ids <id1,id2,...>（2~4 个）");
    }
    return errors;
  }
  if (!opts.project) {
    errors.push('缺少 --project <proj_..>（或给 --new "创意" 自建项目）');
  }
  if (verbs.length === 1 && opts.idea) {
    errors.push(`--${verbs[0]} 是控制动作，与 --idea（发起）互斥`);
  }
  if (verbs.length === 1 && opts.status) {
    errors.push(`--${verbs[0]} 是控制动作，与 --status（只查询）互斥`);
  }
  if (!opts.status && verbs.length === 0 && !opts.idea) {
    errors.push('缺少 --idea "<一句话创意>"（或给 --status / 控制动词 / --new）');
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
/**
 * 控制动词的调用（run.pause / resume / approve / cancel，body 形状与 start 同一条）。
 * @param {"pause"|"resume"|"approve"|"cancel"} verb @param {Pick<FilmCliOpts,"url"|"project">} opts @returns {HttpCall}
 */
export function buildControlCall(verb, opts) {
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/run.${verb}`,
    body: { json: { projectId: opts.project } },
  };
}

/** 评审/重出动作的 tRPC 调用（走 workshop.*，与 MCP 同一执行器）。 */
export function buildReviewCall(opts) {
  const base = opts.url.replace(/\/$/, "");
  const action = reviewActionOf(opts);
  /** @type {Record<string, unknown>} */
  let json = { sessionId: opts.sessionId };
  let proc = "";
  switch (action) {
    case "review-script": {
      proc = "workshop.reviewScript";
      break;
    }
    case "revise-script": {
      proc = "workshop.reviseScript";
      break;
    }
    case "review-shot": {
      proc = "workshop.reviewShot";
      json = { sessionId: opts.sessionId, shotId: opts.reviewShot };
      break;
    }
    case "review-shot-image": {
      proc = "workshop.reviewShotImage";
      json = { sessionId: opts.sessionId, shotId: opts.reviewShotImage };
      break;
    }
    case "review-character": {
      proc = "workshop.reviewCharacter";
      json = { sessionId: opts.sessionId, characterId: opts.reviewCharacter };
      break;
    }
    case "autoselect-shot": {
      proc = "workshop.autoselectShot";
      json = { sessionId: opts.sessionId, shotId: opts.autoselectShot, taskIds: opts.taskIds };
      break;
    }
    case "regenerate-shot": {
      proc = "workshop.regenerateShot";
      json = {
        sessionId: opts.sessionId,
        shotId: opts.regenerateShot,
        mode: opts.regenMode,
        ...(opts.newPrompt ? { newPrompt: opts.newPrompt } : {}),
      };
      break;
    }
    default: {
      throw new Error(`未知评审动作：${String(action)}`);
    }
  }
  return { method: "POST", url: `${base}/api/trpc/${proc}`, body: { json } };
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

/** @param {RunSnapshot["action"]} action @returns {string} */
function describeAction(action) {
  switch (action?.kind) {
    case "generate_script": {
      return "生成剧本";
    }
    case "revise_script": {
      return "按评审意见改剧本";
    }
    case "review_script": {
      return "评审剧本";
    }
    case "extract_characters": {
      return "提取角色";
    }
    case "redo_character": {
      return "重出角色卡";
    }
    case "render_character_refs": {
      return "渲染角色定妆参考";
    }
    case "render_character_three_views": {
      return "渲染角色三视图";
    }
    case "plan_storyboard": {
      return "规划分镜";
    }
    case "render_images": {
      return `逐镜生图(${action.shotIds?.length ?? 0})`;
    }
    case "review_shots": {
      return `评审镜头(${action.shotIds?.length ?? 0})`;
    }
    case "render_videos": {
      return `逐镜生视频(${action.shotIds?.length ?? 0})`;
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

/**
 * 退码表（写进 HELP 与文档）：0=done；1=failed / 未知状态；2=用法错误；3=超时；
 * 10=awaiting_approval；11=paused；12=cancelled。「非失败但未完成」用独立码，
 * 外层脚本拿 0 当「成片完成」才不会把停在停点的 run 误读成成功。
 */
export const EXIT_CODES = Object.freeze({
  done: 0,
  failed: 1,
  usage: 2,
  timeout: 3,
  awaiting_approval: 10,
  paused: 11,
  cancelled: 12,
});

/** 终态读数：`--json` 输出始终带 `outcome`，非 JSON 模式用它挑下一步提示。 @param {RunSnapshot} snapshot @param {boolean} timedOut @returns {{code:number; outcome:string}} */
export function resolveOutcome(snapshot, timedOut) {
  if (timedOut) {
    return { code: EXIT_CODES.timeout, outcome: "timeout" };
  }
  const status = snapshot?.run?.status ?? "unknown";
  switch (status) {
    case "done":
    case "failed":
    case "awaiting_approval":
    case "paused":
    case "cancelled": {
      return { code: EXIT_CODES[status], outcome: status };
    }
    default: {
      return { code: EXIT_CODES.failed, outcome: "unknown" };
    }
  }
}

/** 停点时打印「下一步该跑的命令」；非停点态返回 null。 @param {RunSnapshot} snapshot @param {string} project @returns {string|null} */
export function nextCommandHint(snapshot, project) {
  const status = snapshot?.run?.status;
  if (status === "awaiting_approval") {
    return `批准并继续：pnpm agent:film --project ${project} --approve（或自动批准：加 --auto-approve 重新发起观察）`;
  }
  if (status === "paused") {
    return `继续：pnpm agent:film --project ${project} --resume`;
  }
  return null;
}
