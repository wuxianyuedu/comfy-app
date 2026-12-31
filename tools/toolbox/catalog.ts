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
import { buildRegistryGroups, resolvePs1Command } from "./catalog-registry";
import { SCRIPT_GROUPS, normalize, scriptDescription } from "./catalog-parts";

export { firstCommentParagraph } from "./catalog-parts";

export type ToolKind = "ps1" | "script";
export type ToolPlatform = "all" | "win32";

export type ToolEntry = {
  /** 文件头声明的跨平台等价命令（有就显示）。 */
  altCommand?: string | undefined;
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

const PS1_GROUPS: Record<string, { hint: string; label: string }> = {
  start: { label: "启动与体检（Windows 入口）", hint: "与 pnpm 脚本等价的 Windows 双击入口" },
  build: { label: "构建与打包（Windows 入口）", hint: "会写产物；先确认目标" },
  docs: { label: "文档生成（Windows 入口）", hint: "渲染原文（占位符替换成真实值）" },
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
    altCommand: alt?.groups?.["alt"] ?? null,
    description: text.slice(0, 2400),
    label: label || base,
  };
}

/** 递归列 `.ps1`（跳过 `tools/scripts/**` 与 `*.logic.ps1`）。 */
function listPs1(root: string): Array<string> {
  const base = path.join(root, "tools");
  const out: Array<string> = [];
  /** @type {string[]} */
  const stack = [base];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined || !fs.existsSync(dir)) {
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
  const scripts = raw["scripts"];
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
  const registryGroups = buildRegistryGroups(root, platform, powershell, scripts);
  if (registryGroups) {
    return { generatedAt: new Date().toISOString(), platform, groups: registryGroups };
  }
  const groups: Array<ToolGroup> = [];

  for (const group of SCRIPT_GROUPS) {
    const items: Array<ToolEntry> = [];
    for (const spec of group.scripts) {
      const scriptCommand = scripts[spec.name];
      if (scriptCommand === undefined) {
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
    const command = resolvePs1Command(platform, powershell, alt, rel);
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
