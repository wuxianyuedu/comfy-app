/**
 * workflow:validate —— 工作流 JSON 校验 CLI（ISSUE #5411 / #5428）。
 *
 * 默认仍是纯离线：RAW 形状、节点重复、断链、模式声明、对外参数落点，判据全在
 * `scripts/lib/workflow-validate.mjs`，这里不复制任何判定（§12.12 / §12.20）。
 * 额外给了 `--comfy-url` 时才跑第二趟在线判据：取 object_info 的键集合，
 * 报出图里引用但不存在的节点类；前端专用节点白名单从现有模块按需导入，
 * CLI 不重抄一份（#5428）。没量到 object_info 时落「没量到」，不判「都齐」，
 * 也不因此变红。
 *
 * 用法：`pnpm workflow:validate <file.json | dir> [--json] [--recursive] [--comfy-url <url>]`
 *   `--help` / `-h` 打印用法；未知旗标退 2，不再当路径。
 * 退出码：0 = 无 error（warning 只提示）；1 = 有 error；2 = 用法错 / 读不到文件 / JSON 解析失败。
 */
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { checkNodeClasses, hasErrors, validateWorkflow } from "../lib/workflow-validate.mjs";

/**
 * 取 object_info 的键集合。只做取数与形状收窄，判据不在这里；
 * 取不到 / 形状不对一律 null，由调用方落「没量到」（#5428）。
 * @param {string} baseUrl
 * @returns {Promise<ReadonlySet<string> | null>}
 */
async function fetchObjectInfoKeys(baseUrl) {
  try {
    const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    const res = await fetch(new URL("api/object_info", root), {
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      return null;
    }
    const data = await res.json();
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return null;
    }
    return new Set(Object.keys(data));
  } catch {
    return null;
  }
}

/** 人读报告：读数一行 + 每条 issue 一行。 */
/**
 * @param {import("../lib/workflow-validate.mjs").Report} report
 * @param {{ file: string, log: (s: string) => void, online: boolean }} ctx
 */
function printHuman(report, { file, log, online }) {
  const { nodeCount, linkCount, modes, resolvedParams } = report.stats;
  const errors = report.issues.filter((i) => i.level === "error").length;
  const warnings = report.issues.length - errors;
  log(`[workflow:validate] ${file}`);
  log(
    `  节点 ${nodeCount} · 连线 ${linkCount} · 模式 ${modes.length > 0 ? modes.join(",") : "（无）"} · ` +
      `已落点参数 ${resolvedParams} · 错误 ${errors} · 警告 ${warnings}`,
  );
  for (const item of report.issues) {
    log(`  [${item.level === "error" ? "错误" : "警告"}] ${item.code} · ${item.message}`);
  }
  if (report.issues.length === 0) {
    log(
      online
        ? "  ✓ 离线与在线判据全过（节点类按 object_info 已判）。"
        : "  ✓ 离线判据全过（不含 ComfyUI 节点类存在性，那需要 object_info）。",
    );
  }
}

/**
 * 跑一次校验。抽成函数便于用例直接喂 JSON 文本、不真起子进程；
 * 在线那一趟的键集合与白名单由调用方注入，没给就逐字保持纯离线行为。
 *
 * @typedef {{ label: string, issue: import("../lib/workflow-validate.mjs").Issue }} FatalResult
 * @param {{ text: string, file?: string, json?: boolean, log?: (s: string) => void, objectInfoKeys?: ReadonlySet<string> | null, uiOnlyTypes?: ReadonlySet<string>, objectInfoStatus?: string, collect?: ((r: { code: number, report: import("../lib/workflow-validate.mjs").Report | null, fatal: FatalResult | null }) => void) | null }} opts
 * @returns {number} 退出码（0/1/2）
 */
export function runValidation({
  text,
  file = "<stdin>",
  json = false,
  log = (s) => process.stdout.write(`${s}\n`),
  objectInfoKeys = null,
  uiOnlyTypes = new Set(),
  objectInfoStatus = "未启用",
  collect = null,
}) {
  /** 批量入口靠它拿回逐份结果；单文件调用不传，行为逐字不变。 */
  /** @param {number} code @param {import("../lib/workflow-validate.mjs").Report | null} report @param {FatalResult | null} [fatal] */
  const finish = (code, report, fatal = null) => {
    if (collect !== null) {
      collect({ code, report, fatal });
    }
    return code;
  };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const fatal = {
      label: "JSON 解析失败",
      issue: {
        level: /** @type {const} */ ("error"),
        code: "JSON_PARSE",
        message: "文件不是有效 JSON",
      },
    };
    if (json) {
      log(
        JSON.stringify({
          file,
          fatal: fatal.label,
          issues: [fatal.issue],
        }),
      );
    } else {
      log(`[workflow:validate] ${file}：${fatal.label}，请检查文件内容。`);
    }
    return finish(2, null, fatal);
  }
  const report = validateWorkflow(parsed);
  const online = objectInfoKeys !== null;
  if (online) {
    report.issues.push(...checkNodeClasses(parsed, objectInfoKeys, uiOnlyTypes));
  }
  if (json) {
    log(JSON.stringify({ file, objectInfo: objectInfoStatus, ...report }, null, 2));
  } else {
    if (objectInfoStatus === "没量到") {
      log(`[workflow:validate] object_info 没量到，节点类存在性未判（不按「都齐」记账）。`);
    }
    printHuman(report, { file, log, online });
  }
  return finish(hasErrors(report) ? 1 : 0, report);
}

/**
 * 批量/目录模式（#5429）：只做遍历与汇总，判据仍走 `runValidation`。
 * 目录不存在 / 没有 JSON 文件都退 2 并说清是哪种，不静默冒充通过。
 *
 * `--json` 下这三个**目录级前置失败**也必须是 JSON 文档（#6270）：
 * 文件级的 `JSON_PARSE` / `IO_READ` 已在 #5903 修好，目录级此前仍打人读中文行。
 *
 * @param {{ dir: string, json?: boolean, recursive?: boolean, log?: (s: string) => void, objectInfoKeys?: ReadonlySet<string> | null, uiOnlyTypes?: ReadonlySet<string>, objectInfoStatus?: string, readText?: (file: string) => Promise<string> }} opts
 * @returns {Promise<number>}
 */
export async function runValidationBatch({
  dir,
  json = false,
  recursive = false,
  log = (s) => process.stdout.write(`${s}\n`),
  objectInfoKeys = null,
  uiOnlyTypes = new Set(),
  objectInfoStatus = "未启用",
  readText = async (file) => String(await readFile(file, "utf8")),
}) {
  /**
   * 目录级前置失败：人读仍是原句；`--json` 落一份机器可读文档（#6270）。
   * @param {"DIR_NOT_FOUND" | "NOT_DIRECTORY" | "NO_JSON_FILES"} code
   * @param {string} message
   * @returns {number}
   */
  const fatalBatch = (code, message) => {
    if (json) {
      log(
        JSON.stringify(
          {
            dir,
            files: [],
            fatal: { code, message },
            summary: { failed: 0, passed: 0, total: 0 },
          },
          null,
          2,
        ),
      );
    } else {
      log(`[workflow:validate] ${message}`);
    }
    return 2;
  };
  /** @type {import("node:fs").Stats} */
  let statResult;
  try {
    statResult = await statOf(dir);
  } catch {
    return fatalBatch("DIR_NOT_FOUND", `目录不存在或读不到：${dir}`);
  }
  if (!statResult.isDirectory()) {
    return fatalBatch("NOT_DIRECTORY", `不是目录：${dir}`);
  }
  const files = await listJsonFiles(dir, recursive);
  if (files.length === 0) {
    return fatalBatch("NO_JSON_FILES", `目录下没有 JSON 文件：${dir}`);
  }
  /** @type {Array<{ file: string, code: number, report: import("../lib/workflow-validate.mjs").Report | null, fatal: FatalResult | null }>} */
  const results = await Promise.all(
    files.map(async (file) => {
      let text;
      try {
        text = await readText(file);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
          code: 2,
          file,
          report: null,
          fatal: {
            label: "文件读取失败",
            issue: {
              level: /** @type {const} */ ("error"),
              code: "IO_READ",
              message: `文件读取失败：${detail}`,
            },
          },
        };
      }
      /** @type {Promise<{ code: number, report: import("../lib/workflow-validate.mjs").Report | null, fatal: FatalResult | null }>} */
      const pending = new Promise((resolve) => {
        runValidation({
          text,
          file,
          json: false,
          log: () => undefined,
          objectInfoKeys,
          objectInfoStatus,
          uiOnlyTypes,
          collect: (result) => {
            resolve(result);
          },
        });
      });
      const result = await pending;
      return { file, code: result.code, report: result.report, fatal: result.fatal };
    }),
  );
  const failed = results.filter((r) => r.code !== 0);
  if (json) {
    const rows = results.map((r) => {
      /** @type {{ code: number, file: string, fatal?: string, issues: import("../lib/workflow-validate.mjs").Issue[], stats: import("../lib/workflow-validate.mjs").Report["stats"] | null }} */
      const entry = {
        code: r.code,
        file: r.file,
        issues: r.report?.issues ?? (r.fatal === null ? [] : [r.fatal.issue]),
        stats: r.report?.stats ?? null,
      };
      if (r.fatal !== null) {
        entry.fatal = r.fatal.label;
      }
      return entry;
    });
    log(
      JSON.stringify(
        {
          dir,
          files: rows,
          summary: {
            failed: failed.length,
            passed: results.length - failed.length,
            total: results.length,
          },
        },
        null,
        2,
      ),
    );
  } else {
    for (const r of results) {
      const issues = r.report?.issues ?? (r.fatal === null ? [] : [r.fatal.issue]);
      const errors = issues.filter((i) => i.level === "error").length;
      const warnings = issues.length - errors;
      log(`[workflow:validate] ${r.file} · 错误 ${errors} · 警告 ${warnings} · 退出码 ${r.code}`);
      if (r.fatal !== null) {
        log(`  ${r.fatal.label}（文件级退出码 ${r.code}，未进入工作流判据）`);
      }
      /* 不复述判据，只把单文件报告里的 issue 原文带出来；非工作流 JSON 的
       * ROOT_NOT_OBJECT 与输入边界的 JSON_PARSE / IO_READ 都能定位到具体文件。 */
      for (const item of issues) {
        log(`  [${item.level === "error" ? "错误" : "警告"}] ${item.code} · ${item.message}`);
      }
    }
    log(
      `[workflow:validate] 汇总：共 ${results.length} 份 · 通过 ${results.length - failed.length} · 失败 ${failed.length}`,
    );
  }
  return failed.length > 0 ? 1 : 0;
}

/** @param {string} dir @returns {Promise<import("node:fs").Stats>} */
async function statOf(dir) {
  return stat(dir);
}

/** 只收 *.json；默认不递归，给了 --recursive 才下钻子目录。 */
/**
 * @param {string} dir
 * @param {boolean} recursive
 * @returns {Promise<string[]>}
 */
async function listJsonFiles(dir, recursive) {
  const names = await readdir(dir);
  const infos = await Promise.all(
    names.map(async (name) => ({
      name,
      info: await stat(join(dir, name)).catch(() => null),
    })),
  );
  /** @type {string[]} */
  const subdirs = [];
  /** @type {string[]} */
  const own = [];
  for (const { name, info } of infos) {
    if (info?.isDirectory()) {
      if (recursive) {
        subdirs.push(join(dir, name));
      }
    } else if (info?.isFile() && name.toLowerCase().endsWith(".json")) {
      own.push(join(dir, name));
    }
  }
  const nested = await Promise.all(subdirs.map((sub) => listJsonFiles(sub, true)));
  return [...own, ...nested.flat()].sort();
}

/**
 * 在线那一趟的取数与白名单按需导入：单文件与目录模式共用一处，取不到就如实落「没量到」。
 * @param {string | null} comfyUrl
 */
async function prepareOnline(comfyUrl) {
  /** @type {ReadonlySet<string> | null} */
  let objectInfoKeys = null;
  /** @type {string} */
  let objectInfoStatus = "未启用";
  /** @type {ReadonlySet<string>} */
  let uiOnlyTypes = new Set();
  if (comfyUrl !== null) {
    objectInfoKeys = await fetchObjectInfoKeys(comfyUrl);
    if (objectInfoKeys === null) {
      objectInfoStatus = "没量到";
    } else {
      /* 白名单从现有模块按需导入（tsx 预载由 package.json 脚本提供），CLI 不重抄。 */
      const { UI_ONLY_NODE_TYPES } = await import("~/lib/comfyui/raw-ui-only-nodes.ts");
      uiOnlyTypes = UI_ONLY_NODE_TYPES;
      objectInfoStatus = `已判（${objectInfoKeys.size} 个节点类）`;
    }
  }
  return { objectInfoKeys, objectInfoStatus, uiOnlyTypes };
}

/** @param {string[]} argv */
async function main(argv) {
  const usage =
    "用法：pnpm workflow:validate <file.json | dir> [--json] [--recursive] [--comfy-url <url>]\n" +
    "  离线校验 ComfyUI RAW 工作流；给了 --comfy-url 才补节点类存在性判据。\n" +
    "  退出码：0 全过 · 1 有错误 · 2 用法错 / 读不到文件 / 目录里没有 JSON。\n" +
    "  --help / -h 打印本说明。\n";
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(usage);
    return 0;
  }
  const json = argv.includes("--json");
  const recursive = argv.includes("--recursive");
  const knownFlags = new Set(["--json", "--recursive", "--comfy-url"]);
  /** @type {string | null} */
  let comfyUrl = null;
  /** @type {string[]} */
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (arg === undefined) {
      continue;
    }
    if (arg === "--json" || arg === "--recursive") {
      continue;
    }
    if (arg === "--comfy-url") {
      const value = argv[i + 1];
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (value === undefined || value.startsWith("-")) {
        process.stderr.write(`--comfy-url 缺少取值\n${usage}`);
        return 2;
      }
      comfyUrl = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      if (!knownFlags.has(arg)) {
        process.stderr.write(`[workflow:validate] 不认识的参数：${arg}\n${usage}`);
        return 2;
      }
      continue;
    }
    positional.push(arg);
  }
  if (positional.length !== 1) {
    process.stderr.write(usage);
    return 2;
  }
  const target = positional[0];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (target === undefined) {
    process.stderr.write(usage);
    return 2;
  }
  /** @type {import("node:fs").Stats | null} */
  let targetStat = null;
  try {
    targetStat = await stat(target);
  } catch {
    /* 名字不像 JSON 又读不到 ⇒ 当作目录交给批量出口，让它说清「目录不存在」。 */
    if (!target.toLowerCase().endsWith(".json")) {
      return runValidationBatch({
        dir: target,
        json,
        recursive,
        ...(await prepareOnline(comfyUrl)),
      });
    }
  }
  const online = await prepareOnline(comfyUrl);
  if (targetStat?.isDirectory() === true) {
    return runValidationBatch({
      dir: target,
      json,
      recursive,
      ...online,
    });
  }
  let text;
  try {
    text = String(await readFile(target, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            file: target,
            fatal: "文件读取失败",
            issues: [
              {
                level: "error",
                code: "IO_READ",
                message: `读不到文件：${target}（${detail}）`,
              },
            ],
          },
          null,
          2,
        )}\n`,
      );
    } else {
      process.stderr.write(`[workflow:validate] 读不到文件：${target}\n`);
    }
    return 2;
  }
  return runValidation({ file: target, json, text, ...online });
}

/* 只在作为 CLI 直接运行时执行主流程；被 import 时仅暴露纯函数。 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
