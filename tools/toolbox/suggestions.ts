/**
 * 独立工具台 · 输出里的「下一步命令」（ISSUE #6325）。
 *
 * 很多工具（`doctor:env` 是标本）会在输出里写 `→ pnpm db:migrate  # 说明`。
 * 这些命令要变成界面上的「执行」按钮，但**不能让客户端传任意命令行** ——
 * 所以解析与白名单校验都在服务端这一层做，客户端只拿到 `{ command, label }`
 * 与一个下标（执行时也只回传 `{ toolId, index }`）。
 *
 * 只接受三类形状（其余一律不提供可执行入口）：
 * 1. `pnpm <package.json 里真实存在的脚本> [参数]`（含 `pnpm run <脚本>`）；
 * 2. `pnpm install [参数]`（包管理器内建、doctor 常用）；
 * 3. `node scripts/<存在的 .mjs> [参数]`（只允许 `scripts/` 下、不穿 `..`）。
 * 命令必须是**单条**：`&&` / `;` / 管道 / 重定向一律拒绝 —— 执行器不走 shell，
 * 放进来只会把 `&&` 当参数交给 pnpm（看起来能点、点下去必坏）。
 */
import fs from "node:fs";
import path from "node:path";

export type CommandSuggestion = {
  command: string;
  label: string;
};

/** 一次最多给几条（doctor 那种输出通常 1~3 条；上限防被长篇输出刷屏）。 */
export const MAX_SUGGESTIONS = 8;

/** 参数 token：只收「字母数字 + `_ . / : = @ -`」，把引号 / 重定向 / 变量一律挡在门外。 */
const ARG_TOKEN = /^[\w./:=@-]+$/u;

/**
 * 从输出文本里抽 `→ <命令>  # <说明>` 行（只解析，不判安全性）。
 * 去重按命令原文；最多 `MAX_SUGGESTIONS` 条。
 */
export function parseCommandSuggestions(output: string): Array<CommandSuggestion> {
  const seen = new Set<string>();
  const items: Array<CommandSuggestion> = [];
  for (const line of output.split(/\r?\n/u)) {
    const arrow = line.indexOf("→");
    if (arrow === -1) {
      continue;
    }
    const tail = line.slice(arrow + 1).trim();
    if (tail === "") {
      continue;
    }
    const hash = tail.indexOf("#");
    const command = (hash === -1 ? tail : tail.slice(0, hash)).trim();
    if (command === "" || seen.has(command)) {
      continue;
    }
    seen.add(command);
    items.push({ command, label: hash === -1 ? "" : tail.slice(hash + 1).trim() });
    if (items.length >= MAX_SUGGESTIONS) {
      break;
    }
  }
  return items;
}

function safeArgs(args: string): boolean {
  const text = args.trim();
  if (text === "") {
    return true;
  }
  return text.split(/\s+/u).every((token) => ARG_TOKEN.test(token));
}

function allowedSegment(
  segment: string,
  options: { root: string; scripts: ReadonlySet<string> },
): boolean {
  const pnpm = /^pnpm(?:\s+run)?\s+(?<name>[\w:@.-]+)(?<args>.*)$/u.exec(segment);
  if (pnpm?.groups?.["name"]) {
    const name = pnpm.groups["name"];
    if (name !== "install" && !options.scripts.has(name)) {
      return false;
    }
    return safeArgs(pnpm.groups["args"] ?? "");
  }
  const node = /^node\s+(?<file>scripts\/[\w./-]+\.mjs)(?<args>.*)$/u.exec(segment);
  if (node?.groups?.["file"]) {
    if (node.groups["file"].includes("..") || !safeArgs(node.groups["args"] ?? "")) {
      return false;
    }
    const abs = path.resolve(options.root, node.groups["file"]);
    const scriptsRoot = path.join(options.root, "scripts");
    return abs.startsWith(scriptsRoot + path.sep) && fs.existsSync(abs);
  }
  return false;
}

/** 一条命令是否允许变成「可执行建议」：必须是单条、无 shell 元字符的已知形态。 */
export function isAllowedSuggestedCommand(
  command: string,
  options: { root: string; scripts: ReadonlySet<string> },
): boolean {
  const text = command.trim();
  if (text === "" || /[;&|<>$`'"\n\r]/u.test(text)) {
    return false;
  }
  return allowedSegment(text, options);
}

/** 解析 + 白名单过滤（服务端唯一出口）。 */
export function collectSuggestions(
  output: string,
  options: { root: string; scripts: ReadonlySet<string> },
): Array<CommandSuggestion> {
  return parseCommandSuggestions(output).filter((item) =>
    isAllowedSuggestedCommand(item.command, options),
  );
}
