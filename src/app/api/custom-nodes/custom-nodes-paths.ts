/**
 * `/api/custom-nodes` 的**路径推导与摘要对齐**（路由的拆分件）。
 *
 * 两张扫描根（自定义节点 / 本地工作流）都是从设置的 ComfyUI 安装根推导出来的，
 * `.env` 里的变量只是兼容性覆盖；路径归一化与「绝对路径 → 摘要包」映射同理。
 * 这些是纯函数 + 一次设置读取，与请求/响应无关。
 */
import path from "node:path";
import { normalizeSlashes } from "~/lib/path-display";
import type { ManifestPackageSummary, readManifestSummary } from "./manifest-summary";
import {
  deriveComfyuiSubdir,
  deriveComfyuiWorkflowsDir,
  getSettingsSync,
} from "~/lib/app-settings/app-settings.server";
import { readEnvVar } from "~/lib/envfile";

export const REPORT = path.join(process.cwd(), "src/generated/customNodes.report.json");

/* 解析自定义节点的扫描根目录。
 *  主路径：设置里配置的 ComfyUI 安装根下的 `custom_nodes` 目录（自动推导）。
 *  `.env` 的 CUSTOM_NODES_PATH 仍作为覆盖/补充项保留（向后兼容）。 */
export function getPaths(): Array<string> {
  const derived = deriveComfyuiSubdir(getSettingsSync().comfyuiPath, "custom_nodes");
  const extra = (readEnvVar("CUSTOM_NODES_PATH") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return derived !== null && derived !== "" ? [derived, ...extra] : extra;
}

/* 本地工作流扫描器的「伴随根目录」—— 即工作流文件从哪些目录加载。
 * 主路径：ComfyUI 安装根下的 `workflows` 目录（自动推导）；
 * `.env` 的 LOCAL_WORKFLOWS_PATH 作为补充覆盖项保留。
 * 服务端**绝不**往这些目录写东西；它只是一个只读扫描器
 *（见 local-workflows.ts）。 */
export function getLocalWorkflowPaths(): Array<string> {
  const derived = deriveComfyuiWorkflowsDir(getSettingsSync().comfyuiPath);
  const extra = (readEnvVar("LOCAL_WORKFLOWS_PATH") ?? "")
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return derived !== null && derived !== "" ? [derived, ...extra] : extra;
}

/* 用绝对文件系统路径把 `summary.packages` 与 `discoveredByParent[*]` 关联起来的键。
 * 两侧都解析成绝对路径，再统一转小写并归一化分隔符，
 * 避免 Windows 的卷大小写（\?\… 这类前缀）造成对不上。 */
function pathKey(p: string): string {
  if (!p) {
    return "";
  }
  try {
    return normalizeSlashes(path.resolve(p)).toLowerCase();
  } catch {
    return normalizeSlashes(String(p)).toLowerCase();
  }
}

/* 构建「绝对路径 → 摘要包」映射，让界面能判断探测到的子包中
 * 哪些已经解析过、以及磁盘内容此后有没有变
 *（状态取值：已载入 / 已过期 / 出错 / 缺失）。 */
export function buildPathMap(
  summary: ReturnType<typeof readManifestSummary>,
): Record<string, ManifestPackageSummary> {
  if (!summary) {
    return {};
  }
  const out: Record<string, ManifestPackageSummary> = {};
  for (const p of summary.packages) {
    out[pathKey(p.path)] = p;
  }
  return out;
}
