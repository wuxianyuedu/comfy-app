/**
 * worktree-add.mjs —— 安全建一棵 linked worktree（ISSUE #5174 / #6261，与 `worktree:remove` 成对）。
 *
 * 硬规则 30：**功能 worktree 统一落仓库根的 `.worktrees/`**；系统临时目录只留给
 * `base-check.mjs` / `probe-worktree.ts` 这类自动化探针（它们直接调 git，不走本入口）。
 * 不许落在 `.git/` 下（vitest 的 fs.deny 会让用例在模块加载期就 deny），不许把新树的
 * `node_modules` 指向主检出（`git worktree remove --force` 会顺着链接把主检出依赖整棵删空）。
 * 「删」已经有工具，「建」是最容易埋下这两个雷的时刻，所以在这里把禁戒变成判据。
 *
 * 用法：`pnpm worktree:add .worktrees/<名> [--branch <名>|--detach <ref>] [--setup]`
 * `--setup` 建树后在新树里跑最小可运行初始化：`pnpm install --frozen-lockfile` →
 * `pnpm env:init` → `pnpm db:push`（`.env` / `db.sqlite` 都不入库，新树必然缺）。
 * 退码：0 = 建好；1 = git 建树或 --setup 初始化失败；2 = 用法 / 落点 / 链接禁戒不成立。
 *
 * `--branch` 是**本工具**的旗标，不是 git 的：`git worktree add` 只认 `-b <新分支>` /
 * `-B`，原样透传 `--branch` 会被 git 报成 `unknown option`（退 129）。翻译只在
 * {@link worktreeAddArgs} 一处做，用例直接断言这一份 argv。
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { resolveGitDir } from "../lib/git-dir.mjs";
import { runGateStep, runPnpmSync } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = process.cwd();

/**
 * 落点判据。纯函数，便于用例直接喂形状。
 *
 * `gitDir` 由调用方问 `resolveGitDir()` 取（链接工作树里 `.git` 是文件，硬拼指不到）；
 * 本函数只判形状，不自己拼检出目录。
 *
 * @param {{target:string, root:string, gitDir?:string}} input
 * @returns {{ok:boolean, reason:string}}
 */
export function checkWorktreeLocation({ target, root, gitDir = "" }) {
  const p = path.resolve(target);
  /** @param {string} s */
  const norm = (s) => path.resolve(s).replaceAll("\\", "/").toLowerCase();
  /** @param {string} parent @param {string} child */
  const inside = (parent, child) => {
    const a = norm(parent).endsWith("/") ? norm(parent) : `${norm(parent)}/`;
    return norm(child).startsWith(a);
  };
  if (p.split(/[\\/]/).includes(".git")) {
    return {
      ok: false,
      reason: "落点不许在 .git/ 下（git 自己的簿记目录，且 vitest fs.deny 会 deny）",
    };
  }
  if (gitDir && inside(gitDir, p)) {
    return { ok: false, reason: "落点在仓库 .git/ 目录内" };
  }
  if (inside(path.join(root, ".worktrees"), p)) {
    return { ok: true, reason: "" };
  }
  return {
    ok: false,
    reason: `落点只能是 ${path.join(root, ".worktrees")}/ 之下 —— 系统临时目录只留给自动化探针（不走本入口，硬规则 30）`,
  };
}

/** @param {string} target */
function hasDependencyLink(target) {
  try {
    return fs.lstatSync(path.join(target, "node_modules")).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * 建树那条 git 命令的 argv（**唯一**做 `--branch` → `-b` 翻译的地方）。
 *
 * `git worktree add` 的分支参数只有短旗标 `-b`（新建）/ `-B`（重置并新建）——
 * 本入口的 `--branch` 属于本工具，原样透传会被 git 判成 `unknown option`（退 129，
 * ISSUE #6407 的现场）。纯函数：给用例一个能直接断言的 argv，不必真建树。
 *
 * @param {{ target: string, branch?: string | null, detach?: string | null }} input
 * @returns {string[]}
 */
export function worktreeAddArgs({ target, branch = null, detach = null }) {
  if (branch) {
    return ["worktree", "add", target, "-b", branch];
  }
  if (detach) {
    return ["worktree", "add", target, "--detach", detach];
  }
  return ["worktree", "add", target];
}

/**
 * @typedef {{ ok: true, target: string, branch: string | null, detach: string | null, setup: boolean }} ParsedWorktreeAddArgs
 * @typedef {{ ok: false, message: string }} InvalidWorktreeAddArgs
 * @typedef {ParsedWorktreeAddArgs | InvalidWorktreeAddArgs} WorktreeAddArgsResult
 */

/**
 * 解析本工具自己的 argv：`--branch` / `--detach` 互斥，`--setup` 是建树后
 * 是否跑初始化的开关（与 git 无关，不参与 {@link worktreeAddArgs}）。
 *
 * @param {string[]} argv
 * @returns {WorktreeAddArgsResult}
 */
export function parseWorktreeAddArgs(argv) {
  const rest = [...argv];
  const branchAt = rest.indexOf("--branch");
  const detachAt = rest.indexOf("--detach");
  const setup = rest.includes("--setup");
  const target = rest[0];
  if (!target || target.startsWith("-")) {
    return {
      ok: false,
      message: "用法：pnpm worktree:add .worktrees/<名> [--branch <名>|--detach <ref>] [--setup]\n",
    };
  }
  if (branchAt !== -1 && detachAt !== -1) {
    return {
      ok: false,
      message: "[worktree:add] --branch 与 --detach 互斥，一次只选一种。\n",
    };
  }
  const branch = branchAt === -1 ? null : String(rest[branchAt + 1] ?? "");
  const detach = detachAt === -1 ? null : String(rest[detachAt + 1] ?? "");
  if (!branch && branchAt !== -1) {
    return { ok: false, message: "[worktree:add] --branch 少了分支名。\n" };
  }
  if (!detach && detachAt !== -1) {
    return { ok: false, message: "[worktree:add] --detach 少了起点引用。\n" };
  }
  return { ok: true, target, branch, detach, setup };
}

/**
 * @typedef {{ ok: boolean, failed: { label: string, args: string[] } | null, status: number | null, stderr: string }} WorktreeSetupResult
 */

/**
 * 建树成功后的提示与退出码（纯函数：main 只负责写 stdout/stderr）。
 * 未给 `--setup` 时给出「最小可运行初始化」三步与缺 `.env` 的后果；给了则根据
 * `init` 读数给出完成提示或失败兜底（失败退 1，worktree 仍保留）。
 *
 * @param {string} target
 * @param {{ setup?: boolean, init?: WorktreeSetupResult | null }} [options]
 * @returns {{ code: number, stdout: string, stderr: string }}
 */
export function formatWorktreeCreated(target, { setup = false, init = null } = {}) {
  const resolvedTarget = path.resolve(target);
  const lines = [`[worktree:add] ✓ ${resolvedTarget}\n`];
  let stderr = "";
  let code = 0;
  if (setup) {
    if (init?.ok) {
      lines.push(
        "[worktree:add] ✓ 初始化完成：pnpm install --frozen-lockfile → pnpm env:init → pnpm db:push\n" +
          `[worktree:add] 起 dev：cd "${resolvedTarget}" && pnpm dev\n`,
      );
    } else {
      const failed = init?.failed ?? { label: "初始化", args: [] };
      stderr =
        `[worktree:add] ✗ 初始化失败（${failed.label}：pnpm ${failed.args.join(" ")} 退 ${String(init?.status ?? null)}）` +
        `${init?.stderr ? `\n${init.stderr.trim()}` : ""}\n` +
        `[worktree:add] worktree 已建好，可在新树里手工重跑：cd "${resolvedTarget}" && ${setupCommandLine()}\n`;
      code = 1;
    }
  } else {
    lines.push(
      "[worktree:add] 新树初始化（.env 不入库；缺 .env 起 dev 会报 Invalid environment variables）：\n" +
        `[worktree:add]   cd "${resolvedTarget}" && ${setupCommandLine()}\n` +
        "[worktree:add]   或建树时加 --setup 自动跑完这三步（不要指向主检出的 node_modules）\n",
    );
  }
  if (code === 0) {
    lines.push(
      "[worktree:add] 功能完成当次清理：pnpm worktree:remove <路径> → git worktree prune（先摘 worktree、再删分支）\n",
    );
  }
  return { code, stdout: lines.join(""), stderr };
}

/** @param {string[]} argv */
function main(argv) {
  const parsed = parseWorktreeAddArgs(argv);
  if (!parsed.ok) {
    process.stderr.write(parsed.message);
    return 2;
  }
  const { target, branch, detach, setup } = parsed;
  const verdict = checkWorktreeLocation({
    target,
    root: ROOT,
    gitDir: resolveGitDir(ROOT) ?? "",
  });
  if (!verdict.ok) {
    process.stderr.write(`[worktree:add] ✗ ${verdict.reason}\n`);
    return 2;
  }
  if (fs.existsSync(target)) {
    if (hasDependencyLink(target)) {
      process.stderr.write(
        `[worktree:add] ✗ ${target}/node_modules 是指向主检出的链接 ⇒ 拒绝建树\n` +
          "（git worktree remove --force 会沿链接删空主检出依赖，硬规则 30）\n",
      );
      return 2;
    }
    process.stderr.write(`[worktree:add] ✗ ${target} 已存在，拒绝覆盖。\n`);
    return 2;
  }
  const res = runGateStep("git", worktreeAddArgs({ target, branch, detach }), {
    cwd: ROOT,
    timeoutMs: 120_000,
    echo: true,
  });
  if (res.status !== 0) {
    process.stderr.write(
      `[worktree:add] git worktree add 退 ${String(res.status)}：${res.stderr}\n`,
    );
    return 1;
  }
  const init = setup ? runWorktreeSetup(target) : null;
  const notice = formatWorktreeCreated(target, { setup, init });
  writeStdout(notice.stdout);
  if (notice.stderr) {
    process.stderr.write(notice.stderr);
  }
  return notice.code;
}

/**
 * `--setup` 的最小可运行初始化步骤（顺序即执行序）：装依赖 → 生成/补齐 `.env` →
 * 同步本地库结构。`pnpm install --frozen-lockfile` 放在最前：`db:push` 需要
 * `node_modules` 里的 drizzle-kit，而 `env:init` 是纯 Node 脚本、放中间不影响。
 *
 * @returns {Array<{ label: string, args: string[] }>}
 */
export function worktreeSetupPlan() {
  return [
    { label: "安装依赖", args: ["install", "--frozen-lockfile"] },
    { label: "生成/补齐 .env", args: ["env:init"] },
    { label: "同步本地库结构", args: ["db:push"] },
  ];
}

/** 把初始化三步拼成一行可照抄的命令串（提示与失败兜底共用一份）。 */
function setupCommandLine() {
  return worktreeSetupPlan()
    .map((step) => `pnpm ${step.args.join(" ")}`)
    .join(" && ");
}

/**
 * @typedef {{ ok: boolean, status?: number | null, stderr?: string }} SetupRunResult
 * @typedef {(args: string[], cwd: string) => SetupRunResult} SetupRunner
 */

/**
 * 在新建的 worktree 里跑最小可运行初始化；任一步失败立即停并返回结构化读数。
 * `run` 可注入：用例用它断言调用顺序 / cwd / 失败短路，不真的起 pnpm。
 *
 * @param {string} target 新树路径
 * @param {{ run?: SetupRunner }} [options]
 * @returns {{ ok: boolean, failed: { label: string, args: string[] } | null, status: number | null, stderr: string }}
 */
export function runWorktreeSetup(target, { run } = {}) {
  const cwd = path.resolve(target);
  /** @type {SetupRunner} */
  const invoke =
    run ??
    ((args, dir) =>
      runPnpmSync(args, {
        cwd: dir,
        stdio: "inherit",
        timeoutMs: 600_000,
      }));
  for (const step of worktreeSetupPlan()) {
    const result = invoke(step.args, cwd);
    if (!result.ok) {
      return {
        ok: false,
        failed: step,
        status: result.status ?? null,
        stderr: result.stderr ?? "",
      };
    }
  }
  return { ok: true, failed: null, status: 0, stderr: "" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
