#!/usr/bin/env node
/**
 * `ci-dependency-update-pr.mjs` —— 依赖升级候选的**编排层**（ISSUE #5425）：
 * 算候选（`pnpm outdated` / `cargo update --dry-run`）→ 按 `renovate.json` 的口径分组
 * → 在 **CNB 源库**建分支 + 提改动 + 开 PR。每周一次（`.github/workflows/
 * dependency-updates.yml`），也手动可跑。
 *
 * ## 它补的那一格，以及为什么不用 Dependabot 的更新开关
 *
 * Dependabot 的 version updates 产出的 PR **只落在镜像仓**，而开发流（issue / PR /
 * `pnpm ship` / 合并）全在 CNB；镜像仓是单向跟住的（`--force` 推 master），
 * 那边的 PR 谁都合不回源库 —— 那样的候选是死信。所以这一格反过来做：**在镜像仓这一侧
 * 跑判据，在源库开 PR**。
 *
 * ## 六个口径
 *
 * 1. **只出候选，不自动合并**（`renovate.json` 的 `automerge: false` 同一口径）：
 *    合入仍走 CNB 门禁与 `pnpm ship` 的判断，这一格一个字都不碰。
 * 2. **分组口径的唯一出处是 `renovate.json`**：这一层不写第二张分组表
 *    （`ci-dependency-update-model.mjs` 的文件头同一条）。
 * 3. **分支名按「组 + 排班日」收口**（`chore/deps-<组>-<YYYY-MM-DD>`）：滚动的
 *    dependabot 风格分支（`dependabot/npm_and_yarn/x`）在这里不成立 —— 本仓
 *    `master` 上有分支保护、PR 合并是 squash，一条每周被强推的分支会让平台的
 *    PR 页面积一串「force-pushed」。同一周重跑覆盖同一条分支（`--force`，幂等）。
 * 4. **没东西可升就是绿，且一条分支都不建**：`0 项` 不是失败。
 * 5. **身份缺席 / 写不进去 ⇒ 退 1 并建一条可见的单**（内置 `GITHUB_TOKEN` 写
 *    **镜像仓**的 issue —— 不是 CNB）。为什么是镜像仓：这一格跑在 GitHub 托管
 *    runner 上，能确认可写的只有 `GITHUB_TOKEN`（`issues: write` 在 workflow 里
 *    显式给了）；CNB 侧一旦超时/限流，红在 run 列表里没人看得见。
 * 6. **令牌值一个字节都不回显**（硬规则 17）：推送用 `Authorization:` 头传给
 *    `git http.extraHeader`，不走 URL；一切回显先过 `redact`。
 *
 * ## 用法
 *
 * ```text
 * node scripts/ci/ci-dependency-update-pr.mjs              # 三态退码
 * node scripts/ci/ci-dependency-update-pr.mjs --dry-run    # 只打计划与正文，一条都不写
 * node scripts/ci/ci-dependency-update-pr.mjs --npm-outdated .tmp/outdated.json \
 *      --cargo-update .tmp/cargo-update.txt                # 只吃已有的读数文件，不跑命令
 *     # 两枚旗标逐侧独立：给哪一侧就读哪一侧的文件，另一侧照常跑命令。
 * ```
 *
 * 环境变量：
 *   · `CNB_TOKEN` —— 在 CNB 源库推分支（`repo-code:rw`）
 *   · `CNB_PULL_REQUEST_TOKEN` —— 在 CNB 源库开 PR（`repo-pr:rw`）；缺席时回落 `CNB_TOKEN`
 *   · `CNB_REPO_SLUG`（缺省 `moon-read/comfy-app-t3`）· `CNB_API_ENDPOINT`（缺省 `https://api.cnb.cool`）
 *   · `GH_TOKEN`（退 1 时建可见单用，内置 `github.token` 即可；`issues: write`）
 *   · `GITHUB_REPOSITORY`（缺省 `wuxianyuedu/comfy-app`）· `GITHUB_RUN_ID`
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  BLOCKED_ISSUE_LABEL,
  beijingDate,
  blockedIssueBody,
  blockedIssueTitle,
  branchName,
  cargoCandidates,
  findBlockedIssue,
  groupCandidates,
  npmCandidates,
  prBody,
  prTitle,
} from "./ci-dependency-update-model.mjs";
import { cnbCall } from "./ci-code-scanning-triage-platform.mjs";
/* 住在 `pnpm-resolve.ts`（`executable-resolve.ts` 不再转出，见那里的说明）；跨宿主叶子，`.ts` 必写。 */
import { resolveCommandInvocation } from "../../src/lib/process/pnpm-resolve.ts";

/** 三态退码与仓内其余档同口径（`0` 有结论 / `1` 该写的没写成 / `2` 没拿到读数）。 */
export const CODE = { DONE: 0, WRITE_FAILED: 1, NO_FACT: 2 };

const DEFAULT_CNB_SLUG = "moon-read/comfy-app-t3";
const DEFAULT_CNB_BASE = "https://api.cnb.cool";
const DEFAULT_GH_REPO = "wuxianyuedu/comfy-app";

/** 本仓检出根（`scripts/` 的上一层）—— 所有命令与 git 子进程在这里跑。 */
const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 会被回显的每一处都先过它（令牌只出现在进程参数里）。
 * @param {unknown} text 原文
 * @returns {string}
 */
function redact(text) {
  return String(text ?? "")
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer ***")
    .replaceAll(/(?:CNB_TOKEN|CNB_PULL_REQUEST_TOKEN|GH_TOKEN|GITHUB_TOKEN)=\S+/g, "$&=***");
}

/** @param {string} line 日志一行 @returns {void} */
function log(line) {
  process.stdout.write(`${redact(line)}\n`);
}

/**
 * 跑一条命令，返回 stdout+stderr 与退码（不抛错：非零本身就是读数）。
 *
 * 参数一律走数组、**不开 shell**（`spawn-shell-scan.mjs` 那条判据守的就是这件事）。
 * 而「不开 shell 怎么在 Windows 上起得动」由 `resolveCommandInvocation` 的
 * `mjsBinRoot` 那一跳回答（ISSUE #5535）：`pnpm` / `git` 在 Windows 上命中的是
 * `.CMD` 垫片 —— Node 直起批处理是 `EINVAL`（规范 §2.1.1 的实测，与 Node 版本无关），
 * 所以先问 `node_modules/.bin` 里那份垫片「它指向哪儿」，拿到包真身的 JS 入口就用
 * `process.execPath` 起。解析不到（`cargo` 这类原生可执行文件、或在 PATH 上的 git）
 * 就照原样起这个名字 —— **不退回 `shell: true`**。
 *
 * @param {string} command 命令
 * @param {string[]} args 参数
 * @param {string} cwd 工作目录
 * @returns {{status: number, output: string}}
 */
function run(command, args, cwd) {
  const invocation = resolveCommandInvocation(command, args, {
    probeArgs: [],
    mjsBinRoot: ROOT,
  });
  const done = spawnSync(invocation.command, invocation.args, {
    cwd,
    encoding: "utf8",
    timeout: 10 * 60_000,
  });
  return {
    status: done.status ?? -1,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    output: `${done.stdout ?? ""}${done.stderr ?? ""}`,
  };
}

/**
 * 取两侧候选：给了读数文件就用文件（用例与复算的注入点），否则跑命令。
 * @param {{npmFile?: string | undefined, cargoFile?: string | undefined}} args 已解析的旗标
 * @returns {{ok: true, npm: ReturnType<typeof npmCandidates>, cargo: ReturnType<typeof cargoCandidates>} | {ok: false, reasons: string[]}}
 */
function readCandidates(args) {
  const reasons = [];
  let npmRaw = "";
  let cargoRaw = "";
  const sources = /** @type {Array<[string, string | undefined]>} */ ([
    ["npm", args.npmFile],
    ["cargo", args.cargoFile],
  ]);
  for (const [kind, file] of sources) {
    if (!file) {
      continue;
    }
    try {
      const text = fs.readFileSync(file, "utf8");
      if (kind === "npm") {
        npmRaw = text;
      } else {
        cargoRaw = text;
      }
      log(`[deps] 读数：${kind} ← ${file}`);
    } catch (error) {
      const code = /** @type {{code?: unknown}} */ (error ?? {}).code;
      reasons.push(`读数文件读不到（${kind}: ${file}，${String(code ?? error)}）`);
    }
  }
  if (reasons.length > 0) {
    return { ok: false, reasons };
  }
  if (args.npmFile === undefined) {
    /* `pnpm outdated` 在有落后依赖时退 1（那不是失败，是"有候选"）；退 2 以上才是真问题。 */
    const outdated = run("pnpm", ["outdated", "--format", "json"], ROOT);
    if (outdated.status > 1) {
      reasons.push(`pnpm outdated 跑不动（退 ${String(outdated.status)}）`);
    } else {
      npmRaw = outdated.output.slice(outdated.output.indexOf("{"));
      log(`[deps] 读数：pnpm outdated（退 ${String(outdated.status)}）`);
    }
  }
  if (args.cargoFile === undefined) {
    /* 只跑 dry-run：真改锁由这一格不做（本任务只出候选，改锁由 PR 自己带）。 */
    const cargoDir = path.join(ROOT, "src-tauri");
    if (fs.existsSync(cargoDir)) {
      const updated = run("cargo", ["update", "--dry-run", "--verbose"], cargoDir);
      if (updated.status === 0) {
        log("[deps] 读数：cargo update --dry-run");
      } else {
        reasons.push(`cargo update --dry-run 跑不动（退 ${String(updated.status)}）`);
      }
      cargoRaw = updated.output;
    } else {
      reasons.push("`src-tauri/` 不在：cargo 侧读数取不到");
    }
  }
  return parse(npmRaw, cargoRaw);
}

/**
 * 两份原文 → 两侧候选。JSON 坏的只影响它自己那一侧（另一侧照常出组）。
 * @param {string} npmRaw pnpm outdated 的 JSON 原文
 * @param {string} cargoRaw cargo 的输出原文
 * @returns {{ok: true, npm: ReturnType<typeof npmCandidates>, cargo: ReturnType<typeof cargoCandidates>}}
 */
function parse(npmRaw, cargoRaw) {
  /** @type {ReturnType<typeof npmCandidates>} */
  let npm = [];
  if (npmRaw.trim() !== "") {
    try {
      npm = npmCandidates(JSON.parse(npmRaw));
    } catch {
      log("[deps] pnpm outdated 的输出不是 JSON（这一侧按 0 项算）");
    }
  }
  return { ok: true, npm, cargo: cargoCandidates(cargoRaw) };
}

/**
 * 应用一个组的改动（真改文件，好让这一棵树能被提交）。
 *
 * 刻意**不用** `pnpm update` 的默认参数：它会把 `package.json` 的范围改宽。
 * 本仓 `renovate.json` 用的 `rangeStrategy: replace` 语义正是「按目标版本重写范围」，
 * 所以这里逐条把匹配到的那一行改成目标版本（保留 `^` / `~` 之类的修饰）。
 *
 * @param {{group: import("./ci-dependency-update-model.mjs").UpdateGroup}} input 入参
 * @returns {{ok: true, touched: string[]} | {ok: false, detail: string}}
 */
function applyGroup(input) {
  const { group } = input;
  if (group.kind === "cargo") {
    const done = run("cargo", ["update"], path.join(ROOT, "src-tauri"));
    if (done.status !== 0) {
      return { ok: false, detail: `cargo update 退 ${String(done.status)}` };
    }
    return { ok: true, touched: ["src-tauri/Cargo.lock"] };
  }
  const pkgPath = path.join(ROOT, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const touched = new Set(["package.json"]);
  for (const candidate of group.candidates) {
    for (const field of ["dependencies", "devDependencies"]) {
      const bucket = pkg[field];
      if (bucket && typeof bucket === "object" && candidate.name in bucket) {
        const previous = String(bucket[candidate.name] ?? "");
        const prefix = /^[\^~]/.exec(previous)?.[0] ?? "";
        bucket[candidate.name] = `${prefix}${candidate.target}`;
      }
    }
  }
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  const installed = run("pnpm", ["install", "--lockfile-only"], ROOT);
  if (installed.status !== 0) {
    return { ok: false, detail: `pnpm install --lockfile-only 退 ${String(installed.status)}` };
  }
  touched.add("pnpm-lock.yaml");
  return { ok: true, touched: [...touched] };
}

/**
 * 一组候选 → 一条分支 + 一张 PR。
 *
 * 顺序是「先提交 → 再推 → 最后开 PR」：`createPullRequest` 失败后重跑时，分支上
 * 那一笔提交已经在了，重跑只要推一次空提交就能把 PR 的 head 与 base 重新对齐
 * （否则平台会在旧合并态上判出「无变更」）。
 *
 * @param {{ctx: {fetchImpl: typeof fetch, token: string, base: string, slug: string}, pushToken: string, group: import("./ci-dependency-update-model.mjs").UpdateGroup, date: string, dryRun: boolean, ghRepo: string, runUrl?: string | undefined}} input 入参
 * @returns {Promise<{ok: true, branch: string, pr: number | null, retried: boolean} | {ok: false, detail: string}>}
 */
async function publishGroup(input) {
  const { ctx, pushToken, group, date, dryRun, ghRepo, runUrl } = input;
  const branch = branchName(group.key, date);
  const title = prTitle(group, date);
  const body = prBody({ group, date, ghRepo, runUrl });
  if (dryRun) {
    log(
      `[deps] --dry-run：会推 ${branch} 并开 PR「${title}」（${String(group.candidates.length)} 项）`,
    );
    return { ok: true, branch, pr: null, retried: false };
  }
  const applied = applyGroup({ group });
  if (!applied.ok) {
    return { ok: false, detail: `${group.key}：${applied.detail}` };
  }
  const pushed = pushBranch(branch, applied.touched, undefined, pushToken);
  if (!pushed.ok) {
    return { ok: false, detail: `${group.key}：${pushed.detail}` };
  }
  const created = await createPullRequest(ctx, { title, body, head: branch });
  if (created.ok || !created.retryable) {
    return created.ok
      ? { ok: true, branch, pr: created.number, retried: false }
      : { ok: false, detail: `${group.key}：开 PR 失败 —— ${created.detail}` };
  }
  const retried = pushBranch(branch, applied.touched, { empty: true }, pushToken);
  if (!retried.ok) {
    return { ok: false, detail: `${group.key}：重推失败 —— ${retried.detail}` };
  }
  const again = await createPullRequest(ctx, { title, body, head: branch });
  return again.ok
    ? { ok: true, branch, pr: again.number, retried: true }
    : { ok: false, detail: `${group.key}：重试后仍开不出 PR —— ${again.detail}` };
}

/**
 * 开 PR（第 4 条口径的重试就是调它两次，不是另写一条路）。
 * @param {{fetchImpl: typeof fetch, token: string, base: string, slug: string}} ctx CNB 连接
 * @param {{title: string, body: string, head: string}} pr PR 三件
 * @returns {Promise<{ok: true, number: number | null} | {ok: false, retryable: boolean, detail: string}>}
 */
async function createPullRequest(ctx, pr) {
  const created = await cnbCall(ctx, "POST", "pulls", {
    body: { title: pr.title, head: pr.head, base: "master", body: pr.body },
  });
  if (created.ok) {
    const number = Number(created.json?.number ?? created.json?.iid ?? 0);
    log(`[deps] ✓ ${pr.head} → PR #${String(number)}`);
    return { ok: true, number: number === 0 ? null : number };
  }
  /* 409/422 是「同一条 head 已有 PR / base 无新提交」那一族：重推一次空提交再试。 */
  const retryable = created.status === 409 || created.status === 422;
  return { ok: false, retryable, detail: created.detail };
}

/**
 * 在这棵检出上建一条分支、提交改动并推回 origin（CNB）。
 *
 * 推送走 `git -c http.extraHeader=…`：令牌不进 URL、不进 `git remote` 的配置
 * （平台检出里 `origin` 是 https + 凭据，改不得，硬规则 17 也不许把它落进配置）。
 *
 * @param {string} branch 分支名
 * @param {string[]} files 这一笔要提交的路径（逐个点名，不 `git add -A`）
 * @param {{empty?: boolean} | undefined} opt `empty` = 只推一笔空提交（重试那一跳）
 * @param {string} token 推分支令牌（`repo-code:rw`）
 * @returns {{ok: true} | {ok: false, detail: string}}
 */
function pushBranch(branch, files, opt = {}, token) {
  const repoRoot = process.cwd();
  /** @type {Array<[string, string[]]>} */
  const steps = opt.empty
    ? [
        ["commit", ["--allow-empty", "-m", `chore(deps): 重对齐 ${branch}`]],
        ["push", ["--force", "origin", `HEAD:refs/heads/${branch}`]],
      ]
    : [
        ["checkout", ["-B", branch]],
        ["add", ["--", ...files]],
        [
          "commit",
          [
            "-m",
            `chore(deps): 依赖升级候选（${branch}）`,
            "-m",
            "由 .github/workflows/dependency-updates.yml 产出（ISSUE #5425）；只出候选，不自动合并。",
          ],
        ],
        ["push", ["--force", "origin", `HEAD:refs/heads/${branch}`]],
      ];
  for (const [verb, args] of steps) {
    const real =
      verb === "push"
        ? ["-c", `http.extraHeader=Authorization: Bearer ${token}`, verb, ...args]
        : [verb, ...args];
    const done = run("git", real, repoRoot);
    if (done.status !== 0) {
      return {
        ok: false,
        detail: `git ${verb} 退 ${String(done.status)}：${done.output.trim().slice(0, 200)}`,
      };
    }
  }
  log(`[deps] 已推 ${branch}`);
  return { ok: true };
}

/**
 * 退 1 时那条可见的单（内置 token 写**镜像仓** issue），按标题/标签幂等：
 * 先找同族 open 单，有则追加评论，没有才新建。
 * @param {{reasons: string[], ghRepo: string, runUrl?: string | undefined, token: string, fetchImpl: (url: string, init?: RequestInit) => Promise<{ok: boolean, status: number, json: () => Promise<unknown>}>}} input 入参
 * @returns {Promise<boolean>} 写成了没有
 */
export async function fileBlockedIssue(input) {
  if (input.token === "") {
    log("[deps] GH_TOKEN 缺席：这条「没能开 PR」的单也建不出来（读数只在 run 日志里）");
    return false;
  }
  const headers = {
    Authorization: `Bearer ${input.token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
  };
  const body = blockedIssueBody({ reasons: input.reasons, runUrl: input.runUrl });
  const listed = await input
    .fetchImpl(
      `https://api.github.com/repos/${input.ghRepo}/issues?state=open&labels=${BLOCKED_ISSUE_LABEL}&per_page=100`,
      { headers, signal: AbortSignal.timeout(20_000) },
    )
    .catch(() => null);
  if (!listed?.ok) {
    log(`[deps] 失败单查重没通（${String(listed?.status ?? "network")}）⇒ 不新建，避免重复单`);
    return false;
  }
  const listedJson = await listed.json().catch(() => null);
  if (!Array.isArray(listedJson)) {
    log("[deps] 失败单查重返回不是列表 ⇒ 不新建，避免重复单");
    return false;
  }
  const existing = findBlockedIssue(listedJson);
  if (existing) {
    const commented = await input
      .fetchImpl(
        `https://api.github.com/repos/${input.ghRepo}/issues/${String(existing.number)}/comments`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ body }),
          signal: AbortSignal.timeout(20_000),
        },
      )
      .catch(() => null);
    if (!commented?.ok) {
      log(
        `[deps] 已有失败单 #${String(existing.number)} 追加评论没通（${String(commented?.status ?? "network")}）`,
      );
      return false;
    }
    log(`[deps] 已在镜像仓 #${String(existing.number)} 追加本轮失败读数`);
    return true;
  }
  const res = await input
    .fetchImpl(`https://api.github.com/repos/${input.ghRepo}/issues`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: blockedIssueTitle(input.reasons),
        body,
        labels: [BLOCKED_ISSUE_LABEL],
      }),
      signal: AbortSignal.timeout(20_000),
    })
    .catch(() => null);
  if (!res?.ok) {
    log(`[deps] 那条单没建成（${String(res?.status ?? "network")}）`);
    return false;
  }
  log("[deps] 已在镜像仓建一条「没能开 PR」的单");
  return true;
}

/**
 * 入口。
 * @param {{argv: string[], env: Record<string, string | undefined>, fetchImpl: typeof fetch}} io 入参
 * @returns {Promise<number>} 退码
 */
export async function main(io) {
  const args = parseArgs(io.argv);
  const slug = io.env["CNB_REPO_SLUG"] ?? DEFAULT_CNB_SLUG;
  const base = io.env["CNB_API_ENDPOINT"] ?? DEFAULT_CNB_BASE;
  const ghRepo = io.env["GITHUB_REPOSITORY"] ?? DEFAULT_GH_REPO;
  const runUrl = io.env["GITHUB_RUN_ID"]
    ? `https://github.com/${ghRepo}/actions/runs/${io.env["GITHUB_RUN_ID"]}`
    : undefined;
  const token = io.env["CNB_TOKEN"] ?? "";
  const prToken = io.env["CNB_PULL_REQUEST_TOKEN"] ?? token;
  const ghToken = io.env["GH_TOKEN"] ?? io.env["GITHUB_TOKEN"] ?? "";
  const date = beijingDate();

  const read = readCandidates(args);
  if (!read.ok) {
    log(`[deps] 读数取不到：${read.reasons.join("；")}`);
    return CODE.NO_FACT;
  }
  const groups = groupCandidates(read);
  log(
    `[deps] 候选：npm ${String(read.npm.length)} 项 / cargo ${String(read.cargo.length)} 项 → ${String(groups.length)} 组`,
  );
  if (groups.length === 0) {
    log("[deps] 没有可升的项：不建任何分支，退 0");
    return CODE.DONE;
  }
  if (token === "" && !args.dryRun) {
    const reasons = ["`CNB_TOKEN` 缺席（这一格要在 CNB 源库推分支 / 开 PR）"];
    await fileBlockedIssue({ reasons, ghRepo, runUrl, token: ghToken, fetchImpl: io.fetchImpl });
    return CODE.WRITE_FAILED;
  }
  const ctx = { fetchImpl: io.fetchImpl, token: prToken, base, slug };
  /* 顺序跑（递归而不是 `for … await`）：同一棵检出上不能并发建分支 / 提交。 */
  /** @type {Array<{group: (typeof groups)[number], result: Awaited<ReturnType<typeof publishGroup>>}>} */
  const results = [];
  await groups.reduce(async (previous, group) => {
    await previous;
    const result = await publishGroup({
      ctx,
      pushToken: token,
      group,
      date,
      dryRun: args.dryRun,
      ghRepo,
      runUrl,
    });
    results.push({ group, result });
  }, Promise.resolve());
  for (const { group, result } of results) {
    if (result.ok) {
      log(
        `[deps] ✓ ${group.key}：${result.retried ? "重试一次后" : ""}PR ${String(result.pr ?? "(dry-run)")}`,
      );
    }
  }
  /* 判别式联合按 `ok` 收窄（不是断言）：`filter` 不带守卫时元素仍是两支的并集，
   * 直接断言成失败支正是 `no-unsafe-type-assertion` 要拦的形态。 */
  const failures = results.flatMap(({ result }) => (result.ok ? [] : [result.detail]));
  if (failures.length > 0) {
    log(`[deps] 失败 ${String(failures.length)} 组：`);
    for (const detail of failures) {
      log(`  · ${detail}`);
    }
    await fileBlockedIssue({
      reasons: failures,
      ghRepo,
      runUrl,
      token: ghToken,
      fetchImpl: io.fetchImpl,
    });
    return CODE.WRITE_FAILED;
  }
  return CODE.DONE;
}

/**
 * 极简旗标解析（只认三枚，别的一律忽略 —— 这一格没有需要防错的输入面）。
 * @param {string[]} argv `process.argv.slice(2)`
 * @returns {{dryRun: boolean, npmFile?: string | undefined, cargoFile?: string | undefined}}
 */
export function parseArgs(argv) {
  /** @type {{dryRun: boolean, npmFile?: string | undefined, cargoFile?: string | undefined}} */
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === "--dry-run") {
      args.dryRun = true;
    } else if (item === "--npm-outdated") {
      args.npmFile = argv[i + 1];
      i += 1;
    } else if (item === "--cargo-update") {
      args.cargoFile = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

const invokedDirectly =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (invokedDirectly) {
  const code = await main({
    argv: process.argv.slice(2),
    env: process.env,
    fetchImpl: fetch,
  });
  process.exit(code);
}
