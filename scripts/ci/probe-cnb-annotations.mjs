#!/usr/bin/env node
/**
 * `probe-cnb-annotations.mjs` —— CNB commit 元数据的三条前提实测（spike，只出读数）
 *
 * 立案：本仓回读格要判「这行结论是不是本跑的」，能用的证据全在构建历史读权后面，
 * 而 PR 事件注入的令牌结构性没有那枚读权 —— 于是归属只能靠旁证拼（规范 §13.13 之外，
 * 另见回读链那族读数）。CNB 另有「给任意 commitId 挂键值对」的元数据能力，载体正好是
 * 回读格本来就拿着的那枚预合并 sha。但它能不能用，取决于三件没测过的事：
 *
 *   Q1 PR 事件的令牌读不读得到元数据（要不要 scope、要哪一枚）；
 *   Q2 预合并那枚**合成** commit 收不收元数据；
 *   Q3 回调侧（`api_trigger_ga_verdict`）的令牌能不能写。
 *
 * 端点与鉴权形状取自公共插件 `cnbcool/annotations` 的源码（不是文档转述）：
 *
 * ```text
 * GET    /{repo}/-/git/commit-annotations/{sha}
 * PUT    /{repo}/-/git/commit-annotations/{sha}      体 {annotations:[{key,value}]}
 * DELETE /{repo}/-/git/commit-annotations/{sha}/{key}
 * Authorization: token <CNB_TOKEN>                   ← 前缀是 token，不是 Bearer
 * ```
 *
 * ## 三条硬约束
 *
 * 1. **恒退 0**。这是读数不是判据 —— 403 / 404 / 断网都不许把流水线弄红（本单只测不改）。
 * 2. **绝不打令牌**（硬规则 17）。只打「有没有」与状态码、响应片段。
 * 3. **写完必删**。探针不留脏数据；删除失败也要念出来（否则下一次读会误判成「本来就写着」）。
 */

import path from "node:path";

const TAG = "[annotations-spike]";
const PROBE_KEY = "cnb-annotations-spike";
const PROBE_VALUE = "probe-1";
const CALL_TIMEOUT_MS = 15_000;

/**
 * 一次调用。
 *
 * @param {{endpoint:string, repo:string, token:string, method:string, path:string, body?:unknown}} req
 * @returns {Promise<{status: number | string, snippet: string}>} 状态与截断后的响应（不含凭据）
 */
async function call(req) {
  const url = `${req.endpoint}/${req.repo}/-/git/commit-annotations/${req.path}`;
  try {
    const res = await fetch(url, {
      method: req.method,
      headers: {
        Authorization: `token ${req.token}`,
        accept: "application/json",
        ...(req.body ? { "content-type": "application/json" } : {}),
      },
      body: req.body ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const text = await res.text();
    return { status: res.status, snippet: text.slice(0, 180).replaceAll("\n", " ") };
  } catch (error) {
    // 取不到 ≠ 没有：把成因原样念出来，别折成一个笼统的失败（规范 §13.6.4）。
    const name = error instanceof Error ? error.name : "unknown";
    const message =
      error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120);
    return { status: `异常 ${name}`, snippet: message };
  }
}

/**
 * 跑一轮（GET → PUT → GET → DELETE）。
 *
 * @param {{label:string, sha:string, endpoint:string, repo:string, token:string, write:boolean, log:(l:string)=>void}} ctx
 * @returns {Promise<void>}
 */
export async function probeOne(ctx) {
  const { label, sha, endpoint, repo, token, write, log } = ctx;
  log(`${TAG} ── ${label} · sha=${sha.slice(0, 12)}（写操作 ${write ? "要测" : "本事件不测"}）`);

  const read1 = await call({ endpoint, repo, token, method: "GET", path: sha });
  log(`${TAG} ${label} Q1/Q2 读：GET → ${read1.status} · ${read1.snippet}`);

  if (!write) {
    log(`${TAG} ${label} 跳过写（这一档只测读）`);
    return;
  }

  const put = await call({
    endpoint,
    repo,
    token,
    method: "PUT",
    path: sha,
    body: { annotations: [{ key: PROBE_KEY, value: PROBE_VALUE }] },
  });
  log(`${TAG} ${label} Q3 写：PUT → ${put.status} · ${put.snippet}`);

  const read2 = await call({ endpoint, repo, token, method: "GET", path: sha });
  const hit = read2.snippet.includes(PROBE_KEY);
  log(`${TAG} ${label} 写后复读：GET → ${read2.status} · ${hit ? "读到探针键 ✓" : "没读到探针键"}`);

  const del = await call({ endpoint, repo, token, method: "DELETE", path: `${sha}/${PROBE_KEY}` });
  log(
    `${TAG} ${label} 清理：DELETE → ${del.status}${del.status === 200 ? " ✓" : "（未确认删掉，下次读数要留意）"}`,
  );
}

/**
 * 入口。
 *
 * @param {{env?: Record<string, string | undefined>, log?: (l: string) => void}} [io]
 * @returns {Promise<number>} **恒 0**（这是读数，不参与判决）
 */
export async function main(io = {}) {
  const env = io.env ?? process.env;
  const log = io.log ?? ((line) => process.stdout.write(`${line}\n`));

  const token = String(env.CNB_TOKEN ?? "");
  const endpoint = String(env.CNB_API_ENDPOINT ?? "").replace(/\/+$/, "");
  const repo = String(env.CNB_REPO_SLUG ?? "");
  // 预合并 sha 在 PR 事件注入；回调侧那一跑读的是自己 env 里那枚同名变量。
  const sha = String(env.CNB_PULL_REQUEST_MERGE_SHA ?? env.GA_CALLBACK_SHA ?? "");
  const isCallback = !env.CNB_PULL_REQUEST_MERGE_SHA && Boolean(env.GA_CALLBACK_SHA);

  const missing = [
    !token && "CNB_TOKEN",
    !endpoint && "CNB_API_ENDPOINT",
    !repo && "CNB_REPO_SLUG",
    !sha && "预合并 / 回调 sha（CNB_PULL_REQUEST_MERGE_SHA 或 GA_CALLBACK_SHA）",
  ].filter(Boolean);
  if (missing.length > 0) {
    log(
      `${TAG} 前提不全（缺 ${missing.join(" / ")}）⇒ 这一格没有读数（不是「读不到」，是「没问」）`,
    );
    return 0;
  }
  log(`${TAG} 令牌在场（长度 ${token.length}，值不打）· 端点 ${endpoint} · 仓库 ${repo}`);

  await probeOne({
    label: isCallback ? "回调档" : "PR 档",
    sha,
    endpoint,
    repo,
    token,
    write: true,
    log,
  });
  return 0;
}

// 只有被直接调起才跑（被用例 import 时不发请求）——写法与 `check-commit-claims.mjs` 尾部同一条。
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  main().then((code) => {
    process.exitCode = code;
  });
}
