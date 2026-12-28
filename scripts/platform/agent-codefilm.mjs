#!/usr/bin/env node
/* sequential-await: 轮询必须等上一次状态回包再决定是否续查（有界等待） */
// ── agent:codefilm —— 代码成片的命令行入口（start / status）──
//
// 只经 HTTP 调运行中的应用机器接口（开始渲染 / 状态查询），
// 与服务端 MCP 工具共用同一套服务函数；不在本机跑 Blender / ffmpeg。

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  buildCodeFilmStartCall,
  buildCodeFilmStatusCall,
  codeFilmExitCode,
  formatCodeFilmStart,
  formatCodeFilmStatus,
  parseCodeFilmArgs,
  parseCodeFilmPayload,
  parseSuperjsonEnvelope,
  validateCodeFilmArgs,
} from "./agent-codefilm-lib.mjs";
import {
  defaultBaseUrl,
  describeConnectionFailure,
  describeHttpFailure,
} from "./agent-film-lib.mjs";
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
  选项:
  --url <appBase> 应用地址（默认 ${defaultBaseUrl()}）
  --contract-file <json> 制片合同 JSON 文件（codefilm_generate_contract 的回包或手写合同）
  --film <filmId> start 时复跑已有成片；status 时必填
  --title "..." / --project <proj_..> 建片标题 / 关联项目
  --wait status 持续轮询到终态（受 --timeout 约束）；不加则只查一次
  --wait-seconds <1-60> 单次有界等待秒数（默认 50；给了即视为等待）
  --timeout <ms> --wait 的总等待预算（默认 1800000，即 30 分钟）
  --dry-run 只打印将发出的请求，不发网络  --json JSON 输出
  --help (或 -h) 打印本帮助
  退出码: 0=succeeded  1=failed  2=用法错误  3=pending/超时  12=cancelled  13=schema_stale（库结构未就绪，需人工同步）
`;

/** 读取并解析制片合同文件。
 * @param {string} file 合同文件路径
 * @returns {unknown} 解析后的合同 JSON
 */
function readContractFile(file) {
  const text = readFileSync(file, "utf8");
  return JSON.parse(text);
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseCodeFilmArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const errors = validateCodeFilmArgs(opts);
  if (errors.length > 0) {
    process.stderr.write(`${errors.join("\n")}\n\n${HELP}`);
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
      throw new Error(describeHttpFailure(res.status, text));
    }
    return text ? JSON.parse(text) : null;
  };
  /** 打印连接失败并返回失败退出码。
   * @param {unknown} error 异常对象
   * @param {string} [label] 动作名
   * @returns {number} 退出码
   */
  const fail = (error, label = "agent-codefilm") => {
    process.stderr.write(`${label} 失败：${describeConnectionFailure(opts.url, error)}\n`);
    return 1;
  };

  /* 发起前预检：只读 GET /api/schema。库结构 stale / missing / syncing 时立即以
   * 明确退码 13 退出，不再让 startRender 在服务端回裸 SQL 失败。 */
  if (opts.command === "start") {
    let contract;
    if (opts.contractFile !== "") {
      try {
        contract = readContractFile(opts.contractFile);
      } catch (error) {
        process.stderr.write(
          `读不到合同文件 ${opts.contractFile}：${error instanceof Error ? error.message : String(error)}\n`,
        );
        return 2;
      }
    }
    const call = buildCodeFilmStartCall(opts, contract);
    if (opts.dryRun) {
      process.stdout.write(`${JSON.stringify(call, null, 2)}\n`);
      return 0;
    }
    try {
      const schemaStatus = await request(buildSchemaStatusCall(opts));
      const blocked = schemaPreflightBlock(schemaStatus);
      if (blocked) {
        if (opts.json) {
          process.stdout.write(formatSchemaBlockJson(schemaStatus));
        }
        process.stderr.write(`${blocked}\n`);
        return SCHEMA_BLOCK_EXIT_CODE;
      }
    } catch (error) {
      return fail(error, "agent-codefilm-schema-preflight");
    }
    try {
      const result = parseCodeFilmPayload(parseSuperjsonEnvelope(await request(call)));
      process.stdout.write(`${opts.json ? JSON.stringify(result) : formatCodeFilmStart(result)}\n`);
      return result.ok === true ? 0 : 1;
    } catch (error) {
      return fail(error);
    }
  }

  if (opts.dryRun) {
    process.stdout.write(`${JSON.stringify(buildCodeFilmStatusCall(opts), null, 2)}\n`);
    return 0;
  }
  const deadline = Date.now() + opts.timeoutMs;
  try {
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
    process.stdout.write(`${opts.json ? JSON.stringify(result) : formatCodeFilmStatus(result)}\n`);
    return codeFilmExitCode(result);
  } catch (error) {
    return fail(error, "agent-codefilm-status");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
