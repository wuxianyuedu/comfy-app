#!/usr/bin/env node
/* sequential-await: 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序 */
// ── agent-film —— 一条命令把「剧本 → 成片」跑到底（Phase 7 · AI 自主执行的对外入口）──
//
// 面向「让编码代理 / 人直接从一句话创意跑到成片」：对一个跑起来的 App（默认本机 dev 端口），
// 通过它的 tRPC `run` 端点发起一次自主执行（`run.start`，默认全自动），再轮询 `run.status`
// 直到终态；跑到审批停点 / 暂停时按退码区分并打印「下一步命令」，控制动词
//（--pause / --resume / --approve / --cancel）与界面操纵台写同一份 run。
//
// 引擎在服务端 fire-and-forget 推进（`advanceRunLoop`，见 src/server/agent/run-engine.ts）；
// 本 CLI 只负责「发起 + 观察 + 控制」，不碰 server-only、不在本机跑模型 —— 真模型/ComfyUI 由目标 App 承担。
//
// 纯逻辑（参数解析 / 调用构造 / 回包解析 / 展示与退码）拆在 agent-film-lib.mjs（同目录）；
// 真实网络只在 main() 里发生，`--dry-run` 只打印将要发出的请求。
// `--json` 下 stdout 恒为单一 JSON 文档：结果走 data、过程行改走 stderr、失败也是一份信封（见 createIo）。

import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import {
  buildControlCall,
  buildStartCall,
  buildStatusCall,
  controlVerbOf,
  defaultBaseUrl,
  EXIT_CODES,
  formatStatus,
  formatStep,
  nextCommandHint,
  parseArgs,
  parseSuperjsonEnvelope,
  resolveOutcome,
  validateArgs,
} from "./agent-film-lib.mjs";
import { buildReviewCall, reviewActionOf } from "./agent-film-review-lib.mjs";
import {
  buildCreateSessionCall,
  buildDeleteProjectCall,
  buildListProjectsCall,
  formatProjectList,
  parseCreateSessionResult,
  parseDeleteProjectResult,
  parseProjectList,
} from "./agent-film-project.mjs";
import {
  attributeRunPrecondition,
  classifyFailure,
  HttpFailure,
  jsonFailure,
  jsonSuccess,
} from "./agent-film-http-lib.mjs";
import {
  buildSchemaStatusCall,
  formatSchemaBlockJson,
  SCHEMA_BLOCK_EXIT_CODE,
  schemaPreflightBlock,
} from "./schema-preflight-lib.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

/** 纯逻辑层（参数 / 调用 / 解析 / 展示 / 退码）拆在 agent-film-lib.mjs，类型同源转发。 */
/** @typedef {import("./agent-film-lib.mjs").RunSnapshot} RunSnapshot */
/** @typedef {import("./agent-film-lib.mjs").FilmCliOpts} FilmCliOpts */
/** @typedef {import("./agent-film-lib.mjs").HttpCall} HttpCall */
/** @typedef {import("./agent-film-http-lib.mjs").CliFailure} CliFailure */

/**
 * 发起 / 控制 + 轮询的可注入执行：deps.request 发一次 HttpCall、doSleep 可注入（离线单测不发真网络）。
 * 行为按 opts 里的动词分流：approve / resume 先发控制再继续观察；pause / cancel 发完即回（终态已定）；
 * 其余走 start 发起。轮询中遇到 awaiting_approval 且给了 --auto-approve 时自动批准并继续观察。
 * @param {FilmCliOpts} opts
 * @param {{ request:(c:HttpCall)=>Promise<unknown>; doSleep?:(ms:number)=>Promise<void>; log?:(s:string)=>void }} deps
 * @returns {Promise<{ snapshot:RunSnapshot; timedOut:boolean; polls:number }>}
 */
export async function driveFilmRun(opts, deps) {
  const { request, doSleep = (/** @type {number} */ ms) => sleep(ms), log = () => {} } = deps;
  /** 已打印过的日志时间戳，避免每次轮询重复输出。 */
  const seen = new Set();
  /** 打印 snapshot.run.log 里新增的执行日志条目（引擎每步一条；run.log 缺失时安全跳过）。 */
  /** @param {any} snap 快照对象 */
  const flushLog = (snap) => {
    for (const step of snap?.run?.log ?? []) {
      if (!step || seen.has(step.ts)) {
        continue;
      }
      seen.add(step.ts);
      log(`  ${step.ok ? "✓" : "✗"} [${step.kind}] ${step.detail}`);
    }
  };
  const verb = controlVerbOf(opts);
  /** @type {RunSnapshot} */
  let snapshot;
  if (verb === null) {
    snapshot = parseSuperjsonEnvelope(await request(buildStartCall(opts)));
    log(formatStep(snapshot));
    flushLog(snapshot);
  } else {
    snapshot = parseSuperjsonEnvelope(await request(buildControlCall(verb, opts)));
    log(`${verb} → ${formatStep(snapshot)}`);
    flushLog(snapshot);
    // pause / cancel 落的就是终态，不再观察；approve / resume 转入 running，继续观察到下一停点或 done。
    if (verb === "pause" || verb === "cancel") {
      return { snapshot, timedOut: false, polls: 0 };
    }
  }
  const deadline = Date.now() + opts.timeoutMs;
  let polls = 0;
  while (
    snapshot?.run?.status === "running" ||
    (opts.autoApprove && snapshot?.run?.status === "awaiting_approval")
  ) {
    if (Date.now() > deadline) {
      return { snapshot, timedOut: true, polls };
    }
    if (snapshot.run.status === "awaiting_approval" && opts.autoApprove) {
      log("停点自动批准（--auto-approve）→ 继续观察");
      snapshot = parseSuperjsonEnvelope(await request(buildControlCall("approve", opts)));
      flushLog(snapshot);
      continue;
    }
    await doSleep(opts.pollMs);
    polls++;
    snapshot = parseSuperjsonEnvelope(await request(buildStatusCall(opts)));
    flushLog(snapshot);
  }
  return { snapshot, timedOut: false, polls };
}

export const HELP = `用法:
  pnpm agent:film --project <proj_..> --idea "创意" [选项]   # 发起并观察一次自主成片
  pnpm agent:film --project <proj_..> --script-file 剧本.md [选项]  # 直接写剧本（跳过 LLM 扩写）
  pnpm agent:film --project <proj_..> --pause|--resume|--approve|--cancel   # 控制一次在跑的 run
  pnpm agent:status --project <proj_..> [--url <appBase>] [--json]   # 只查询当前 run 状态
  pnpm agent:film --list-projects [--url <appBase>]                  # 列出界面项目列表里的全部项目
  pnpm agent:film --new "一句话创意" [--url <appBase>]               # 自建项目后立即发起成片
  pnpm agent:film --delete-project <proj_..> [--url <appBase>]       # 删除项目及其绑定会话 / 产物（不可恢复）
  评审/重出（需 --session <sessionId>，走应用内同一执行器）:
  --review-script | --revise-script
  --script-revisions                   列出剧本历史版本（读 workshop.scriptRevisions）
  --restore-script-revision <versionId> 回退到指定历史版本（当前版先留档，旧判定作废）
  --review-shot <shotId> | --review-shot-image <shotId> | --review-character <characterId>
  --autoselect-shot <shotId> --task-ids <id1,id2,...>
  --regenerate-shot <shotId> --mode gacha|reprompt [--new-prompt "..."]
  选项:
  --episode <episodeId> 把项目挂到某一集（--new 经 create_session，否则经 run.start）
  --visual-bible-file <md> 视觉圣经文件（并入逐镜提示词）  --negative-extra "…" 额外负面提示词
  --style <slug> 风格锚  --skill <slug> Skill 阶段策略（提示词 / 负向词 / 阈值 / 张数）
  --size "16:9"（W:H，两边 1~3 位正整数） --clarity 2k（1k|2k|4k|1M|2M|4M，不分大小写） 画幅与像素档  --fps 24 帧率
  --script-file <md> 直接写入剧本（跳过 LLM 扩写；--idea 仍可作执行目标，上限 500 字符）
  --image-workflow <id> 逐镜生图  --video-workflow <id> 出片视频工作流
  --approval auto|stage|shot (默认 auto)  --auto-review 生图后自动评审、不合格抽卡重出
  --auto-approve 审批停点自动批准并继续观察（默认停在停点、退码 10）
  --url <appBase> (默认 ${defaultBaseUrl()}，来自 .env 的 COMFYAPP_PORT → 按检出路径推导 → 兜底)
  --poll <ms> (默认3000，正整数)  --timeout <ms> (默认1800000，正整数)  --dry-run  --json  --status  --list-projects  --new "<创意>"  --delete-project <proj_..>
  --help (或 -h) 打印本帮助
  注: --idea 服务端上限 500 字符（本地先校验并给可读错误）
未知旗标 / 缺值 / 非法取值（--approval、--poll、--timeout、--size、--clarity、--mode 等）一律退 2，
      不静默沿用默认值；未知旗标会提示最接近的旗标。
  退出码: 0=done  1=failed  2=用法错误  3=超时  10=awaiting_approval  11=paused  12=cancelled
          13=schema_stale（库结构未就绪，需人工同步）
  --json 下 stdout 恒为单一 JSON 文档，过程行与运行日志改走 stderr：
    成功 {ok:true, outcome, ...快照字段}（outcome 取 done / failed / timeout / awaiting_approval / paused / cancelled / schema_stale / schema_not_ready / unknown）
    失败 {ok:false, outcome:"failed"|"usage"|"schema_stale"|"schema_not_ready", error:{code,message}, errors?:[每条用法错误]}（退码照上表，不变）
    --list-projects → {ok:true, projects:[{id,name,updatedAt}]}；--new 建出的项目 / 会话 id 进最终文档
    （createdProjectId / sessionId）；评审动作 → {ok:true, result}；--json --help → {ok:true, help}
    --dry-run 打印将发出的请求（本身即一份 JSON 文档，不带 ok / outcome）
`;

/**
 * 把文件类入参读进 opts（视觉圣经 / 剧本），返回可读错误列表。
 * 读取放在主文件（纯逻辑层不发 IO）：读不到或空文件都按用法错返回，不等 tRPC 报错。
 * @param {FilmCliOpts} opts @returns {string[]}
 */
export function loadInputFiles(opts) {
  return readInputFileErrors(opts).map((failure) => failure.message);
}

/**
 * 同 loadInputFiles，但每条错误带 code（`--json` 失败信封的 error.code）：
 * 读不到 = FILE_UNREADABLE，空文件 = FILE_EMPTY。
 * @param {FilmCliOpts} opts @returns {CliFailure[]} */
function readInputFileErrors(opts) {
  /**
   * @param {string} label 文件种类（视觉圣经 / 剧本）
   * @param {string} file 路径；空串 = 没给这个旗标
   * @param {(text: string) => void} apply 读到的正文落回 opts
   * @returns {CliFailure[]}
   */
  const read = (label, file, apply) => {
    if (file === "") {
      return [];
    }
    try {
      const text = readFileSync(file, "utf8");
      if (text.trim() === "") {
        return [{ code: "FILE_EMPTY", message: `${label}文件为空：${file}` }];
      }
      apply(text);
      return [];
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return [{ code: "FILE_UNREADABLE", message: `读不到${label}文件 ${file}：${reason}` }];
    }
  };
  return [
    ...read("视觉圣经", opts.visualBibleFile, (text) => {
      opts.visualBible = text;
    }),
    ...read("剧本", opts.scriptFile, (text) => {
      opts.scriptMarkdown = text;
    }),
  ];
}

/**
 * 进程侧依赖，全部可注入：离线单测用假 fetch 与内存流驱动整条 main，不发真网络、不写真进程流。
 * @typedef {{
 *   fetch?: (url: string, init: RequestInit) => Promise<Response>;
 *   stdout?: (chunk: string) => void;
 *   stderr?: (chunk: string) => void;
 * }} MainDeps
 */

/**
 * 出口三件套：`raw` 原样写 stdout（HELP / dry-run）；`data` 是结果（JSON 模式恒为单一 JSON 文档）；
 * `progress` 是过程行（JSON 模式让出 stdout、改走 stderr）；`fail` 是人读的失败文本（JSON 模式下失败
 * 已经由 `data` 以信封给出，不再往 stderr 重复一遍）。
 * @typedef {{
 *   raw: (text: string) => void;
 *   data: (text: string) => void;
 *   progress: (line: string) => void;
 *   fail: (text: string) => void;
 * }} CliIo
 */

/** @param {MainDeps} deps @param {boolean} json @returns {CliIo} */
function createIo(deps, json) {
  const out = deps.stdout ?? ((/** @type {string} */ chunk) => writeStdout(chunk));
  const err = deps.stderr ?? ((/** @type {string} */ chunk) => process.stderr.write(chunk));
  return {
    raw: out,
    data: (text) => {
      out(`${text}\n`);
    },
    progress: (line) => {
      (json ? err : out)(`${line}\n`);
    },
    fail: (text) => {
      if (!json) {
        err(`${text}\n`);
      }
    },
  };
}

/**
 * 全模式共用的一次 HTTP 调用：superjson / MCP 的体原样发出去；非 2xx 带状态码抛 HttpFailure
 * （失败归因读状态码，不解析报错文本）。
 * @param {NonNullable<MainDeps["fetch"]>} fetchImpl @returns {(call: HttpCall) => Promise<unknown>} */
function createRequest(fetchImpl) {
  return async (call) => {
    const res = await fetchImpl(call.url, {
      method: call.method,
      headers: { "content-type": "application/json" },
      ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new HttpFailure(res.status, text);
    }
    return text ? JSON.parse(text) : null;
  };
}

/** @param {string[]} [argv] @param {MainDeps} [deps] @returns {Promise<number>} 进程退出码 */
export async function main(argv = scriptArgs(), deps = {}) {
  const opts = parseArgs(argv);
  const io = createIo(deps, opts.json);
  if (opts.help) {
    if (opts.json) {
      io.data(JSON.stringify({ ok: true, help: HELP }));
    } else {
      io.raw(HELP);
    }
    return EXIT_CODES.done;
  }
  const usageFailures = [
    ...readInputFileErrors(opts),
    ...validateArgs(opts).map((message) => ({ code: "USAGE", message })),
  ];
  if (usageFailures.length > 0) {
    io.fail(`${usageFailures.map((failure) => failure.message).join("\n")}\n\n${HELP}`);
    if (opts.json) {
      io.data(JSON.stringify(jsonFailure(usageFailures)));
    }
    return EXIT_CODES.usage;
  }

  const request = createRequest(deps.fetch ?? ((url, init) => fetch(url, init)));
  /**
   * 失败出口（退码 1）。`precondition` 为真说明这次失败来自 run.* 调用：回 412 时补查一次项目列表，
   * 区分「项目不存在」与「还没有生产数据」。
   * @param {unknown} error @param {string} label @param {boolean} [precondition]
   * @returns {Promise<number>} */
  const fail = async (error, label, precondition = false) => {
    const failure =
      precondition && error instanceof HttpFailure && error.status === 412
        ? await attributeRunPrecondition(error, request, opts)
        : classifyFailure(opts.url, error);
    io.fail(`${label} 失败：${failure.message}\n`);
    if (opts.json) {
      io.data(JSON.stringify(jsonFailure([failure])));
    }
    return EXIT_CODES.failed;
  };

  /* 列项目：直接读项目路由的 list 过程（界面项目列表的同一份行），不带写副作用。 */
  if (opts.listProjects) {
    if (opts.dryRun) {
      io.raw(`${JSON.stringify(buildListProjectsCall(opts), null, 2)}\n`);
      return EXIT_CODES.done;
    }
    try {
      const payload = await request(buildListProjectsCall(opts));
      if (opts.json) {
        io.data(JSON.stringify({ ok: true, projects: parseProjectList(payload) }));
      } else {
        const lines = formatProjectList(payload);
        io.raw(lines === "" ? "" : `${lines}\n`);
      }
      return EXIT_CODES.done;
    } catch (error) {
      return fail(error, "agent-list-projects");
    }
  }

  /* 发起前预检：只读 GET /api/schema。库结构 stale / missing / syncing 时立即以
   * 明确退码 13 退出（--new 也要在 create_session 前挡住，避免先建出孤儿项目）。 */
  const startsRunNow =
    reviewActionOf(opts) === null &&
    controlVerbOf(opts) === null &&
    !opts.status &&
    !opts.deleteProject;
  if (!opts.dryRun && startsRunNow) {
    try {
      const schemaStatus = await request(buildSchemaStatusCall(opts));
      const blocked = schemaPreflightBlock(schemaStatus);
      if (blocked) {
        if (opts.json) {
          io.data(formatSchemaBlockJson(schemaStatus).trimEnd());
          io.progress(blocked);
        } else {
          io.fail(`${blocked}\n`);
        }
        return SCHEMA_BLOCK_EXIT_CODE;
      }
    } catch (error) {
      return fail(error, "agent-schema-preflight");
    }
  }

  /* 自建项目：先经应用内 MCP 建会话拿到真实 projectId，再落到下面的 run 主流程。
   * 与「MCP → CLI 交接」同一口径，不为 CLI 另立第二套建项目逻辑。 */
  /** `--new` 建出的项目 / 会话：JSON 模式进最终信封，人读模式打一行过渡语。
   * @type {{ sessionId: string; projectId: string } | null} */
  let created = null;
  if (opts.newProject) {
    /* --new 的创意同时是 run 的 goal；没另给 --idea 时就拿它当 goal。 */
    opts.idea = opts.idea || opts.newProject;
    if (opts.dryRun) {
      io.raw(
        `${JSON.stringify(
          {
            createSession: buildCreateSessionCall(opts),
            start: buildStartCall({ ...opts, project: "<回包 projectId>" }),
            status: buildStatusCall({ ...opts, project: "<回包 projectId>" }),
          },
          null,
          2,
        )}\n`,
      );
      return EXIT_CODES.done;
    }
    try {
      created = parseCreateSessionResult(await request(buildCreateSessionCall(opts)));
      opts.project = created.projectId;
      io.progress(`已建项目 ${created.projectId}（会话 ${created.sessionId}），开始成片：`);
    } catch (error) {
      return fail(error, "agent-film");
    }
  }

  /* 删项目：直接走应用内 MCP 的 workshop_delete_project（与 tRPC project.delete 同一份级联清理）。 */
  if (opts.deleteProject) {
    const call = buildDeleteProjectCall(opts);
    if (opts.dryRun) {
      io.raw(`${JSON.stringify(call, null, 2)}\n`);
      return EXIT_CODES.done;
    }
    try {
      const result = parseDeleteProjectResult(await request(call));
      if (!result.deleted) {
        const message = `项目不存在或未删除：${opts.deleteProject}`;
        io.fail(`${message}\n`);
        if (opts.json) {
          io.data(JSON.stringify(jsonFailure([{ code: "DELETE_FAILED", message }])));
        }
        return EXIT_CODES.failed;
      }
      if (opts.json) {
        io.data(JSON.stringify({ ...result, ok: true, outcome: "done" }));
      } else {
        io.raw(`已删除项目 ${result.projectId || opts.deleteProject}\n`);
      }
      return EXIT_CODES.done;
    } catch (error) {
      return fail(error, "agent-delete-project");
    }
  }

  const reviewAction = reviewActionOf(opts);
  if (reviewAction !== null && reviewAction !== "__many__") {
    const call = buildReviewCall(opts);
    if (opts.dryRun) {
      io.raw(`${JSON.stringify(call, null, 2)}\n`);
      return EXIT_CODES.done;
    }
    try {
      const result = parseSuperjsonEnvelope(await request(call));
      io.data(JSON.stringify(opts.json ? { ok: true, result } : result, null, 2));
      return EXIT_CODES.done;
    } catch (error) {
      return fail(error, "agent-review");
    }
  }

  if (opts.status) {
    if (opts.dryRun) {
      io.raw(`${JSON.stringify(buildStatusCall(opts), null, 2)}\n`);
      return EXIT_CODES.done;
    }
    try {
      const snapshot = parseSuperjsonEnvelope(await request(buildStatusCall(opts)));
      if (opts.json) {
        io.data(JSON.stringify(jsonSuccess(snapshot, resolveOutcome(snapshot, false).outcome)));
      } else {
        io.data(formatStatus(snapshot));
      }
      return EXIT_CODES.done;
    } catch (error) {
      return fail(error, "agent-status", true);
    }
  }

  const verb = controlVerbOf(opts);
  if (verb !== null && opts.dryRun) {
    io.raw(`${JSON.stringify(buildControlCall(verb, opts), null, 2)}\n`);
    return EXIT_CODES.done;
  }
  if (opts.dryRun) {
    io.raw(
      `${JSON.stringify({ start: buildStartCall(opts), status: buildStatusCall(opts) }, null, 2)}\n`,
    );
    return EXIT_CODES.done;
  }
  /** @param {string} line 过程行 */
  const log = (line) => {
    io.progress(line);
  };
  try {
    const { snapshot, timedOut, polls } = await driveFilmRun(opts, { request, log });
    const { outcome, code } = resolveOutcome(snapshot, timedOut);
    if (opts.json) {
      const createdFields =
        created === null
          ? {}
          : { createdProjectId: created.projectId, sessionId: created.sessionId };
      io.data(JSON.stringify(jsonSuccess(snapshot, outcome, createdFields)));
    } else {
      log(timedOut ? `超时（${polls} 次轮询）` : `结束：${formatStep(snapshot)}`);
      const hint = nextCommandHint(snapshot, opts.project);
      if (hint) {
        log(hint);
      }
    }
    return code;
  } catch (error) {
    return fail(error, "agent-film", true);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
