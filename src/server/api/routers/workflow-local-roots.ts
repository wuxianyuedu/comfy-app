/* workflow 路由共享的「本地工作流目录」事实与安全边界（workflow.ts 拆出的第 0 块）：list 的磁盘扫描与
 * create 的导入守卫读**同一组根目录**。此前两处各写一份 helper，且读 `LOCAL_WORKFLOWS_PATH` 的口径不同
 * （扫描用 `readEnvVar` 实时读 .env、守卫用 `process.env` 启动快照）：`.env` 新增目录后界面出现
 * 「待导入」项、点击导入却被守卫拒绝。两个口径现收成本文件的一处出处。 */
import path from "node:path";
import { hash } from "node:crypto";

import { deriveComfyuiWorkflowsDir, getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { readEnvVar } from "~/lib/envfile";
import { normalizeSlashes } from "~/lib/path-display";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { WorkflowParamMap } from "~/lib/workflow/workflow-param-map";

/** 列表行下发给前端的「可执行形态」事实 —— 判据在存储层已物化
 *  （`workflowTemplate.hasRaw`，#4557 起列表不再拉 rawJson 大列）。
 *
 *  · `usable`：这条工作流能不能跑（启用 且 RAW 原件有内容，#5676）；
 *  · `hasRaw`：RAW 原件列有没有内容（如实标注，不判可用性）；
 *  · `enabled`：启用态（管理页下发停用徽标用）。
 *  存量行回填前的 NULL 按「无内容」如实下发 —— 回填在列表查询前完成，
 *  正常路径行里总是物化值。 */
function executionShapeOf(row: { enabled: boolean; hasRaw: boolean | null }): {
  enabled: boolean;
  hasRaw: boolean;
  usable: boolean;
} {
  const hasRaw = row.hasRaw === true;
  const enabled = row.enabled !== false;
  return { enabled, hasRaw, usable: enabled && hasRaw };
}

/* 解析本地工作流的扫描根目录。
 *  主路径：设置里配置的 ComfyUI 安装根下的用户工作流目录（自动推导，
 *  见 deriveComfyuiWorkflowsDir —— 兼容 user/default/workflows 与旧 workflows）。
 *  `.env` 的 LOCAL_WORKFLOWS_PATH 仍作为覆盖项保留（向后兼容，可加扫额外目录）。 */
function getLocalWorkflowRoots(): Array<string> {
  const derived = deriveComfyuiWorkflowsDir(getSettingsSync().comfyuiPath);
  const extra = (readEnvVar("LOCAL_WORKFLOWS_PATH") ?? "")
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return derived === null ? extra : [derived, ...extra];
}

/* 给「磁盘上有、但还没导入过」的文件生成的稳定、确定的占位 id。 */
function pendingId(absPath: string): string {
  return `pending-${hash("sha1", absPath, "hex").slice(0, 12)}`;
}

/* 追加到 `list` 里的「本地待导入」占位行的形状：刻意与库里 `enriched` 出来的行同构，让前端 `LibraryRow`
 * 合并不必额外适配。`createdAt` / `paramMap` **必须与 `WorkflowListRow` 同形状** —— 同一份 payload 里两种
 * 形状（一处 `Date` 一处 ISO 串、一处权威类型一处泛对象）会让视图每读一行都得先判形状，正是 #1460
 * 要消掉的东西。两处都用 `Date`（superjson 过线保真）与 `WorkflowParamMap`（同一读边界）。 */
type LocalPendingRow = {
  createdAt: Date;
  defaultMode: string | null;
  hasRaw: boolean;
  id: string;
  isGenerative: boolean;
  modelTags: Array<string>;
  modes: Array<string>;
  name: string;
  paramMap: WorkflowParamMap;
  pending: boolean;
  pendingMtime: number;
  pendingSize: number;
  source: "local-pending";
  sourcePath: string;
  sourceRoot: string | undefined;
  taskType: string;
  typeCategory: string;
  typeDescription: string;
  typeLabel: string;
  usable: boolean;
  workflowIO: WorkflowIOMap;
};

/* 按 `localWorkflows.pathKey` 的同一口径归一化绝对路径。 */
function pathKey(p: string): string {
  if (!p) {
    return "";
  }
  try {
    return normalizeSlashes(path.resolve(p).toLowerCase()).replace(/\/+$/, "");
  } catch {
    return normalizeSlashes(p.toLowerCase()).replace(/\/+$/, "");
  }
}

/* 找出「`absPath` 是 `filePath` 路径前缀」的那个已配置根目录。 */
function findRootFor(
  filePath: string,
  roots: Array<{ absPath: string; rawPath: string }>,
): string | undefined {
  if (!filePath || roots.length === 0) {
    return undefined;
  }
  const target = pathKey(filePath);
  if (!target) {
    return undefined;
  }
  let best: { len: number; raw: string } | undefined;
  for (const r of roots) {
    const rk = pathKey(r.absPath);
    if (!rk) {
      continue;
    }
    const exact = target === rk;
    const child = target.startsWith(`${rk}/`);
    if (!exact && !child) {
      continue;
    }
    if (!best || rk.length > best.len) {
      best = { len: rk.length, raw: r.rawPath };
    }
  }
  return best?.raw;
}

function normalizePathKey(p: string): string {
  try {
    return path.resolve(p).replaceAll("\\", "/").toLowerCase();
  } catch {
    return p.replaceAll("\\", "/").toLowerCase();
  }
}

/** 允许导入本地工作流的目录集合（与本地工作流扫描器同源，单一事实来源）。
 *
 *  读 `LOCAL_WORKFLOWS_PATH` 与 `getLocalWorkflowRoots` 同走 `readEnvVar`：
 *  此前守卫用 `process.env`（启动快照），.env 新增目录后扫描器看得到、
 *  守卫却拒绝——「界面给得出待导入项、点了导入被拒」的死胡同。
 *  两个口径共用同一份函数体（ISSUE #4475）：此前同文件里并存两份逐字相同的
 *  实现，将来只改其中一份（比如再加一个目录来源）就会重新造出「扫描看得到、
 *  导入守卫拒绝」的死胡同——正是本文件头记录过的历史事故形态。 */
function getAllowedLocalWorkflowRoots(): Array<string> {
  return getLocalWorkflowRoots();
}

/** 判定 absPath 是否落在允许导入的根目录内（忽略大小写 / 正反斜杠）。 */
function isWithinAllowedLocalWorkflowRoot(absPath: string): boolean {
  const key = normalizePathKey(absPath);
  return getAllowedLocalWorkflowRoots().some((root) => {
    const rk = normalizePathKey(root);
    return key === rk || key.startsWith(`${rk}/`);
  });
}

export {
  executionShapeOf,
  pendingId,
  getLocalWorkflowRoots,
  pathKey,
  findRootFor,
  normalizePathKey,
  getAllowedLocalWorkflowRoots,
  isWithinAllowedLocalWorkflowRoot,
};
export type { LocalPendingRow };
