export { shellSyntaxWarning } from "./console-catalog-parts";
export {
  CONSOLE_ACTIONS,
  isActionPreset,
  isCommandPreset,
  type ConsoleActionId,
  type ConsoleActionPreset,
  type ConsoleCommandPreset,
  type ConsolePreset,
  type ConsolePresetGroup,
} from "./console-preset-types";

import { AI_FILM_PRESET_GROUP } from "./console-action-presets";
import {
  isCommandPreset,
  type ConsoleCommandPreset,
  type ConsolePreset,
  type ConsolePresetGroup,
} from "./console-preset-types";

// ── 应用内控制台的**命令目录**（纯叶子：零 IO、零 React、零 server-only）─────
//
// 用户侧诉求（ISSUE #1327）：界面上做个控制台，能直接跑那些「本来要另开一个
// 终端窗口敲」的操作 —— 跑一遍质量门禁、推一次 schema、查一段 git 历史……
// 于是这里回答两个问题，且**只回答这两个**：
//   1. 有哪些预设命令（`CONSOLE_PRESETS`）——分组、标签、argv、说明；
//   2. 用户敲的那一行**合不合法**（`parseConsoleLine`）。
//
// 为什么是「预设 + 自由行」而不是「只放几个按钮」：真去开终端的人要的正是
// 临时拼一条命令（`git log --oneline -20`、`pnpm exec vitest run <文件>`），
// 只给按钮等于把「开终端」换成「去改代码加按钮」。所以自由行是主线，
// 预设是它的**快捷方式**（点一下把命令填进输入框，而不是绕开输入框直接跑）。
//
// 安全边界见 `console-guard.ts` 的文件头（回环闸门）：**这条链能执行任意本机
// 命令，因此它的守卫是「谁能到达这个路由」而不是「命令里有没有某个词」**。
// 本模块刻意不做「危险命令黑名单」—— 那种黑名单既拦不住 `node -e "..."`，
// 又会让用户以为它拦得住（同 §12.18 的判断反模式：会静默失效的清单）。

/** 预设命令表。
 *
 * 口径：只列**这个仓库里真实存在**的入口（`package.json` 的 scripts 或
 * `scripts/*.mjs`），不列「你应该装个 xxx 然后用」——预设是快捷方式，
 * 不是教程。命令一律写成 `pnpm exec` / `node` 的显式形态，与 AGENTS 硬规则 1
 * 同源（本项目禁止 npx / npm run：npm 11.19 解析 typescript 别名链会崩）。
 */
export const CONSOLE_PRESETS: Array<ConsolePresetGroup> = [
  AI_FILM_PRESET_GROUP,
  {
    id: "quality",
    label: "质量门禁",
    hint: "提交前自查；与 .githooks/pre-commit 同一套判据来源",
    items: [
      {
        id: "typecheck",
        label: "类型检查",
        command: "pnpm exec tsc --noEmit",
        desc: "全仓类型检查（与 pre-commit 组 A 同一条命令）",
      },
      {
        id: "lint",
        label: "Lint",
        command: "pnpm run lint",
        desc: "eslint 零警告口径，扫描范围见 package.json 的 lint 脚本",
      },
      {
        id: "test",
        label: "全部测试",
        command: "pnpm test",
        desc: "vitest 全量（按 vitest.config.ts 的预算并发）",
      },
      {
        id: "test-coverage",
        label: "覆盖率",
        command: "pnpm test:coverage",
        desc: "全量测试 + 覆盖率报告（各子域门槛见规范 §18.6）",
      },
      {
        id: "check-all",
        label: "一键质量门禁",
        command: "pnpm check:all",
        desc: "scripts/gates/quality-gate.mjs：本地跑一遍完整门禁",
      },
      {
        id: "check",
        label: "lint + 类型检查",
        command: "pnpm run check",
        desc: "两条最常红的门禁一把跑（eslint + tsc，不发测试）",
      },
      {
        id: "format-check",
        label: "格式检查",
        command: "pnpm run format:check",
        desc: "oxfmt 检查（不改文件）",
      },
      {
        id: "format-write",
        label: "格式化",
        command: "pnpm run format:write",
        desc: "oxfmt 就地改文件；改完自己看一眼 diff",
      },
      {
        id: "lint-fix",
        label: "Lint 自动修",
        command: "pnpm run lint:fix",
        desc: "eslint --fix；修不掉的仍会以非零退出码报出来",
      },
      {
        id: "premerge",
        label: "合并前检查",
        command: "pnpm run check:premerge",
        desc: "平台侧 squash 合并不跑钩子，合之前本地跑一遍",
      },
    ],
  },
  {
    id: "db",
    label: "数据库",
    hint: "SQLite schema 的生成与应用；改完 schema.ts 走这里",
    items: [
      {
        id: "db-generate",
        label: "生成迁移",
        command: "pnpm db:generate",
        desc: "drizzle-kit generate：按 schema.ts 产出迁移文件",
      },
      {
        id: "db-push",
        label: "应用 schema",
        command: "pnpm db:push",
        desc: "把 schema 推到本地库（走 scripts/db/db-push.mjs 的共享内核）",
      },
      {
        id: "db-studio",
        label: "Drizzle Studio",
        command: "pnpm db:studio",
        desc: "起 Drizzle Studio 看库；注意它在跑期间不要 pnpm install",
      },
      {
        id: "db-migrate",
        label: "跑迁移",
        command: "pnpm run db:migrate",
        desc: "按 drizzle/ 里的迁移文件推进库（与 db:push 两条路）",
      },
      {
        id: "db-backup",
        label: "备份数据库",
        command: "pnpm run db:backup",
        desc: "改库前先留一份；跨机迁移与 WAL 恢复见 guide-database-backup",
      },
    ],
  },
  {
    id: "dev",
    label: "启动与端口",
    hint: "工具链与启动前置，都是只读或幂等的",
    items: [
      {
        id: "toolchain",
        label: "工具链自查",
        command: "pnpm run check:toolchain",
        desc: "corepack / pnpm 三形态探测（起不来时先跑它）",
      },
      {
        id: "env-init",
        label: "初始化 .env",
        command: "pnpm run env:init",
        desc: "按 .env.example 生成 .env（缺三项非空时会挡在启动前）",
      },
      {
        id: "deps-freshness",
        label: "依赖新鲜度",
        command: "pnpm run check:deps-freshness",
        desc: "开工前先跑：别在旧依赖树上改代码与跑门禁（硬规则 25）",
      },
      {
        id: "app-version",
        label: "应用版本对齐",
        command: "pnpm run check:app-version",
        desc: "package.json 与 src-tauri 的版本号是否一致",
      },
    ],
  },
  {
    id: "git",
    label: "版本库",
    hint: "只读的历史与状态查询；写操作请走 PR 流程（规范 §13.6）",
    items: [
      {
        id: "git-status",
        label: "工作区状态",
        command: "git status -sb",
        desc: "当前分支、改动与未跟踪文件",
      },
      {
        id: "git-log",
        label: "最近提交",
        command: "git log --oneline -20",
        desc: "最近 20 条提交（一行一条）",
      },
      {
        id: "git-branch",
        label: "本地分支",
        command: "git branch -vv",
        desc: "本地分支及其上游跟踪关系",
      },
      {
        id: "git-diff-stat",
        label: "改动统计",
        command: "git diff --stat",
        desc: "未暂存改动的文件与行数统计",
      },
      {
        id: "git-remote",
        label: "远端配置",
        command: "git remote -v",
        desc: "远端仓库地址（提 PR / 查上游时用）",
      },
      {
        id: "git-diff",
        label: "未暂存改动",
        command: "git diff",
        desc: "逐行看改了哪（改动统计只有文件与行数）",
      },
      {
        id: "git-current-branch",
        label: "当前分支名",
        command: "git rev-parse --abbrev-ref HEAD",
        desc: "一行只回分支名，适合贴进别的命令或说明",
      },
      {
        id: "git-log-stat",
        label: "最近提交带改动",
        command: "git log --stat -3",
        desc: "最近 3 条提交各自碰了哪些文件、改了多少行",
      },
      {
        id: "git-show-head",
        label: "HEAD 改了什么",
        command: "git show --stat HEAD",
        desc: "最新一条提交的说明与改动面",
      },
      {
        id: "git-worktree-list",
        label: "工作树清单",
        command: "git worktree list",
        desc: "复算基线（check:base）会临时建 worktree，用它能看出有没有残留",
      },
    ],
  },
  {
    id: "diag",
    label: "诊断",
    hint: "出问题时先看这些；日志实际落在 log/ 的哪个分区见规范 launch-and-build §4",
    items: [
      {
        id: "port-vectors",
        label: "端口推导自检",
        command: "node scripts/gates/check-app-port-vectors.cjs",
        desc: "四语言（Node / PowerShell / Python / Rust）读同一份校验向量，任一侧漂移即报错",
      },
      {
        id: "node-version",
        label: "Node 版本",
        command: "node -v",
        desc: "当前 Node 版本（pnpm 版本看「工具链自查」）",
      },
      {
        id: "base-batch",
        label: "门禁基线复算",
        command: "pnpm run check:base:batch",
        desc: "被判据拦下又确信「不是我改的」时先跑它；单条用 node scripts/gates/base-check.mjs <门禁名>",
      },
      {
        id: "standalone-contents",
        label: "产物内容自检",
        command: "node scripts/gates/check-standalone-contents.cjs",
        desc: "构建后必跑：同时查「不该进产物的」与「必须在场的运行时脚本」",
      },
      {
        id: "ui-primitives",
        label: "UI 基元自检",
        command: "pnpm run ui:primitives",
        desc: "手写 <button> / 自建 portal / 自写 spinner 的棘轮判据",
      },
      {
        id: "theme-check",
        label: "主题色自检",
        command: "pnpm run theme:check",
        desc: "颜色是否绕过 token（加 --report 看逐处清单）",
      },
    ],
  },
  {
    id: "docs",
    label: "规范与文档",
    hint: "文档引用、生成物与设计契约的同步判据；这一组全是只读检查",
    items: [
      {
        id: "doc-check",
        label: "文档引用核对",
        command: "pnpm run doc:check",
        desc: "把文档里的占位符（端口 / 文件名 / 数量）与源码实测值对一遍",
      },
      {
        id: "docs-check",
        label: "API 文档生成与自检",
        command: "pnpm run docs:check",
        desc: "生成一份 API 文档并自检（跑得通 / 骨架齐全 / 可移植）；产物不在 git 里，本地不必跑",
      },
      {
        id: "overlay-z",
        label: "浮层层级自检",
        command: "pnpm run ui:overlay-z",
        desc: "浮层 z 层级是否都走刻度表（加 --report 看逐处清单）",
      },
      {
        id: "file-structure",
        label: "文件结构硬规则",
        command: "node scripts/gates/check-file-structure.cjs",
        desc: "R1–R14 一次跑完（命名 / 目录归属 / 长度棘轮 / 注释语言）",
      },
    ],
  },
  {
    id: "e2e",
    label: "端到端与产物",
    hint: "真浏览器那档与构建产物；比单测慢，按需跑",
    items: [
      {
        id: "e2e-dry",
        label: "e2e 试跑",
        command: "pnpm run test:e2e:dry",
        desc: "只列出这次会跑哪些 e2e 场景，不起浏览器（改完 e2e 先看一眼）",
      },
      {
        id: "build-tracked-dry",
        label: "构建试跑",
        command: "pnpm run build:tracked:dry",
        desc: "只列出构建链会碰哪些文件，不真构建",
      },
      {
        id: "analyze",
        label: "产物体积分析",
        command: "pnpm run analyze",
        desc: "跑一次构建并出 bundle 报告（分钟级，跑完在页面里看）",
      },
    ],
  },
];

/** 全部预设的展平表（按 id 取值用）。 */
export function allPresets(): Array<ConsolePreset> {
  return CONSOLE_PRESETS.flatMap((group) => group.items);
}

/** 仅命令型预设（可送入 `parseConsoleLine` 的那部分）。 */
export function commandPresets(): Array<ConsoleCommandPreset> {
  return allPresets().filter(isCommandPreset);
}

/** 一次「命令行 → 待执行计划」的解析结果。 */
export type ParsedConsoleLine =
  | {
      /** 交给 `spawn` 的参数数组（逐项，**不经过 shell 二次解析**）。 */
      args: Array<string>;
      /** 供界面回显与实际执行对齐的规范化命令行。 */
      display: string;
      /** 交给 `spawn` 的可执行文件。 */
      file: string;
      ok: true;
    }
  | { ok: false; reason: string };

/**
 * 把用户敲的一行拆成 `file + args`（**不走 shell**）。
 *
 * 为什么不用 `shell: true` / `cmd /c`：那等于让引号、通配符、`&&`、重定向、
 * 变量展开都交给平台的 shell 解析器，而两套解析器的规则不同（`cmd` 认 `%VAR%`、
 * `sh` 认 `$VAR`、`^` 转义只有 cmd 有）—— 同一行在 Windows 与 POSIX 上会跑出
 * 不同的东西，而界面只能有一份「回显的命令」。这里只认**空格分段的引号语法**
 * （单引号与双引号都支持，反斜杠转义引号），拼不出 `;` / `|` / `>` 这类
 * 控制符的语义 —— 要那类语义就写个小脚本（`node -e` / `scripts/*.mjs`），
 * 而不是在输入框里叠一层 shell。
 *
 * 判据表（也是单测夹具）：
 *   · `pnpm exec tsc --noEmit`      → file=pnpm, args=["exec","tsc","--noEmit"]
 *   · `echo "a b" 'c d'`            → file=echo, args=["a b","c d"]
 *   · `echo a\ b`                   → file=echo, args=["a b"]
 *   · `` (空 / 全空白)              → ok:false, reason=「命令为空」
 *   · `echo "未闭合`                → ok:false, reason=「引号未闭合」
 */
export function parseConsoleLine(line: string): ParsedConsoleLine {
  const raw = line.trim();
  if (!raw) {
    return { ok: false, reason: "命令为空" };
  }

  const tokens: Array<string> = [];
  let current = "";
  /** 当前 token 是否已经「开过头」：空引号 `''` 也是一个合法空参数。 */
  let started = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (quote) {
      if (ch === quote) {
        quote = null;
        continue;
      }
      if (ch === "\\" && quote === '"' && raw[i + 1] === '"') {
        current += '"';
        i++;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    /* 转义只做一件有用的事：让空格（或引号）能出现在同一个参数里。
     * 先取出再判 `!== undefined`，而不是非空断言 —— 「末尾那个反斜杠后面
     * 什么都没有」是真实输入，此时它只是个普通字符，不该断言必然存在。 */
    const escaped = raw[i + 1];
    if (ch === "\\" && escaped !== undefined) {
      current += escaped;
      i++;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }

  if (quote) {
    return { ok: false, reason: `引号未闭合（缺少配对的 ${quote}）` };
  }
  if (started) {
    tokens.push(current);
  }
  if (tokens.length === 0) {
    return { ok: false, reason: "命令为空" };
  }
  const [file, ...args] = tokens;
  if (file === undefined) {
    return { ok: false, reason: "命令为空" };
  }
  return { ok: true, file, args, display: [file, ...args].join(" ") };
}
