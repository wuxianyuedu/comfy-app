#!/usr/bin/env node
/**
 * ship-explain.mjs —— `pnpm ship --explain [<PR号|分支名>]`：把状态、红格诊断与 GA
 * 失败摘要收进同一次只读输出。
 *
 * 过去 CI 红了要依次跑 `--status`、`--diagnose`、`--gh-logs --brief`；这就是
 * 同一串手工命令敲到第二次。这里按既有的三份执行者顺序拼屏：
 *   1. `runStatus` —— 当前 PR / CI 终态（唯一分类器）；
 *   2. 判红且解析到 build sn 时 `runDiagnose` —— 红格 + 失败行；
 *   3. 判红且解析到 PR 号时 `runGhLogs --brief` —— GA 侧失败文件/行号摘要。
 *
 * 全部只读：不重跑、不评论、不发起按需日志搬运。退码沿用 status 的三态码。
 */
import { CODE } from "./ship-core.mjs";
import { runDiagnose } from "./ship-diagnose.mjs";
import { resolveGhRepo, resolveGhToken, runGhLogs } from "./ship-gh-logs.mjs";
import { withGhKeyringToken } from "./ship-gh-token.mjs";
import { runStatus } from "./ship-status.mjs";

/**
 * @param {{
 *   run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult,
 *   log:(line:string)=>void,
 *   slug:string|null,
 *   cnbOk:boolean,
 *   target:string|null,
 *   dryRun:boolean,
 *   localBranch:string,
 *   trunkBranch:string,
 *   root:string,
 *   headSha:string,
 *   currentArgv?:string[],
 *   env?:Record<string,string|undefined>,
 *   fetchImpl?:typeof fetch,
 *   sleep?:(ms:number)=>void|Promise<void>,
 *   readLastRun?:()=>import("./ship-result.mjs").ShipResultReading,
 * }} ctx
 * @returns {Promise<number>} `CODE` 之一
 */
export async function runExplain(ctx) {
  /** @type {string[]} */
  const lines = [];
  /** @param {string} line */
  const collect = (line) => {
    lines.push(line);
    ctx.log(line);
  };
  const code = runStatus({ ...ctx, log: collect });
  if (code !== CODE.RED) {
    return code;
  }
  const text = lines.join("\n");
  const snMatch = /CI：.*?（build (?<sn>[a-z0-9-]+)）/iu.exec(text);
  if (snMatch?.groups?.["sn"]) {
    const sn = snMatch.groups["sn"];
    ctx.log(`[ship] --explain 红格诊断（build ${sn}）：`);
    runDiagnose({
      run: ctx.run,
      log: ctx.log,
      slug: ctx.slug,
      cnbOk: ctx.cnbOk,
      sn,
      headSha: ctx.headSha,
      dryRun: ctx.dryRun,
      root: ctx.root,
    });
  }
  const prMatch = /PR：#(?<pr>\d+)/u.exec(text);
  if (prMatch?.groups?.["pr"]) {
    const pr = prMatch.groups["pr"];
    const env =
      resolveGhToken(ctx.env ?? {}) === "" ? withGhKeyringToken(ctx.env ?? {}, ctx.run) : ctx.env;
    ctx.log(`[ship] --explain GA 失败摘要（pr:${pr}）：`);
    await runGhLogs({
      brief: true,
      input: `pr:${pr}`,
      repo: resolveGhRepo(env),
      cnbIo: ctx.slug ? { run: ctx.run, slug: ctx.slug } : undefined,
      headSha: ctx.headSha,
      env,
      log: ctx.log,
      fetchImpl: ctx.fetchImpl,
      sleep: ctx.sleep,
      dryRun: ctx.dryRun,
    });
  }
  return code;
}
