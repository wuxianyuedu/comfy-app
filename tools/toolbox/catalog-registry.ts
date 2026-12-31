/**
 * 工具台 · 入口注册表分支：`tools/tools.registry.json` 存在时优先从它构建目录。
 */
import fs from "node:fs";
import path from "node:path";

import { scriptDescription } from "./catalog-parts";
import type { ToolEntry, ToolGroup, ToolKind, ToolPlatform } from "./catalog";

type RegistryGroup = {
  hint: string;
  id: string;
  label: string;
};

export type RegistryTool = {
  altCommand?: string | null;
  danger?: boolean;
  description: string;
  dispatch?: { kind?: string; script?: string };
  entry?: string;
  groupId: string;
  id: string;
  kind: ToolKind;
  label: string;
  longRunning?: boolean;
  order?: number;
  passthroughArgs?: boolean;
  platform?: ToolPlatform;
  targets?: Array<string>;
};

type ToolsRegistry = {
  groups: Array<RegistryGroup>;
  tools: Array<RegistryTool>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isToolsRegistry(value: unknown): value is ToolsRegistry {
  return (
    isRecord(value) &&
    Array.isArray(value["groups"]) &&
    Array.isArray(value["tools"]) &&
    value["groups"].every(isRecord) &&
    value["tools"].every(isRecord)
  );
}

/** 读取唯一入口注册表；没有该文件的夹具目录走旧扫描回退。 */
function readToolsRegistry(root: string): ToolsRegistry | null {
  const file = path.join(root, "tools", "tools.registry.json");
  if (!fs.existsSync(file)) {
    return null;
  }
  const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  return isToolsRegistry(raw) ? raw : null;
}

/** 计算 `.ps1` 入口在指定平台上的命令行。 */
export function resolvePs1Command(
  platform: NodeJS.Platform,
  powershell: string | null,
  alt: string | null,
  rel: string,
): string {
  if (platform !== "win32" && alt !== null) {
    return alt;
  }
  if (platform === "win32" && powershell !== null && powershell !== "") {
    return `"${powershell}" -NoProfile -ExecutionPolicy Bypass -File "${rel}"`;
  }
  return "";
}

/** 从注册表构建分组；没有注册表返回 null，由调用方回退旧扫描。 */
export function buildRegistryGroups(
  root: string,
  platform: NodeJS.Platform,
  powershell: string | null,
  scripts: Record<string, string>,
): Array<ToolGroup> | null {
  const registry = readToolsRegistry(root);
  if (!registry) {
    return null;
  }
  const groups: Array<ToolGroup> = [];
  const byGroup = new Map<string, Array<ToolEntry>>();
  for (const tool of [...registry.tools].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const group = registry.groups.find((item) => item.id === tool.groupId);
    if (!group) {
      continue;
    }
    const push = (item: ToolEntry) => {
      const list = byGroup.get(group.id) ?? [];
      list.push(item);
      byGroup.set(group.id, list);
    };
    if (tool.kind === "script") {
      const scriptName =
        tool.dispatch?.kind === "pnpm" &&
        typeof tool.dispatch.script === "string" &&
        tool.dispatch.script.length > 0
          ? tool.dispatch.script
          : tool.label;
      const scriptCommand = scripts[scriptName];
      if (scriptCommand === undefined) {
        continue;
      }
      const fallback = scriptDescription(root, scriptCommand) ?? scriptName;
      push({
        id: tool.id,
        label: tool.label,
        description: tool.description.length > 0 ? tool.description : fallback,
        command: `pnpm run ${scriptName}`,
        groupId: group.id,
        groupLabel: group.label,
        kind: "script",
        platform: "all",
        danger: tool.danger === true,
        longRunning: tool.longRunning === true,
        source: `package.json#scripts.${scriptName}`,
        targets: tool.targets ?? [],
      });
      continue;
    }
    const rel = tool.entry ?? "";
    if (rel === "") {
      continue;
    }
    const alt =
      typeof tool.altCommand === "string" && tool.altCommand.length > 0 ? tool.altCommand : null;
    const useAlt = platform !== "win32" && alt !== null;
    push({
      id: tool.id,
      label: tool.label,
      description: tool.description,
      command: resolvePs1Command(platform, powershell, alt, rel),
      altCommand: alt ?? undefined,
      groupId: group.id,
      groupLabel: group.label,
      kind: "ps1",
      platform: useAlt ? "all" : (tool.platform ?? "win32"),
      danger: tool.danger === true,
      longRunning: tool.longRunning === true,
      source: rel,
      targets: tool.targets ?? [],
    });
  }
  for (const group of registry.groups) {
    const items = byGroup.get(group.id);
    if (items && items.length > 0) {
      groups.push({ id: group.id, label: group.label, hint: group.hint, items });
    }
  }
  return groups;
}
