// ── agent:codefilm 的纯逻辑层（参数解析 / 调用构造 / 展示与退码）──
// 与 agent-film 同一套 CLI 约定：只经 HTTP 调运行中的应用 tRPC 机器面，
// 不碰 server-only、不在本机跑 Blender / ffmpeg。

import { defaultBaseUrl, parseSuperjsonEnvelope } from "./agent-film-lib.mjs";

export { parseSuperjsonEnvelope };

/** @typedef {{
 *   command: string; url: string; contractFile: string; title: string; projectId: string; filmId: string;
 *   wait: boolean; waitSeconds?: number | undefined; timeoutMs: number; json: boolean; dryRun: boolean; help: boolean;
 *   unknown: string[];
 * }} CodeFilmCliOpts
 */
/** @typedef {{ shotId?: string; renderId?: string; status?: string; adopted?: boolean }} CodeFilmShot */
/** @typedef {{
 *   ok?: boolean; outcome?: string; filmId?: string; title?: string; finalVideo?: string | null;
 *   path?: string | null; error?: string | null; pending?: boolean; timedOut?: boolean; shots?: CodeFilmShot[];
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
    title: "",
    projectId: "",
    filmId: "",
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
      case "--title": {
        opts.title = next();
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
  if (opts.command !== "start" && opts.command !== "status") {
    errors.push("缺少子命令：start（合同 / 已有成片启动渲染）或 status（查进度 / 取结果）");
  }
  if (opts.waitSeconds !== undefined) {
    if (!Number.isInteger(opts.waitSeconds) || opts.waitSeconds < 1 || opts.waitSeconds > 60) {
      errors.push("--wait-seconds 必须是 1–60 的整数");
    }
  }
  if (opts.command === "start") {
    if (opts.contractFile === "" && opts.filmId === "") {
      errors.push("codefilm:start 需要 --contract-file <json> 或 --film <filmId>");
    }
  }
  if (opts.command === "status" && opts.filmId === "") {
    errors.push("codefilm:status 需要 --film <filmId>");
  }
  return errors;
}

/** @param {CodeFilmCliOpts} opts @param {unknown} contract @returns {{method:"POST";url:string;body:{json:Record<string,unknown>}}} */
export function buildCodeFilmStartCall(opts, contract) {
  /** @type {Record<string,unknown>} */
  const json = { contract };
  if (opts.filmId) {
    json["filmId"] = opts.filmId;
  }
  if (opts.title) {
    json["title"] = opts.title;
  }
  if (opts.projectId) {
    json["projectId"] = opts.projectId;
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
    json["wait"] = true;
    if (waitOverride.waitSeconds !== undefined) {
      json["waitSeconds"] = waitOverride.waitSeconds;
    }
  } else if (opts.wait === true) {
    json["wait"] = true;
  } else if (opts.waitSeconds !== undefined) {
    json["waitSeconds"] = opts.waitSeconds;
  }
  const input = encodeURIComponent(JSON.stringify({ json }));
  return {
    method: "GET",
    url: `${opts.url.replace(/\/$/, "")}/api/trpc/codeFilm.renderStatus?input=${input}`,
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
