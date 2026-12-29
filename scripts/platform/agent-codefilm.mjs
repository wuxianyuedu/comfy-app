#!/usr/bin/env node
/* sequential-await: 轮询必须等上一次状态回包再决定是否续查（有界等待） */
// ── agent:codefilm —— 代码成片的命令行入口（start / status / validate / generate / cancel / result）──
//
// 只经 HTTP 调运行中的应用机器接口（合同校验/生成、开始渲染、状态查询、取消、取成片），
// 与服务端 MCP 工具共用同一套服务端函数；不在本机跑 Blender / ffmpeg。

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  buildCodeFilmCancelCall,
  buildCodeFilmGenerateCall,
  buildCodeFilmResultCall,
  buildCodeFilmStartCall,
  buildCodeFilmStatusCall,
  buildCodeFilmValidateCall,
  codeFilmExitCode,
  codeFilmFailurePayload,
  ensureFailureCode,
  formatCodeFilmCancel,
  formatCodeFilmGenerate,
  formatCodeFilmResult,
  formatCodeFilmStart,
  formatCodeFilmStatus,
  formatCodeFilmValidate,
  parseCodeFilmArgs,
  parseCodeFilmPayload,
  parseSuperjsonEnvelope,
  validateCodeFilmArgs,
} from "./agent-codefilm-lib.mjs";
import { defaultBaseUrl, describeConnectionFailure } from "./agent-film-lib.mjs";
import { HttpFailure } from "./agent-film-http-lib.mjs";
import {
  buildSchemaStatusCall,
  formatSchemaBlockJson,
  SCHEMA_BLOCK_EXIT_CODE,
  schemaPreflightBlock,
} from "./schema-preflight-lib.mjs";

export const HELP = `用法:
  pnpm agent:codefilm start --contract-file <合同.json> [--title "标题"] [--project <proj_..>]
  pnpm agent:codefilm start --film <filmId>                    # 复跑 / 重渲已有成片
  pnpm agent:codefilm status --film <filmId> [--wait]           # 等完成 -> 成片路径与各镜采用版本
  pnpm agent:codefilm validate --contract-file <合同.json>      # 静态校验合同
  pnpm agent:codefilm generate --script-file <剧本.md> [--title "标题"] [--tone "基调"] [--target-shots <n>]
  pnpm agent:codefilm cancel --film <filmId>                   # 取消该成片全部进行中渲染
  pnpm agent:codefilm cancel --render <renderId>                # 取消单次渲染
  pnpm agent:codefilm result --film <filmId>                   # 取成片地址与各镜采用版本
  选项:
  --url <appBase> 应用地址（默认 ${defaultBaseUrl()}）
  --contract-file <json> 制片合同 JSON 文件
  --script-file <md> 剧本文本文件（generate 用）
  --film <filmId> start 时复跑已有成片；status/cancel/result 时必填（cancel 也可改用 --render）
  --render <renderId> cancel 单次渲染时使用
  --title "..." 建片 / 生成合同标题（start/generate）
  --tone "..." 生成合同基调（generate）
  --target-shots <n> 生成合同的目标镜头数（generate）
  --project <proj_..> 关联项目（start）
  --wait status 持续轮询到终态（受 --timeout 约束）；不加则只查一次
  --wait-seconds <1-60> 单次有界等待秒数（默认 50；给了即视为等待）
  --timeout <ms> --wait 的总等待预算（默认 1800000，即 30 分钟）
  --dry-run 只打印将发出的请求，不发网络  --json JSON 输出
  --help (或 -h) 打印本帮助
  退出码: 0=succeeded  1=failed  2=用法错误  3=pending/超时  12=cancelled  13=schema_stale（库结构未就绪，需人工同步）
`;

/** 读取并解析 JSON 文件。
 * @param {string} file 文件路径
 * @param {string} label 人话标签
 * @returns {unknown} 解析后的 JSON
 */
function readJsonFile(file, label) {
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${label}不是合法 JSON：${file}（${reason}）`, { cause: error });
  }
}

/** 读取文本文件。
 * @param {string} file 文件路径
 * @returns {string} 文本内容
 */
function readTextFile(file) {
  return readFileSync(file, "utf8");
}

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {boolean} jsonMode @param {string} command @param {string} error @param {string} [trpcCode] */
function emitFailure(jsonMode, command, error, trpcCode) {
  if (jsonMode) {
    const payload = codeFilmFailurePayload(command, error);
    if (trpcCode) {
      payload.trpcCode = trpcCode;
    }
    process.stdout.write(`${JSON.stringify(payload)}\n`);
    return;
  }
  const codeSuffix = trpcCode ? ` [${trpcCode}]` : "";
  process.stderr.write(
    `${command ? `agent-codefilm-${command}` : "agent-codefilm"} 失败${codeSuffix}：${error}\n`,
  );
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseCodeFilmArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const errors = validateCodeFilmArgs(opts);
  if (errors.length > 0) {
    const message = errors.join("；");
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ok: false, code: "BAD_ARGS", error: message })}\n`);
    } else {
      process.stderr.write(`${errors.join("\n")}\n\n${HELP}`);
    }
    return 2;
  }

  /** 向应用发一次 JSON 请求。
   * @param {{method:string;url:string;body?:unknown}} call 调用描述
   * @returns {Promise<unknown>} 回包解析结果
   */
  const request = async (call) => {
    const res = await fetch(call.url, {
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

  try {
    if (opts.command === "start") {
      let contract;
      if (opts.contractFile !== "") {
        try {
          contract = readJsonFile(opts.contractFile, "合同文件");
        } catch (error) {
          emitFailure(
            opts.json,
            "start",
            `读不到合同文件 ${opts.contractFile}：${errorMessage(error)}`,
          );
          return 2;
        }
      }
      const call = buildCodeFilmStartCall(opts, contract);
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
        return 0;
      }
      /* 发起前预检：只读 GET /api/schema。库结构 stale / missing / syncing 时立即以
       * 明确退码 13 退出，不再让 startRender 在服务端回裸 SQL 失败。 */
      const schemaStatus = await request(buildSchemaStatusCall(opts));
      const blocked = schemaPreflightBlock(schemaStatus);
      if (blocked) {
        if (opts.json) {
          process.stdout.write(formatSchemaBlockJson(schemaStatus));
        }
        process.stderr.write(`${blocked}\n`);
        return SCHEMA_BLOCK_EXIT_CODE;
      }
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      const out = result.ok === true ? result : ensureFailureCode(result, "start");
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmStart(out)}\n`);
      return result.ok === true ? 0 : 1;
    }

    if (opts.command === "status") {
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(buildCodeFilmStatusCall(opts), null, 2)}\n`);
        return 0;
      }
      const deadline = Date.now() + opts.timeoutMs;
      /** @type {import("./agent-codefilm-lib.mjs").CodeFilmPayload} */
      let result = {};
      for (;;) {
        let call;
        if (opts.wait) {
          const remainingSec = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
          const waitSeconds = Math.min(opts.waitSeconds ?? 50, remainingSec, 60);
          call = buildCodeFilmStatusCall(opts, { waitSeconds });
        } else {
          call = buildCodeFilmStatusCall(opts, undefined);
        }
        result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
        if (!opts.wait || result.pending !== true || Date.now() >= deadline) {
          break;
        }
      }
      if (opts.wait && result.pending === true && Date.now() >= deadline) {
        result = { ...result, outcome: "pending", timedOut: true };
      }
      const out = result.ok === false ? ensureFailureCode(result, "status") : result;
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmStatus(out)}\n`);
      return codeFilmExitCode(out);
    }

    if (opts.command === "validate") {
      let contract;
      try {
        contract = readJsonFile(opts.contractFile, "合同文件");
      } catch (error) {
        emitFailure(
          opts.json,
          "validate",
          `读不到合同文件 ${opts.contractFile}：${errorMessage(error)}`,
        );
        return 2;
      }
      const call = buildCodeFilmValidateCall(opts, contract);
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
        return 0;
      }
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      const out = result.ok === true ? result : ensureFailureCode(result, "validate");
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmValidate(out)}\n`);
      return result.ok === true ? 0 : 1;
    }

    if (opts.command === "generate") {
      let scriptMarkdown;
      try {
        scriptMarkdown = readTextFile(opts.scriptFile);
      } catch (error) {
        emitFailure(
          opts.json,
          "generate",
          `读不到剧本文件 ${opts.scriptFile}：${errorMessage(error)}`,
        );
        return 2;
      }
      const call = buildCodeFilmGenerateCall(opts, scriptMarkdown);
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
        return 0;
      }
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      const ok = result.ok !== false && result.error === undefined;
      const out = ok ? result : ensureFailureCode({ ...result, ok: false }, "generate");
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmGenerate(out)}\n`);
      return ok ? 0 : 1;
    }

    if (opts.command === "cancel") {
      const call = buildCodeFilmCancelCall(opts);
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
        return 0;
      }
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      const out = result.ok === true ? result : ensureFailureCode(result, "cancel");
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmCancel(out)}\n`);
      return result.ok === true ? 0 : 1;
    }

    if (opts.command === "result") {
      const call = buildCodeFilmResultCall(opts);
      if (opts.dryRun) {
        process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
        return 0;
      }
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      const out = result.ok === true ? result : ensureFailureCode(result, "result");
      process.stdout.write(`${opts.json ? JSON.stringify(out) : formatCodeFilmResult(out)}\n`);
      return result.ok === true ? 0 : 1;
    }

    emitFailure(opts.json, opts.command, `不支持的子命令：${opts.command}`);
    return 2;
  } catch (error) {
    const trpcCode = error instanceof HttpFailure ? error.trpcCode : "";
    emitFailure(opts.json, opts.command, describeConnectionFailure(opts.url, error), trpcCode);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
