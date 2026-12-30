#!/usr/bin/env node
/**
 * doctor.mjs —— 开发期环境健康的**汇总读数**（ISSUE #5448，`pnpm doctor:env`）。
 *
 * ## 它回答的那一问
 *
 * 「我这个检出全不全、能不能直接开工。」此前这件事只能照
 * `docs/standards/15-附录.md` §15.5 那张速读路径**逐条手敲**，而每一步的失败形态
 * 彼此不同、**都不报「我缺了」**：`node_modules` 里装坏的原生件（硬规则 9）、
 * `.env` 的三种态、库表、git hooks、python-venv、`.mcp.json` 四个 server 各自的前提。
 *
 * ## 它是读数，不是判据
 *
 * 十一项**全部转调既有入口**（清单与转调对象在 `doctor-checks.mjs` 文件头），本入口
 * 只做三件事：跑一遍 → 归一成三态 → 给下一步。判据仍只有一份出处
 * （`scripts/gates/**` 与 `.githooks/pre-commit`），doctor 不是第二套判定 ——
 * 它**不进 pre-commit**，也**不许**被读成「跑过了就等于环境好了」。
 *
 * ## 三态与退码（与 `agent:index` 逐条对齐）
 *
 * | 态       | 含义                         | 退码 |
 * | -------- | ---------------------------- | ---- |
 * | `ok`     | 这一项量到了、而且是好的     | 0    |
 * | `缺`     | 量到了、缺（附可执行下一步） | 1    |
 * | `没量到` | 拿不到读数（附原因）         | 2    |
 *
 * 汇总退码取十一项的**最坏值**（`没量到` 压 `缺` 压 `ok`）—— 一份「`.env` 缺 + 检索 MCP
 * 没量到」的读数退 1 会让人以为「修完 `.env` 就好了」，而那一项连查都没查成。
 * **`没量到` 绝不落成 `ok`**：那是本单要治的那种静默。
 *
 * ## `--fix` 只做三件幂等且已确定的事
 *
 * 接回 git hooks（`scripts/install-git-hooks.mjs`）、`pnpm env:init`、
 * `pnpm setup:comfy-cli-venv`。**一次也不跑 `pnpm install`** —— 硬规则 9：dev server
 * 在跑时安装会让原生模块被活进程锁死、EPERM 连锁失败。装不装、什么时候装由人决定，
 * doctor 只把「要不要装」念出来。
 *
 * 另有两件**显式点名**才做的扩展（#6279）：`--fix-index`（建检索索引）与
 * `--fix-db`（补迁移账本，只跑 `db:migrate`，不跑 `db:push`）；两者支持 `--dry-run`，
 * 且都不进入默认 `--fix`。
 *
 * 用法：
 *   pnpm doctor:env            只读体检（默认）
 *   pnpm --silent doctor:env --json
 *                              机器读（`{ code, counts, items }`；`--json` 自动关回显，
 *                              pnpm 的 `$ node` banner 要靠 `--silent` 避开，或直接
 *                              `node scripts/doctor/doctor.mjs --json`）
 *   pnpm doctor:env --fix      先把三件幂等的事做掉，再重新体检一遍
 *   pnpm doctor:env --fix-index [--dry-run]
 *   pnpm doctor:env --fix-db [--dry-run]
 *                              显式扩展：建索引 / 补迁移；`--dry-run` 只打印命令
 *
 * 退出码：0 = 十一项全 ok；1 = 有「缺」；2 = 有「没量到」或用法错。
 */
import path from "node:path";
import process from "node:process";

import { combineStates, countStates, STATE_LABEL } from "./doctor-core.mjs";
import { runChecks } from "./doctor-checks.mjs";
import { appliedMigrations, migrationFiles } from "./doctor-migrations.mjs";
import { runGateStep, runPnpmSync } from "../launcher-core/shell.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[doctor]";

/** `--fix` 能做的那三件事（顺序固定；每一件都是幂等的）。 */
export const FIX_ACTIONS = [
  {
    id: "hooks",
    title: "接回提交门槛（core.hooksPath=.githooks）",
    /** @param {string} root @returns {{ok: boolean, note: string}} */
    run: (/** @type {string} */ root) => {
      const res = runGateStep(process.execPath, ["scripts/install-git-hooks.mjs"], {
        cwd: root,
        timeoutMs: 120_000,
      });
      return { ok: res.ok, note: firstLines(res.stdout || res.stderr) };
    },
  },
  {
    id: "env",
    title: "生成 / 补齐 .env",
    run: (/** @type {string} */ root) => {
      const res = runGateStep(process.execPath, ["scripts/devtools/env-init.mjs"], {
        cwd: root,
        timeoutMs: 120_000,
      });
      return { ok: res.ok, note: firstLines(res.stdout || res.stderr) };
    },
  },
  {
    id: "python-venv",
    title: "准备 comfy-cli 的 Python venv",
    run: (/** @type {string} */ root) => {
      const res = runPnpmSync(["exec", "node", "scripts/devtools/setup-comfy-cli-venv.mjs"], {
        cwd: root,
        timeoutMs: 900_000,
      });
      return { ok: res.ok, note: firstLines(res.stdout || res.stderr) };
    },
  },
];

/**
 * `--fix-db` 的前置读数：只有「账本量到了、且确实少于迁移文件」才跑 `db:migrate`。
 * 账本读不到（库没建 / 表没建）不自动迁移 —— 那是另一类前提，不是「补几份迁移」。
 *
 * @param {string} root
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{skip: boolean, note: string}}
 */
export function migrationFixState(root, env = process.env) {
  const files = migrationFiles(root, env);
  const applied = appliedMigrations(root, env["DATABASE_URL"]);
  if (applied === null) {
    return { skip: true, note: "迁移账本读不到（库 / 表没建）⇒ 不自动执行 db:migrate" };
  }
  if (applied >= files.length) {
    return { skip: true, note: `迁移已齐（${applied}/${files.length}），无需 db:migrate` };
  }
  return { skip: false, note: `待应用 ${files.length - applied} 份迁移` };
}

/**
 * 显式扩展动作（#6279）：**不进默认 `--fix`**，必须由人点名。
 * `command` 是 `--dry-run` 打印的那一行（与人手敲的 pnpm 入口同形）。
 */
export const EXTRA_FIX_ACTIONS = [
  {
    command: "pnpm agent:index --init",
    flag: "--fix-index",
    id: "index",
    title: "建检索索引（agent:index --init）",
    run: (/** @type {string} */ root) => {
      const res = runPnpmSync(["agent:index", "--init"], { cwd: root, timeoutMs: 300_000 });
      return { ok: res.ok, note: firstLines(res.stdout || res.stderr) };
    },
  },
  {
    command: "pnpm db:migrate",
    flag: "--fix-db",
    id: "db",
    title: "补迁移账本（db:migrate；不跑 db:push）",
    run: (/** @type {string} */ root) => {
      const state = migrationFixState(root);
      if (state.skip) {
        return { ok: true, note: state.note };
      }
      const res = runPnpmSync(["db:migrate"], { cwd: root, timeoutMs: 300_000 });
      return { ok: res.ok, note: firstLines(res.stdout || res.stderr) };
    },
  },
];

/**
 * 取一段输出的前两行（`--fix` 的每一步都可能打十几行）。
 *
 * @param {string} text
 * @returns {string}
 */
function firstLines(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .slice(0, 2)
    .join(" / ");
}

/**
 * 三种退码各自的结论句。三句话**不许同形**：`没量到` 既不是绿、也不是「坏了」，
 * 写成前两者中任一句都会把人送去查一件没人查过的事（同 `check-deps-freshness` 的
 * 「没跑起来 ≠ 判出失败」那条口径）。
 *
 * @param {number} code
 * @param {{missing: number, unknown: number}} counts
 * @returns {string}
 */
export function summaryText(code, counts) {
  if (code === 0) {
    return "全部 ok —— 这个检出可以直接开工";
  }
  if (code === 1) {
    return `有 ${counts.missing} 项缺（照上面的 → 走；有依赖项时先 pnpm deps:guard 再装）`;
  }
  return `有 ${counts.unknown} 项没量到 —— 这一档不是绿，也不是「坏了」（原因已逐条念出）`;
}

/**
 * 把一个读数渲染成人读的三行（标签 + 标题 / 读数详情 / 下一步）。
 *
 * @param {import("./doctor-core.mjs").DoctorItem} it
 * @returns {string[]}
 */
export function renderItem(it) {
  const label = STATE_LABEL[it.state];
  const lines = [`${TAG} [${label}] ${it.title}`];
  if (it.detail) {
    lines.push(`${TAG}        ${it.detail}`);
  }
  for (const next of it.next) {
    lines.push(`${TAG}        → ${next}`);
  }
  return lines;
}

/**
 * 主流程（可注入 checks，供用例直接喂形状）。
 *
 * @param {string[]} [argv]
 * @param {{root?: string, checks?: (root: string) => Promise<import("./doctor-core.mjs").DoctorItem[]>, fix?: boolean}} [opts]
 * @returns {Promise<number>} 退出码
 */
export async function main(argv = process.argv.slice(2), opts = {}) {
  const known = new Set([
    "--json",
    "--fix",
    "--fix-index",
    "--fix-db",
    "--dry-run",
    "--help",
    "-h",
  ]);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${unknown.join(" / ")} —— 本入口只认 --json / --fix / --fix-index / --fix-db / --dry-run；` +
        "拼错的旗标不会生效，退 2 表示这次什么都没查（不是「已就绪」）\n",
    );
    return 2;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "用法：\n" +
        "  pnpm doctor:env            只读体检（默认）\n" +
        "  pnpm doctor:env --json     机器读（code / counts / items）\n" +
        "    机器读要 stdout 只有 JSON：用 `pnpm --silent doctor:env --json`\n" +
        "    （或 `node scripts/doctor/doctor.mjs --json`）—— pnpm banner 不归本脚本管\n" +
        "  pnpm doctor:env --fix      先做三件幂等的事（接 hooks / env:init / comfy-cli venv），再体检\n" +
        "  pnpm doctor:env --fix-index [--dry-run]  显式建检索索引（agent:index --init）\n" +
        "  pnpm doctor:env --fix-db [--dry-run]     显式补迁移账本（只跑 db:migrate）\n" +
        "退出码：0 = 全 ok；1 = 有缺；2 = 有没量到或用法错\n",
    );
    return 0;
  }
  const root = opts.root ?? ROOT;
  const json = argv.includes("--json");
  const dryRun = argv.includes("--dry-run");
  const runDefaultFix = opts.fix ?? argv.includes("--fix");
  const extraFixes = EXTRA_FIX_ACTIONS.filter((action) => argv.includes(action.flag));
  if (dryRun && !runDefaultFix && extraFixes.length === 0) {
    process.stderr.write(`${TAG} --dry-run 只在 --fix / --fix-index / --fix-db 同场时有意义\n`);
    return 2;
  }
  /* 机器读只留 JSON：命令回显（`>>> pnpm -v`）默认走 stdout，会让 `JSON.parse(stdout)`
   * 直接失败（#6272）。pnpm 自己那行 `$ node …` banner 由调用方用 `--silent` 或
   * 直接 `node` 入口避开；工具能关的那一半在这里关掉。 */
  if (json) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }

  if (runDefaultFix || extraFixes.length > 0) {
    for (const action of FIX_ACTIONS) {
      if (!runDefaultFix) {
        continue;
      }
      if (dryRun) {
        if (!json) {
          process.stdout.write(`${TAG} --dry-run：跳过 ${action.title}（幂等动作，不执行）\n`);
        }
        continue;
      }
      if (!json) {
        process.stdout.write(`${TAG} --fix：${action.title} …\n`);
      }
      const result = action.run(root);
      if (!json) {
        process.stdout.write(
          `${TAG} --fix：${result.ok ? "已做" : "没做成"}（${action.id}）${result.note ? ` · ${result.note}` : ""}\n`,
        );
      }
    }
    for (const action of extraFixes) {
      if (dryRun) {
        if (!json) {
          const note = action.id === "db" ? ` · ${migrationFixState(root).note}` : "";
          process.stdout.write(`${TAG} --dry-run：${action.command}${note}\n`);
        }
        continue;
      }
      if (!json) {
        process.stdout.write(`${TAG} --fix：${action.title} …\n`);
      }
      const result = action.run(root);
      if (!json) {
        process.stdout.write(
          `${TAG} --fix：${result.ok ? "已做" : "没做成"}（${action.id}）${result.note ? ` · ${result.note}` : ""}\n`,
        );
      }
    }
    if (!json) {
      /* 这一行必须念：`--fix` 一次也不碰依赖，而「没装依赖」恰恰是最常见的那一缺。 */
      process.stdout.write(
        `${TAG} --fix 不碰依赖安装（硬规则 9：服务在跑时 install 会 EPERM 锁死）—— 要不要装见下面那一项\n`,
      );
    }
  }

  const items = await (opts.checks ?? runChecks)(root);
  const code = combineStates(items);
  const counts = countStates(items);

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          code,
          counts,
          items: items.map((it) => ({
            id: it.id,
            title: it.title,
            state: it.state,
            detail: it.detail,
            next: it.next,
          })),
        },
        null,
        2,
      )}\n`,
    );
    return code;
  }

  process.stdout.write(`${TAG} 只读体检（十一项全部转调既有入口；它不是门禁，跑过 ≠ 环境好了）\n`);
  for (const it of items) {
    for (const line of renderItem(it)) {
      process.stdout.write(`${line}\n`);
    }
  }
  const summary = summaryText(code, counts);
  process.stdout.write(`${TAG} 结论：${summary}\n`);
  process.stdout.write(
    `${TAG} 计数：ok ${counts.ok} / 缺 ${counts.missing} / 没量到 ${counts.unknown}（共 ${counts.total}）\n`,
  );
  if (code !== 0) {
    process.stdout.write(
      `${TAG} 下一步：能自动做的三件（接 hooks / env:init / comfy-cli venv）用 \`pnpm doctor:env --fix\`；` +
        "机器读用 `pnpm doctor:env --json`\n",
    );
  }
  return code;
}

/* 三态 → 退码的表只在 `doctor-core.mjs` 里定义一次；这里**不**再 re-export
 * （调用方要它就去找那个模块），打印层只用 `STATE_LABEL` 与 `combineStates`。 */

// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(await main());
}
