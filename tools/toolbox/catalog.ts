/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * 独立工具台 · 工具目录（ISSUE #6219）。
 *
 * 两路来源：
 * 1. `tools/**\/*.ps1`：用户入口，说明取文件头注释（`<# … #>`）；排除
 *    `tools/scripts/**` 与 `*.logic.ps1`（它们是逻辑件，不是入口）。
 * 2. 一份精选 `package.json` 脚本：说明优先取目标脚本文件头注释，取不到才用
 *    本文件里的兜底短句。只收**面向人的入口**，不收生命周期 / 内部脚本。
 *
 * 非 Windows 上 `.ps1` 入口不硬禁用：文件头写了「跨平台等价：pnpm …」的，
 * 直接使用等价命令；没写的标成 `win32`，由界面显示「仅 Windows」。
 *
 * ⚠️ 本文件是独立 Node 服务的一端（由 `tsx` 运行）—— 不 import Next / React。
 */
import fs from "node:fs";
import path from "node:path";

import { powershellHost } from "~/lib/process/executable-resolve";

export type ToolKind = "ps1" | "script";
export type ToolPlatform = "all" | "win32";

export type ToolEntry = {
  /** 文件头声明的跨平台等价命令（有就显示）。 */
  altCommand?: string;
  /** 可直接交给 parseConsoleLine 的命令行。 */
  command: string;
  danger: boolean;
  /** 完整注释说明（多行原文；界面按 pre-wrap 显示）。 */
  description: string;
  groupId: string;
  groupLabel: string;
  /** 稳定 id（运行接口只认它，不收任意命令行）。 */
  id: string;
  kind: ToolKind;
  /** 列表主名。 */
  label: string;
  longRunning: boolean;
  platform: ToolPlatform;
  /** 相对仓库根的来源（`tools/start/doctor.ps1` / `package.json#scripts.design:audit`）。 */
  source: string;
  /** 会写入 / 影响的目录、文件、数据库或注册表（只读工具为空）。 */
  targets: Array<string>;
};

export type ToolGroup = {
  hint: string;
  id: string;
  items: Array<ToolEntry>;
  label: string;
};

export type ToolCatalog = {
  generatedAt: string;
  groups: Array<ToolGroup>;
  platform: NodeJS.Platform;
};

type ScriptSpec = { description?: string; fallback: string; name: string };

const SCRIPT_GROUPS: Array<{
  hint: string;
  id: string;
  label: string;
  scripts: Array<ScriptSpec>;
}> = [
  {
    id: "design",
    label: "设计审计",
    hint: "按屏 / 按渲染态量设计契约；只出候选，不进硬闸",
    scripts: [
      {
        name: "design:audit",
        fallback: "逐界面设计审计的静态层：按屏读数 + 评审项候选（只看源码文本）",
      },
      {
        name: "design:audit:json",
        fallback: "同上的结构化输出（给人 / 脚本消费）",
      },
      {
        name: "design:audit:render",
        fallback: "渲染态层：起应用在真浏览器里逐屏量 axe / 焦点环 / 截断 / 命中区",
      },
    ],
  },
  {
    id: "quality",
    label: "质量门禁",
    hint: "提交前 / 合并前的本仓判据；与钩子同一批执行者",
    scripts: [
      { name: "check:toolchain", fallback: "工具链自检（node / pnpm 能不能用、装多久）" },
      { name: "lint", fallback: "oxlint 零警告（唯一 lint 判决口）" },
      {
        name: "typecheck",
        fallback: "全仓类型检查（tsc --noEmit）",
        /* 组合命令：第一个 node 目标是清旧生成物的辅助件，不能拿它的注释当说明。 */
        description: "全仓类型检查：先清 .next/types 旧生成物，再跑 tsc --noEmit。",
      },
      { name: "check", fallback: "lint + 类型检查两条一起跑" },
      { name: "test", fallback: "vitest 全量单测" },
      { name: "check:all", fallback: "本地完整质量门禁（quality-gate.mjs）" },
      { name: "check:premerge", fallback: "合并前复算（平台 squash 不跑本地钩子）" },
      { name: "format:check", fallback: "oxfmt 格式检查（不改文件）" },
      { name: "check:standalone", fallback: "standalone 产物两层检查（不该有的 / 必须有的）" },
      { name: "check:secrets", fallback: "被跟踪文字里的凭据形状扫描（只报位置，不回显内容）" },
      { name: "check:daily-attendance", fallback: "每日档出勤读数（在册 ≠ 出勤）" },
      { name: "check:scripts-types", fallback: "scripts 档 tsc 全量面的类型棘轮" },
      { name: "check:idempotency", fallback: "幂等写法判据（重复执行不应改变结果）" },
      { name: "check:comment-headers", fallback: "注释头形态检查（文件头 / 段落头）" },
      { name: "check:merged-side-loss", fallback: "合并有没有把一侧整份覆盖掉" },
    ],
  },
  {
    id: "governance",
    label: "治理与取证",
    hint: "许可证 / 诊断包 / 盘点类入口；会写文件的会二次确认",
    scripts: [
      { name: "license:check", fallback: "许可证履约检查（deny 清单 + 退出码）" },
      { name: "sbom:generate", fallback: "生成 SBOM（写到本机文件）" },
      { name: "diag:pack", fallback: "打一个本机诊断包（日志 / 环境读数）" },
      { name: "deps:triage", fallback: "依赖变更分诊（lockfile / 风险读数）" },
      { name: "version:set", fallback: "改产品版本号三处（package / tauri.conf / Cargo）" },
      { name: "tw4:scan", fallback: "Tailwind v4 迁移扫描（只读候选）" },
      { name: "theme:scan", fallback: "主题色扫描（只读候选）" },
      { name: "ui:primitives:report", fallback: "UI 基元复用报告（只读候选）" },
      { name: "code:dup-candidates", fallback: "跨文件重复候选（只出候选，不判定）" },
      { name: "doc:toc", fallback: "规范章节目录（标题 → 行号，可过滤）" },
    ],
  },
  {
    id: "env",
    label: "环境与诊断",
    hint: "起不来、依赖对不上、开工前先跑",
    scripts: [
      { name: "doctor:env", fallback: "开发期环境体检（十项三态 + 下一步）" },
      { name: "env:init", fallback: "生成 / 补齐本地 .env（随机密钥 + 本地 OAuth 占位值）" },
      { name: "env:preflight", fallback: ".env 预检的独立入口（与启动前预检同一份判据）" },
      { name: "check:deps-freshness", fallback: "依赖新鲜度（远端基线 / 本地安装是否对得上）" },
      { name: "deps:guard", fallback: "装依赖前的安全闸（本检出应用在跑时拦下）" },
      { name: "deps:unused", fallback: "未使用依赖 / 未引用文件 / 幽灵依赖只读盘点" },
      { name: "agent:index", fallback: "本地代码索引就绪读数（--init 才建索引）" },
      { name: "status:checkout", fallback: "本检出状态（分支 / 脏文件 / 在跑实例）" },
      { name: "inspect:runtime", fallback: "运行期读数（进程 / 端口 / 库）" },
      { name: "logs", fallback: "按分区看日志（launcher / nextjs / services / tools）" },
      { name: "fetch:daily-shell", fallback: "从 CNB 每日档取纯壳并补齐本地快捷方式" },
    ],
  },
  {
    id: "docs",
    label: "规范与文档",
    hint: "文档引用、生成物与入口清单的同步判据",
    scripts: [
      { name: "doc:check", fallback: "文档里的引用 / 值与权威源一致" },
      { name: "doc:render", fallback: "把编辑态占位符渲染成原文（只写本机 docs/generated）" },
      { name: "doc:gen", fallback: "生成原文文档（doc:check + doc:render）" },
      { name: "docs:check", fallback: "API 文档生成与自检（按产物判成败）" },
      { name: "qoder:ignore:check", fallback: "代码索引排除表与生成器是否一致" },
    ],
  },
  {
    id: "test",
    label: "测试与取证",
    hint: "真浏览器 / 截图 / 性能 trace；多数是分钟级",
    scripts: [
      { name: "test:coverage", fallback: "全量测试 + 覆盖率报告" },
      { name: "test:e2e:dry", fallback: "E2E 干跑（只列计划，不起浏览器）" },
      { name: "a11y:pages", fallback: "页面级 a11y 审计（axe 全规则）" },
      { name: "screenshot", fallback: "截「改后真实运行」截图（明暗两态）" },
      { name: "perf:trace", fallback: "录一段页面性能 trace（按需取证）" },
      { name: "perf:report", fallback: "运行时性能采集汇总（LoAF / 长任务 / 慢交互）" },
      { name: "gates:which", fallback: "按改动面给出门禁 / 用例 / 规范阅读建议" },
      { name: "e2e:which", fallback: "按改动面给出相关 e2e spec 与复跑命令" },
    ],
  },
  {
    id: "build",
    label: "构建与发布",
    hint: "Next standalone / 桌面包 / 产物清理；会改产物",
    scripts: [
      { name: "build", fallback: "Next 生产构建（standalone）+ 剥私有输入 + 数产物 + 冒烟" },
      { name: "build:tracked:dry", fallback: "产物级护栏干跑（只列计划）" },
      { name: "package:portable", fallback: "组装免安装版 portable zip" },
      { name: "target:prune", fallback: "清 Rust 构建产物（磁盘吃紧时先跑）" },
      { name: "deps:prune", fallback: "清 pnpm 虚拟 store 里不在依赖图的残留" },
      { name: "check:app-version", fallback: "产品版本号三处同步检查" },
    ],
  },
  {
    id: "db",
    label: "数据库",
    hint: "改完 schema 之后；写库操作会二次确认",
    scripts: [
      { name: "db:push", fallback: "同步 Drizzle schema 到 db.sqlite（写库）" },
      { name: "db:migrate", fallback: "跑数据库迁移（写库）" },
      { name: "db:backup", fallback: "备份 SQLite（VACUUM INTO + 完整性校验）" },
      { name: "db:inspect", fallback: "只读查看库里的表 / 行数 / 迁移账本" },
    ],
  },
];

const PS1_GROUPS: Record<string, { hint: string; label: string }> = {
  start: { label: "启动与体检（Windows 入口）", hint: "与 pnpm 脚本等价的 Windows 双击入口" },
  build: { label: "构建与打包（Windows 入口）", hint: "会写产物；先确认目标" },
  docs: { label: "文档生成（Windows 入口）", hint: "生成原文 / API 文档" },
  "shadcn-registry": { label: "组件 Registry（Windows 入口）", hint: "启动本地 shadcn registry" },
  "database-studio": { label: "数据库工具（Windows 入口）", hint: "启动 Drizzle Studio" },
};

const DANGER_SCRIPTS = new Set([
  "agent:index",
  "build",
  "db:backup",
  "db:migrate",
  "db:push",
  "diag:pack",
  "doc:gen",
  "doc:render",
  "deps:prune",
  "fetch:daily-shell",
  "package:portable",
  "sbom:generate",
  "target:prune",
  "version:set",
]);

const LONG_SCRIPTS = new Set([
  "build",
  "check:all",
  "check:premerge",
  "design:audit:render",
  "diag:pack",
  "doc:gen",
  "perf:trace",
  "sbom:generate",
  "screenshot",
  "test",
  "test:coverage",
]);

const DANGER_PS1 = new Set([
  "Create-AppShortcut",
  "agent-index",
  "build-all",
  "build-standalone",
  "build-tauri-release",
  "clean-target",
  "fetch-daily-shell",
  "package-portable",
  "rebuild-static",
  "register-comfyapp-protocol",
  "run-local",
  "sync-lint",
  "tune-dev-drive",
]);

const LONG_PS1 = new Set([
  "build-all",
  "build-standalone",
  "build-tauri-release",
  "package-portable",
  "perf-trace",
  "run-local",
  "run-tests",
  "start-database-studio",
  "start-shadcn-registry",
  "start-tauri",
  "start-tauri-dev",
  "start-web",
  "storybook",
  "sync-lint",
  "take-screenshot",
  "verify-quality",
]);

/**
 * 「会写东西」的工具 → 具体写入 / 影响目标（ISSUE #6335）。
 *
 * 只登记 danger 工具；键与 `SCRIPT_GROUPS` 的 `name` / `.ps1` 文件名（去后缀）一致。
 * 用例会守住「每个 danger 工具至少有一条」—— 新增危险工具却漏写会在单测里红。
 */
const SCRIPT_TARGETS: Record<string, Array<string>> = {
  "agent:index": [".codegraph/（codegraph 索引目录）", ".zvec-grep/（zvec 语义索引目录）"],
  build: [".next/（Next 构建产物）"],
  "db:backup": ["db-backup-<时间>.sqlite（仓库根，按次命名）"],
  "db:migrate": ["db.sqlite（库文件；地址可由 DATABASE_URL 覆盖）"],
  "db:push": ["db.sqlite（表结构；地址可由 DATABASE_URL 覆盖）"],
  "diag:pack": ["log/diag/diag-pack-<时间>.md（只留最近几份）"],
  "doc:gen": ["docs/generated/（本机生成，不入库）"],
  "doc:render": ["docs/generated/（本机生成，不入库）"],
  "deps:prune": ["node_modules/.pnpm/（只删不在依赖图的条目目录）"],
  "fetch:daily-shell": ["src-tauri/target/release/app.exe", "Comfy APP.lnk（缺时才补）"],
  "package:portable": [
    "src-tauri/target/release/portable-stage/",
    "src-tauri/target/release/bundle/ComfyAPP-portable.zip",
  ],
  "sbom:generate": ["默认只打印到终端；给 --out <路径> 时写该文件"],
  "target:prune": ["src-tauri/target/（默认只清 */incremental/）"],
  "version:set": ["package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml"],
};

const PS1_TARGETS: Record<string, Array<string>> = {
  "Create-AppShortcut": ["Comfy APP.lnk（项目根）"],
  "agent-index": [".codegraph/（codegraph 索引目录）", ".zvec-grep/（zvec 语义索引目录）"],
  "build-all": [
    "src-tauri/static/",
    "src-tauri/target/release/",
    "src-tauri/target/release/bundle/",
    "dist/desktop/",
    "Comfy APP.lnk（项目根）",
  ],
  "build-standalone": ["src-tauri/static/", "src-tauri/target/release/"],
  "build-tauri-release": ["src-tauri/static/", "src-tauri/target/release/"],
  "clean-target": ["src-tauri/target/（默认只清 */incremental/）"],
  "fetch-daily-shell": ["src-tauri/target/release/app.exe", "Comfy APP.lnk（缺时才补）"],
  "package-portable": [
    "src-tauri/target/release/portable-stage/",
    "src-tauri/target/release/bundle/ComfyAPP-portable.zip",
  ],
  "rebuild-static": ["src-tauri/static/"],
  "register-comfyapp-protocol": [String.raw`Windows 注册表 HKCU\Software\Classes\comfyapp`],
  "run-local": [".env（只补缺键）", "node_modules/（pnpm install）"],
  "sync-lint": ["node_modules/（pnpm install）"],
  "tune-dev-drive": ["git 索引格式 / 提交图（仅 -Apply；双击默认只读）"],
};

/** 剥 BOM / 统一换行。 */
function normalize(source: string): string {
  return source.replace(/^\uFEFF/u, "").replaceAll(/\r\n?/gu, "\n");
}

/** 文件头注释块（`<# … #>`）或连续 `#` 注释行。 */
function ps1CommentBlock(source: string): string {
  const start = source.indexOf("<#");
  if (start !== -1) {
    const end = source.indexOf("#>", start + 2);
    if (end !== -1) {
      return source.slice(start + 2, end);
    }
  }
  const lines = source.split("\n");
  const out: Array<string> = [];
  let seen = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("#") || trimmed.startsWith("#Requires")) {
      if (seen && trimmed !== "") {
        break;
      }
      continue;
    }
    seen = true;
    out.push(trimmed.replace(/^#\s?/u, ""));
  }
  return out.join("\n");
}

/**
 * 从 `.ps1` 文件头取「展示名 / 完整说明 / 跨平台等价命令」。
 *
 * 约定（`doctor.ps1` 是标本）：首行是 `文件名 — 一句话作用`，其后是说明 / 用法 /
 * 退出码；`跨平台等价：pnpm xxx` 是等价入口的唯一声明形态。
 */
export function parsePs1Header(
  source: string,
  fileName: string,
): { altCommand: string | null; description: string; label: string } {
  const block = ps1CommentBlock(normalize(source)).trim();
  const text = block === "" ? "" : block;
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line, index, all) => line !== "" || (index > 0 && index < all.length - 1));
  const first = lines[0] ?? "";
  const base = fileName.replace(/\.ps1$/iu, "");
  const prefix = `${base}.ps1`;
  const rest = first.slice(prefix.length);
  const withoutName =
    first.toLowerCase().startsWith(prefix.toLowerCase()) && /^\s*[—–-]\s*/u.test(rest)
      ? rest.replace(/^\s*[—–-]\s*/u, "")
      : first;
  const label = (withoutName || first)
    .replaceAll(/（[^）]*）/gu, "")
    .replaceAll(/\([^)]*\)/gu, "")
    .trim()
    .slice(0, 60);
  const alt = /跨平台等价[：:]\s*(?<alt>pnpm(?: run)?\s+[A-Za-z0-9:_-]+)/u.exec(text);
  return {
    altCommand: alt?.groups?.alt ?? null,
    description: text.slice(0, 2400),
    label: label || base,
  };
}

/** 脚本文件头的第一段说明（优先文件头 `//`，其次紧贴文件头的 `/** … *\/`）。 */
export function firstCommentParagraph(source: string): string {
  const normalized = normalize(source);
  const lines = normalized.split("\n");
  let index = 0;
  /* 跳过 shebang / 空的头部 / 文件级指令（`// @ts-nocheck` 等）。 */
  while (index < lines.length) {
    const trimmed = (lines[index] ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("#!") || trimmed.startsWith("// @ts-")) {
      index += 1;
      continue;
    }
    break;
  }
  const first = (lines[index] ?? "").trim();
  let raw: Array<string> = [];
  if (first.startsWith("//")) {
    /* 文件头是连续 `//`：只收到第一行代码为止，别把后面函数上的 JSDoc 拼进来。 */
    for (let i = index; i < lines.length; i += 1) {
      const trimmed = (lines[i] ?? "").trim();
      if (trimmed.startsWith("//")) {
        raw.push(trimmed.replace(/^\/\/\s?/u, ""));
        continue;
      }
      break;
    }
  } else if (first.startsWith("/*")) {
    /* 文件头是块注释：只从**文件头这一块**里取，不在文件后半段找。 */
    const end = normalized.indexOf("*/", normalized.indexOf("/*", 0) + 2);
    if (end !== -1) {
      raw = normalized
        .slice(normalized.indexOf("/*"), end + 2)
        .replace(/^\/\*+/u, "")
        .replace(/\*\/$/u, "")
        .split("\n")
        .map((line) => line.replace(/^\s*\*\s?/u, "").trimEnd());
    }
  }
  const paragraph: Array<string> = [];
  for (const line of raw) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (paragraph.length > 0) {
        break;
      }
      continue;
    }
    paragraph.push(trimmed);
  }
  return paragraph.join(" ").slice(0, 600);
}

/** 读目标脚本文件头；读不到返回 null（不抛）。 */
function scriptDescription(root: string, command: string): string | null {
  const match = /(?:^|\s)(?:node|tsx)\s+(?<file>[^\s&|]+)/u.exec(command);
  const rel = match?.groups?.file?.replaceAll(/^["']|["']$/gu, "");
  if (!rel) {
    return null;
  }
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs)) {
    return null;
  }
  try {
    return firstCommentParagraph(fs.readFileSync(abs, "utf8"));
  } catch {
    return null;
  }
}

/** 递归列 `.ps1`（跳过 `tools/scripts/**` 与 `*.logic.ps1`）。 */
function listPs1(root: string): Array<string> {
  const base = path.join(root, "tools");
  const out: Array<string> = [];
  /** @type {string[]} */
  const stack = [base];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir || !fs.existsSync(dir)) {
      continue;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (rel === "tools/scripts") {
          continue;
        }
        stack.push(abs);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".ps1") || entry.name.endsWith(".logic.ps1")) {
        continue;
      }
      out.push(rel);
    }
  }
  return out.sort();
}

/** 对象形状守卫（`package.json` 的解析结果用）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 读 `package.json` 的 `scripts`（形状不对就当空，不抛）。 */
export function readPackageScripts(root: string): Record<string, string> {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  if (!isRecord(raw)) {
    return {};
  }
  const scripts = raw.scripts;
  if (!isRecord(scripts)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command === "string") {
      out[name] = command;
    }
  }
  return out;
}

/**
 * 构建目录。`options` 可注入平台 / PowerShell 宿主，便于单测。
 */
export function buildToolCatalog(
  root: string,
  options: { platform?: NodeJS.Platform; powershellPath?: string | null } = {},
): ToolCatalog {
  const platform = options.platform ?? process.platform;
  const powershell =
    options.powershellPath === undefined ? powershellHost({ platform }) : options.powershellPath;
  const scripts = readPackageScripts(root);
  const groups: Array<ToolGroup> = [];

  for (const group of SCRIPT_GROUPS) {
    const items: Array<ToolEntry> = [];
    for (const spec of group.scripts) {
      const scriptCommand = scripts[spec.name];
      if (!scriptCommand) {
        continue;
      }
      const command = `pnpm run ${spec.name}`;
      items.push({
        id: `script:${spec.name}`,
        label: spec.name,
        description: spec.description ?? scriptDescription(root, scriptCommand) ?? spec.fallback,
        command,
        groupId: `script:${group.id}`,
        groupLabel: group.label,
        kind: "script",
        platform: "all",
        danger: DANGER_SCRIPTS.has(spec.name),
        longRunning: LONG_SCRIPTS.has(spec.name),
        source: `package.json#scripts.${spec.name}`,
        targets: SCRIPT_TARGETS[spec.name] ?? [],
      });
    }
    if (items.length > 0) {
      groups.push({ id: `script:${group.id}`, label: group.label, hint: group.hint, items });
    }
  }

  const ps1ByGroup = new Map<string, Array<ToolEntry>>();
  for (const rel of listPs1(root)) {
    const baseName = path.basename(rel, ".ps1");
    const dir = rel.split("/")[1] ?? "start";
    const header = parsePs1Header(fs.readFileSync(path.join(root, rel), "utf8"), `${baseName}.ps1`);
    const alt = header.altCommand;
    const useAlt = platform !== "win32" && alt !== null;
    const command = useAlt
      ? alt
      : platform === "win32" && powershell
        ? `"${powershell}" -NoProfile -ExecutionPolicy Bypass -File "${rel}"`
        : "";
    const entry: ToolEntry = {
      id: `ps1:${rel}`,
      label: `${baseName}.ps1`,
      description: header.description,
      command,
      altCommand: alt ?? undefined,
      groupId: `ps1:${dir}`,
      groupLabel: PS1_GROUPS[dir]?.label ?? `tools/${dir}`,
      kind: "ps1",
      platform: useAlt ? "all" : "win32",
      danger: DANGER_PS1.has(baseName) || dir === "build",
      longRunning: LONG_PS1.has(baseName),
      source: rel,
      targets: PS1_TARGETS[baseName] ?? [],
    };
    const list: Array<ToolEntry> = ps1ByGroup.get(dir) ?? [];
    list.push(entry);
    ps1ByGroup.set(dir, list);
  }
  for (const [dir, items] of ps1ByGroup) {
    const meta = PS1_GROUPS[dir];
    groups.push({
      id: `ps1:${dir}`,
      label: meta?.label ?? `tools/${dir}`,
      hint: meta?.hint ?? "仓库里的 Windows 双击入口",
      items: items.sort((a: ToolEntry, b: ToolEntry) => a.label.localeCompare(b.label, "zh-CN")),
    });
  }

  return { generatedAt: new Date().toISOString(), platform, groups };
}

/** 按 id 查一条工具（运行接口只认它）。 */
export function findTool(catalog: ToolCatalog, id: string): ToolEntry | null {
  for (const group of catalog.groups) {
    for (const item of group.items) {
      if (item.id === id) {
        return item;
      }
    }
  }
  return null;
}
