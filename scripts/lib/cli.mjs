/**
 * scripts/lib/cli.mjs — 脚本 CLI 的公共层（＃7918）。
 *
 * 统一三样东西：三态退出码、argv 读取、`isMainModule` 判定。各脚本只保留自己的
 * 业务语义；「`--json` 怎么读」「`--staged` 有没有」「是不是直接被执行」不再各写一遍。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** 三态退出码（与 `premerge-check` / `base-check` / `ship` 同口径）。 */
export const EXIT = Object.freeze({ OK: 0, FAIL: 1, UNRUN: 2 });

/**
 * 本进程收到的脚本参数（**不含** `node` 与脚本路径）。
 *
 * 存在的理由与 `hasFlag` / `getArgValue` 同一条：`process.argv.slice(2)` 这一句
 * 在每个脚本里各写一遍，就成了「argv 有多少份读取入口」的计数 —— 多一份就多一处
 * 与 CLI 契约脱钩的地方。要 argv（含「测试可注入」那一层）就调这一个函数：
 *
 * ```js
 * const argv = scriptArgs();                       // 直接跑 main 的入口
 * const argv = injected ?? scriptArgs();            // 参数可注入的脚本
 * ```
 *
 * @param {string[]} [raw] 缺省 `process.argv`；用例注入时传自己的数组
 * @returns {string[]}
 */
export function scriptArgs(raw = process.argv) {
  return raw.slice(2);
}

/**
 * @param {string[]} argv
 * @param {string} flag
 * @returns {boolean}
 */
export function hasFlag(argv, flag) {
  return argv.includes(flag);
}

/**
 * 读取单值旗标：支持 `--flag value` 与 `--flag=value`；缺值 / 空值返回 `undefined`。
 * @param {string[]} argv
 * @param {string} flag
 * @returns {string | undefined}
 */
export function getArgValue(argv, flag) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === flag) {
      const next = argv.at(i + 1);
      return next === undefined || next.startsWith("--") ? undefined : next;
    }
    if (arg.startsWith(`${flag}=`)) {
      const value = arg.slice(flag.length + 1);
      return value === "" ? undefined : value;
    }
  }
  return undefined;
}

/**
 * 取某个旗标之后、直到下一个旗标之前的非旗标参数（如 `--staged a b`）。
 * @param {string[]} argv
 * @param {string} flag
 * @returns {string[]}
 */
export function positionalsAfterFlag(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) {
    return [];
  }
  return argv.slice(at + 1).filter((arg) => !arg.startsWith("--"));
}

/**
 * 通用 argv 解析：只认声明过的旗标，未声明的一律进 `unknown`。
 *
 * @param {string[]} argv
 * @param {{boolean?: string[], value?: string[], multi?: string[], aliases?: Record<string, string>, positionals?: boolean}} [spec]
 * @returns {{flags: Set<string>, values: Record<string, string | undefined>, lists: Record<string, string[] | undefined>, positionals: string[], unknown: string[]}}
 */
export function parseCliArgs(argv, spec = {}) {
  const booleans = new Set(spec.boolean ?? []);
  const values = new Set(spec.value ?? []);
  const multis = new Set(spec.multi ?? []);
  const aliases = spec.aliases ?? {};
  const allowPositionals = spec.positionals === true;
  /** @type {Set<string>} */
  const flags = new Set();
  /** @type {Record<string, string>} */
  const valueMap = {};
  /** @type {Record<string, string[]>} */
  const listMap = {};
  /** @type {string[]} */
  const positionals = [];
  /** @type {string[]} */
  const unknown = [];
  const normalize = (/** @type {string} */ token) => aliases[token] ?? token;
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i] ?? "";
    if (raw.startsWith("--") && raw.includes("=")) {
      const eq = raw.indexOf("=");
      const name = raw.slice(0, eq);
      const value = raw.slice(eq + 1);
      if (values.has(name)) {
        if (value === "") {
          unknown.push(raw);
        } else {
          valueMap[name] = value;
        }
        continue;
      }
      if (multis.has(name)) {
        listMap[name] = value === "" ? [] : [value];
        continue;
      }
      unknown.push(raw);
      continue;
    }
    const name = normalize(raw);
    if (booleans.has(name)) {
      flags.add(name);
      continue;
    }
    if (values.has(name)) {
      const next = argv.at(i + 1);
      if (next === undefined || next.startsWith("--")) {
        unknown.push(raw);
        continue;
      }
      valueMap[name] = next;
      i += 1;
      continue;
    }
    if (multis.has(name)) {
      /** @type {string[]} */
      const list = [];
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("--")) {
        i += 1;
        list.push(String(argv[i]));
      }
      listMap[name] = list;
      continue;
    }
    if (raw.startsWith("-")) {
      unknown.push(raw);
      continue;
    }
    if (allowPositionals) {
      positionals.push(raw);
    } else {
      unknown.push(raw);
    }
  }
  return { flags, values: valueMap, lists: listMap, positionals, unknown };
}

/**
 * 本模块是不是被直接执行（而不是被 import）。兼容 file URL 与路径；符号链接先归一。
 * @param {string} [metaUrlOrPath] 缺省 `import.meta.url`
 * @param {string | undefined} [argv1] 缺省 `process.argv[1]`
 * @returns {boolean}
 */
export function isMainModule(metaUrlOrPath = import.meta.url, argv1 = process.argv.at(1)) {
  if (typeof argv1 !== "string" || argv1 === "") {
    return false;
  }
  const self = metaUrlOrPath.startsWith("file:") ? fileURLToPath(metaUrlOrPath) : metaUrlOrPath;
  /** @param {string} file */
  const canonical = (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return path.resolve(file);
    }
  };
  return canonical(argv1) === canonical(self);
}
