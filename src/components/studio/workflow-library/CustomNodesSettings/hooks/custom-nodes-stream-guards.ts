/**
 * 自定义节点设置的两条 ndjson 流的**形状守卫与 payload 解析**
 * （`use-custom-nodes-settings` 的拆分件）。
 *
 * 为什么单独一份：这两件事都是纯函数（`unknown → 判形状 → 收窄`），与 hook 的
 * React 状态机、与流读取的 abort 时序都无关。混在 hook 文件里只会让那份文件
 * 顶到行数硬口径，而三件事的评审关注点并不相同。
 */
import { isPlainRecord } from "~/lib/is-record";
import type {
  DiscoveredSubpkg,
  ParseReport,
  ParseStreamEvent,
  SettingsResp,
  SettingsStreamEvent,
  SummaryPkg,
} from "../types";

/**
 * ndjson 进度事件流的消费器（§12.13）：逐行 JSON.parse（坏行跳过），经 sinks
 * 写进度，聚合结果原样返回；不持有 React 状态，落库统一由调用方处理。
 */
const SETTINGS_EVENT_PHASES: ReadonlyArray<string> = ["queue", "scan", "hash"];

function isStringArray(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** `JSON.parse` 产出 `unknown`：只校验消费方读取的顶层字段，畸形行由调用方跳过。 */
export function isSettingsStreamEvent(value: unknown): value is SettingsStreamEvent {
  if (!isPlainRecord(value) || typeof value.type !== "string") {
    return false;
  }
  if (value.type === "discover_start") {
    return value.parents === undefined || isStringArray(value.parents);
  }
  if (value.type === "progress") {
    return (
      (value.discovered === undefined || typeof value.discovered === "number") &&
      (value.done === undefined || typeof value.done === "number") &&
      (value.msg === undefined || typeof value.msg === "string") &&
      (value.parent === undefined || typeof value.parent === "string") &&
      (value.phase === undefined ||
        (typeof value.phase === "string" && SETTINGS_EVENT_PHASES.includes(value.phase))) &&
      (value.total === undefined || typeof value.total === "number")
    );
  }
  if (value.type === "discover_done") {
    return (
      (value.packages === undefined || Array.isArray(value.packages)) &&
      (value.parent === undefined || typeof value.parent === "string")
    );
  }
  if (value.type === "summary") {
    return (
      (value.byPath === undefined || isPlainRecord(value.byPath)) &&
      (value.lastReport === undefined ||
        value.lastReport === null ||
        isPlainRecord(value.lastReport)) &&
      (value.summary === undefined || value.summary === null || isPlainRecord(value.summary))
    );
  }
  if (value.type === "error") {
    return value.message === undefined || typeof value.message === "string";
  }
  return value.type === "done";
}

/** 解析日志流的一行：同上，只校验 `log` / `done` 消费的字段。 */
export function isParseStreamEvent(value: unknown): value is ParseStreamEvent {
  if (!isPlainRecord(value) || typeof value.type !== "string") {
    return false;
  }
  if (value.type === "log") {
    return (
      (value.level === undefined || typeof value.level === "string") &&
      (value.msg === undefined || typeof value.msg === "string")
    );
  }
  if (value.type === "done") {
    return (
      (value.ok === undefined || typeof value.ok === "boolean") &&
      (value.report === undefined || value.report === null || isPlainRecord(value.report))
    );
  }
  return false;
}

type SettingsBlob = SettingsResp & { error?: { message?: string } | string };

/** 单个 JSON blob（缓存预热路径）：settings 或 error 至少有一个可读。 */
export function isSettingsResp(value: unknown): value is SettingsBlob {
  if (!isPlainRecord(value)) {
    return false;
  }
  const settings = value.settings;
  const error = value.error;
  const settingsValid =
    isPlainRecord(settings) && (settings.paths === undefined || isStringArray(settings.paths));
  const errorValid =
    typeof error === "string" ||
    (isPlainRecord(error) && (error.message === undefined || typeof error.message === "string"));
  if (!settingsValid && !errorValid) {
    return false;
  }
  return (
    (value.byPath === undefined || isPlainRecord(value.byPath)) &&
    (value.discoveredByParent === undefined || isPlainRecord(value.discoveredByParent)) &&
    (value.lastReport === undefined ||
      value.lastReport === null ||
      isPlainRecord(value.lastReport)) &&
    (value.summary === undefined || value.summary === null || isPlainRecord(value.summary))
  );
}

/**
 * 缓存预热路径的 blob 解析（§12.13）：401/500 响应没有 settings，直接读会炸
 * `Cannot read properties of undefined (reading 'paths')` 并掩盖真实原因；
 * 这里校验存在并返回落库所需的五元组。
 */
export function parseSettingsBlob(
  data: SettingsResp & { error?: { message?: string } | string },
  status: number,
): {
  byPath: Record<string, SummaryPkg>;
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  lastReport: ParseReport | null;
  paths: Array<string>;
  summary: SettingsResp["summary"];
} {
  const settingsPresent = Boolean(data.settings);
  if (!settingsPresent) {
    const err = data.error;
    const detail = typeof err === "string" ? err : (err?.message ?? `HTTP ${status}`);
    throw new Error(detail || `读取配置失败（HTTP ${status}）`);
  }
  /* 三处 `??` 都是**对线上接口的防御**，不是类型冗余：`SettingsResp` 声明必有、
   * `isSettingsResp` 也已校验过，但这个 blob 来自别的进程写的 JSON（旧版本
   * 可能缺字段），读侧按「缺就给空」「`??` 而非 `||`：数组 / 对象在声明域内恒真，
   * 回退只在运行期 null/undefined 时触发」处理 —— 与拆分前逐值等价。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部 JSON：旧版本接口可能缺这个键
  const paths = data.settings.paths ?? [];
  return {
    paths,
    summary: data.summary,
    lastReport: data.lastReport,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部 JSON 的缺键防御）
    discoveredByParent: data.discoveredByParent ?? {},
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部 JSON 的缺键防御）
    byPath: data.byPath ?? {},
  };
}
