#!/usr/bin/env node
/**
 * env-preflight-cli.mjs —— `.env` 预检的 **pnpm 名字**（`pnpm env:preflight`，ISSUE #5448）。
 *
 * ## 为什么需要这条命令
 *
 * `env-preflight.mjs` 的能力一直都在，但它**只有两个脚本内部的 import 调用点**
 * （`dev.mjs` / `start.mjs` 的 `exitIfEnvNotReady`、启动器的 `checkEnvFile`）——
 * 也就是说只有在**起服务的那一刻**才会被问到。想单独问一句「我这个检出的 `.env`
 * 现在有效吗」，此前没有任何入口（这正是本单 §20「一段动作被手工执行到第二次就该有
 * 名字」那一格）。
 *
 * ## 它**不**另判一次
 *
 * 判据只有一份：`env-preflight.mjs` 的 `checkEnvFile()`（与 `src/env.js` 同一条 schema
 * 口径）。本入口只做「定位根 → 调它 → 打印它的话 → 透传三态」，一个判定都不重写。
 *
 * ## 三态
 *
 * | 退码 | 含义                                   |
 * | ---- | -------------------------------------- |
 * | 0    | 通过（或已设 `SKIP_ENV_VALIDATION`）   |
 * | 1    | 缺文件 / 必填项为空（它自己给了动作）  |
 * | 2    | 没量到（`.env` 在但读不出来这类故障）  |
 *
 * 用法：`pnpm env:preflight [--json]`。边界：它**不写文件**、不改环境变量，
 * 修 `.env` 是 `pnpm env:init` 的事。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { checkEnvFile, envInitHint, REQUIRED_ENV_KEYS } from "./env-preflight.mjs";

const TAG = "[env:preflight]";

/** 退码 → 人读标签（`undefined` 落「没量到」：没见过的码不许被读成 OK）。 */
/** @type {Record<number, string>} */
const EXIT_LABEL = { 0: "OK", 1: "缺", 2: "没量到" };
const root = path.resolve(import.meta.dirname, "..", "..");

/**
 * 跑一次预检（形状与 `checkEnvFile` 一致，只多一层「读不出来」的区分）。
 *
 * @param {string} projectRoot
 * @param {Record<string, string | undefined>} [envVars]
 * @returns {{ code: number, detail: string, hint: string | null }}
 */
export function runEnvPreflight(projectRoot, envVars = process.env) {
  if (envVars["SKIP_ENV_VALIDATION"]) {
    return {
      code: 0,
      detail: `.env 预检被跳过（SKIP_ENV_VALIDATION 已设，与 src/env.js 同口径）`,
      hint: null,
    };
  }
  const envPath = path.join(projectRoot, ".env");
  /* `.env` 存在但读不出来（权限 / 是目录）——这是「没量到」，不是「缺」：
   * `checkEnvFile` 的 `existsSync` 在这一档会返回 true，随后 readFileSync 抛出去，
   * 而它自己没接这一支（它的调用点都在启动链路上，那里抛等于启动失败，语义不同）。 */
  try {
    if (fs.existsSync(envPath)) {
      fs.readFileSync(envPath, "utf8");
    }
  } catch (error) {
    return {
      code: 2,
      detail: `.env 存在但读不出来：${error instanceof Error ? error.message : String(error)}`,
      hint: null,
    };
  }
  const problem = checkEnvFile(projectRoot, envVars);
  if (problem === null) {
    const hint = envInitHint(projectRoot, envVars);
    return {
      code: 0,
      detail: `必填项非空（${REQUIRED_ENV_KEYS.join(" / ")}）`,
      hint,
    };
  }
  return { code: 1, detail: problem.message, hint: null };
}

/**
 * 主流程（参数只认 `--json` / `--help`，别的都退 2 —— 拼错的旗标不许被读成「跑过了」）。
 *
 * @param {string[]} [argv]
 * @returns {number}
 */
export function main(argv = process.argv.slice(2)) {
  const known = new Set(["--json", "--help", "-h"]);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${unknown.join(" / ")} —— 本入口只认 --json；退 2 表示这次什么都没查\n`,
    );
    return 2;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "用法：pnpm env:preflight [--json]\n" +
        "退出码：0 = 通过；1 = 缺文件 / 必填项为空；2 = 没量到 / 用法错\n",
    );
    return 0;
  }
  const result = runEnvPreflight(root);
  if (argv.includes("--json")) {
    process.stdout.write(
      `${JSON.stringify({ code: result.code, detail: result.detail, hint: result.hint }, null, 2)}\n`,
    );
    return result.code;
  }
  const label = EXIT_LABEL[result.code] ?? "没量到";
  process.stdout.write(`${TAG} ${label}\n`);
  for (const line of result.detail.split("\n")) {
    process.stdout.write(`${TAG} ${line}\n`);
  }
  if (result.hint) {
    process.stdout.write(`${TAG} ⚠ ${result.hint}\n`);
  }
  return result.code;
}

// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
