// ── agent:codefilm 的纯逻辑层（参数解析 / 调用构造 / 展示与退码）──
// 与 agent-film 同一套 CLI 约定：只经 HTTP 调运行中的应用 tRPC 机器面，
// 不碰 server-only、不在本机跑 Blender / ffmpeg。

import { defaultBaseUrl, parseSuperjsonEnvelope } from "./agent-film-lib.mjs";

export { parseSuperjsonEnvelope };

/** @typedef {{
 *   command: string; url: string; contractFile: string; scriptFile: string; title: string; tone: string;
 *   targetShots?: number; projectId: string; filmId: string; renderId: string;
 *   wait: boolean; waitSeconds?: number; timeoutMs: number; json: boolean; dryRun: boolean; help: boolean;
 *   unknown: string[];
 * }} CodeFilmCliOpts
 */
/** @typedef {{ shotId?: string; renderId?: string; status?: string; adopted?: boolean; fallback?: boolean; adoptedAt?: string | null; finishedAt?: string | null; outputUrl?: string | null }} CodeFilmShot */
/** @typedef {{
 *   ok?: boolean; outcome?: string; filmId?: string; title?: string; finalVideo?: string | null;
 *   path?: string | null; error?: string | null; pending?: boolean; timedOut?: boolean; shots?: CodeFilmShot[];
 *   code?: string; issues?: Array<{message:string; path:string}>; cancelled?: boolean; cancelledRenderIds?: string[];
 *   contract?: unknown; version?: number; updatedAt?: string;
 * }} CodeFilmPayload
 */

/** @param {unknown} raw @returns {CodeFilmPayload} */
export function parseCodeFilmPayload(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return /** @type {CodeFilmPayload} */ (raw);
}

/** @param {string[]} argv @returns {CodeFilmCliOpts} */
export function parseCodeFilmArgs(argv) {
  /** @type {CodeFilmCliOpts} */
  const opts = {
    command: "",
    url: defaultBaseUrl(),
    contractFile: "",
    scriptFile: "",
    title: "",
    tone: "",
    targetShots: undefined,
    projectId: "",
    filmId: "",
    renderId: "",
    wait: false,
    waitSeconds: undefined,
    timeoutMs: 30 * 60 * 1000,
    json: false,
    dryRun: false,
    help: false,
    unknown: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const next = () => argv[++i] ?? "";
    if (!a.startsWith("-") && opts.command === "") {
      opts.command = a;
      continue;
    }
    switch (a) {
      case "--url": {
        opts.url = next();
        break;
      }
      case "--contract-file": {
        opts.contractFile = next();
        break;
      }
      case "--script-file": {
        opts.scriptFile = next();
        break;
      }
      case "--title": {
        opts.title = next();
        break;
      }
      case "--tone": {
        opts.tone = next();
        break;
      }
      case "--target-shots": {
        const value = Number(next());
        opts.targetShots = Number.isInteger(value) && value > 0 ? value : undefined;
        break;
      }
      case "--project": {
        opts.projectId = next();
        break;
      }
      case "--film": {
        opts.filmId = next();
        break;
      }
      case "--render": {
        opts.renderId = next();
        break;
      }
      case "--wait": {
        opts.wait = true;
        break;
      }
      case "--wait-seconds": {
        const value = Number(next());
        opts.waitSeconds = Number.isFinite(value) ? value : undefined;
        break;
      }
      case "--timeout": {
        const value = Number(next());
        opts.timeoutMs = Number.isFinite(value) && value > 0 ? value : opts.timeoutMs;
        break;
      }
      case "--json": {
        opts.json = true;
        break;
      }
      case "--dry-run": {
        opts.dryRun = true;
        break;
      }
      case "--help":
      case "-h": {
        opts.help = true;
        break;
      }
      default: {
        opts.unknown.push(a);
      }
    }
  }
  return opts;
}

const COMMANDS = new Set(["start", "status", "validate", "generate", "cancel", "result"]);

/** @param {CodeFilmCliOpts} opts @returns {string[]} */
export function validateCodeFilmArgs(opts) {
  /** @type {string[]} */
  const errors = [];
  if (opts.help) {
    return errors;
  }
  if (opts.unknown.length > 0) {
    errors.push(`未知参数：${opts.unknown.join(" ")}`);
  }
  if (!COMMANDS.has(opts.command)) {
    errors.push(
      "缺少子命令：start / status / validate / generate / cancel / result（合同校验 / 生成 / 渲染 / 查进度 / 取消 / 取成片）",
    );
  }
  if (opts.waitSeconds !== undefined) {
    if (!Number.isInteger(opts.waitSeconds) || opts.waitSeconds < 1 || opts.waitSeconds > 60) {
      errors.push("--wait-seconds 必须是 1–60 的整数");
    }
  }
  if (opts.command === "start" && opts.contractFile === "" && opts.filmId === "") {
    errors.push("codefilm:start 需要 --contract-file <json> 或 --film <filmId>");
  }
  if (opts.command === "status" && opts.filmId === "") {
    errors.push("codefilm:status 需要 --film <filmId>");
  }
  if (opts.command === "validate" && opts.contractFile === "") {
    errors.push("codefilm:validate 需要 --contract-file <json>");
  }
  if (opts.command === "generate" && opts.scriptFile === "") {
    errors.push("codefilm:generate 需要 --script-file <剧本文件>");
  }
  if (opts.command === "cancel" && opts.filmId === "" && opts.renderId === "") {
    errors.push("codefilm:cancel 需要 --film <filmId> 或 --render <renderId>");
  }
  if (opts.command === "cancel" && opts.filmId !== "" && opts.renderId !== "") {
    errors.push("codefilm:cancel 的 --film 与 --render 只能二选一");
  }
  if (opts.command === "result" && opts.filmId === "") {
    errors.push("codefilm:result 需要 --film <filmId>");
  }
  if (opts.command === "generate" && opts.targetShots !== undefined) {
    if (!Number.isInteger(opts.targetShots) || opts.targetShots < 1) {
      errors.push("--target-shots 必须是正整数");
    }
  }
  return errors;
}

/** @param {CodeFilmCliOpts} opts @param {unknown} contract @returns {{method:"POST";url:string;body:{json:Record<string,unknown>}}} */
export function buildCodeFilmStartCall(opts, contract) {
  /** @type {Record<string,unknown>} */
  const json = { contract };
  if (opts.filmId) {
    json.filmId = opts.filmId;
  }
  if (opts.title) {
    json.title = opts.title;
  }
  if (opts.projectId) {
    json.projectId = opts.projectId;
  }
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.startRender`,
    body: { json },
  };
}

/** @param {CodeFilmCliOpts} opts @param {{waitSeconds?: number}} [waitOverride] @returns {{method:"GET";url:string}} */
export function buildCodeFilmStatusCall(opts, waitOverride) {
  /** @type {Record<string,unknown>} */
  const json = { filmId: opts.filmId };
  if (waitOverride !== undefined) {
    json.wait = true;
    if (waitOverride.waitSeconds !== undefined) {
      json.waitSeconds = waitOverride.waitSeconds;
    }
  } else if (opts.wait === true) {
    json.wait = true;
  } else if (opts.waitSeconds !== undefined) {
    json.waitSeconds = opts.waitSeconds;
  }
  const input = encodeURIComponent(JSON.stringify({ json }));
  return {
    method: "GET",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.renderStatus?input=${input}`,
  };
}

/** @param {CodeFilmCliOpts} opts @param {unknown} contract @returns {{method:"GET";url:string}} */
export function buildCodeFilmValidateCall(opts, contract) {
  const input = encodeURIComponent(JSON.stringify({ json: contract }));
  return {
    method: "GET",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.validate?input=${input}`,
  };
}

/** @param {CodeFilmCliOpts} opts @param {string} scriptMarkdown @returns {{method:"POST";url:string;body:{json:Record<string,unknown>}}} */
export function buildCodeFilmGenerateCall(opts, scriptMarkdown) {
  /** @type {Record<string,unknown>} */
  const json = { scriptMarkdown };
  if (opts.title || opts.tone) {
    json.meta = {
      ...(opts.title ? { title: opts.title } : {}),
      ...(opts.tone ? { tone: opts.tone } : {}),
    };
  }
  if (opts.targetShots !== undefined) {
    json.targetShots = opts.targetShots;
  }
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.generate`,
    body: { json },
  };
}

/** @param {CodeFilmCliOpts} opts @returns {{method:"POST";url:string;body:{json:Record<string,unknown>}}} */
export function buildCodeFilmCancelCall(opts) {
  /** @type {Record<string,unknown>} */
  const json = {};
  if (opts.filmId) {
    json.filmId = opts.filmId;
  }
  if (opts.renderId) {
    json.renderId = opts.renderId;
  }
  return {
    method: "POST",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.cancelFilmRender`,
    body: { json },
  };
}

/** @param {CodeFilmCliOpts} opts @returns {{method:"GET";url:string}} */
export function buildCodeFilmResultCall(opts) {
  const input = encodeURIComponent(JSON.stringify({ json: { filmId: opts.filmId } }));
  return {
    method: "GET",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.filmResult?input=${input}`,
  };
}

/** @param {CodeFilmPayload} result @returns {number} */
export function codeFilmExitCode(result) {
  const outcome = result.outcome ?? (result.ok === true ? "succeeded" : "failed");
  switch (outcome) {
    case "succeeded": {
      return 0;
    }
    case "cancelled": {
      return 12;
    }
    case "pending": {
      return 3;
    }
    default: {
      return 1;
    }
  }
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmStart(result) {
  if (result.ok === false) {
    const err = typeof result.error === "string" && result.error ? result.error : "未知错误";
    return `启动失败 filmId=${result.filmId ?? "?"}：${err}`;
  }
  const shots = Array.isArray(result.shots) ? result.shots : [];
  const handles = shots
    .map((shot) => `${shot.shotId ?? "?"}=${shot.renderId ?? "?"}(${shot.status ?? "?"})`)
    .join(" ");
  return `已启动 filmId=${result.filmId ?? "?"} ${result.title ?? ""} 镜头 ${shots.length}${handles ? `：${handles}` : ""}`;
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmStatus(result) {
  const shots = Array.isArray(result.shots) ? result.shots : [];
  const done = shots.filter((shot) => shot.status === "succeeded").length;
  const head = `outcome=${result.outcome ?? "unknown"} filmId=${result.filmId ?? "?"} 镜头 ${done}/${shots.length}`;
  const video = result.finalVideo ? ` finalVideo=${result.finalVideo}` : "";
  const disk = result.path ? ` path=${result.path}` : "";
  const err = result.error ? ` error=${result.error}` : "";
  const detail = shots
    .map(
      (shot) =>
        `${shot.shotId ?? "?"}=${shot.status ?? "?"}:${shot.renderId ?? "-"}${shot.adopted ? "*" : ""}`,
    )
    .join(" ");
  return `${head}${video}${disk}${err}${detail ? ` | ${detail}` : ""}`;
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmValidate(result) {
  if (result.ok === false) {
    const issues = Array.isArray(result.issues) ? result.issues : [];
    const detail = issues.map((issue) => `${issue.path || "(root)"}: ${issue.message}`).join("; ");
    return `合同校验失败：${result.error ?? "未知错误"}${detail ? ` | ${detail}` : ""}`;
  }
  const issues = Array.isArray(result.issues) ? result.issues : [];
  return issues.length === 0 ? "合同校验通过" : `合同校验通过（${issues.length} 条提示）`;
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmGenerate(result) {
  if (result.ok === false) {
    return `合同生成失败：${result.error ?? "未知错误"}`;
  }
  const contract = result.contract;
  const meta =
    contract && typeof contract === "object" && !Array.isArray(contract)
      ? /** @type {Record<string,unknown>} */ (contract).meta
      : undefined;
  const title =
    meta &&
    typeof meta === "object" &&
    !Array.isArray(meta) &&
    typeof (/** @type {Record<string,unknown>} */ (meta).title) === "string"
      ? /** @type {string} */ (/** @type {Record<string,unknown>} */ (meta).title)
      : "";
  return `合同已生成${title ? `：${title}` : ""}`;
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmCancel(result) {
  if (result.ok === false) {
    return `取消失败：${result.error ?? "未知错误"}`;
  }
  const ids = Array.isArray(result.cancelledRenderIds) ? result.cancelledRenderIds : [];
  return result.cancelled
    ? `已取消 ${ids.length} 个渲染${ids.length ? `：${ids.join(", ")}` : ""}`
    : "没有可取消的进行中渲染";
}

/** @param {CodeFilmPayload} result @returns {string} */
export function formatCodeFilmResult(result) {
  if (result.ok === false) {
    return `获取成片失败：${result.error ?? "未知错误"}`;
  }
  const shots = Array.isArray(result.shots) ? result.shots : [];
  const head = `filmId=${result.filmId ?? "?"} ${result.title ?? ""} 镜头 ${shots.length}`;
  const video = result.finalVideo ? ` finalVideo=${result.finalVideo}` : "";
  const disk = result.path ? ` path=${result.path}` : "";
  const detail = shots
    .map((shot) => {
      const mark = shot.adopted ? "*" : shot.fallback ? "~" : "";
      const at = shot.adoptedAt ? `@${shot.adoptedAt}` : "";
      return `${shot.shotId ?? "?"}=${shot.status ?? "?"}:${shot.renderId ?? "-"}${mark}${at}`;
    })
    .join(" ");
  return `${head}${video}${disk}${detail ? ` | ${detail}` : ""}`;
}

/** @param {string} command @param {string} error @returns {CodeFilmPayload} */
export function codeFilmFailurePayload(command, error) {
  return { ok: false, code: commandFailureCode(command), error };
}

/** @param {string} command @returns {string} */
export function commandFailureCode(command) {
  switch (command) {
    case "start": {
      return "START_FAILED";
    }
    case "status": {
      return "STATUS_FAILED";
    }
    case "validate": {
      return "VALIDATE_FAILED";
    }
    case "generate": {
      return "GENERATE_FAILED";
    }
    case "cancel": {
      return "CANCEL_FAILED";
    }
    case "result": {
      return "RESULT_FAILED";
    }
    default: {
      return "BAD_ARGS";
    }
  }
}

/** 失败结果补上 code（--json 失败路径要稳定带 code）。
 * @param {CodeFilmPayload} result @param {string} command @returns {CodeFilmPayload}
 */
export function ensureFailureCode(result, command) {
  if (result.ok === false && typeof result.code !== "string") {
    return { ...result, code: commandFailureCode(command) };
  }
  return result;
}
