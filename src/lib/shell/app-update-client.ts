/* sequential-await: 健康确认轮询串行依赖上一拍请求结果 */
// 应用自更新能力封装：Tauri updater（检测/下载/安装）+ process（重启）。
//
// 归属：壳交互（桌面侧能力），放 src/lib/<domain>-client.ts（AGENTS.md 硬规则 9：
// 视图层不得新增 IO，壳/网络调用统一进 lib 客户端）。浏览器 / dev 环境下
// 两个插件都不存在，调用返回「不可用」，视图据此降级提示，不散落探测。
//
// 更新源与签名公钥在 src-tauri/tauri.conf.json 的 plugins.updater 配置。
// 实测 tauri-plugin-updater 2.14.1：endpoints 为空时 check() 抛 EmptyEndpoints
// （"Updater does not have any endpoints set."），不是返回 null；本客户端把它折成
// 明确的「更新通道未配置」，不冒充「已是最新」。

import { readStorageJson, removeStorageItem, writeStorageJson } from "~/lib/browser-storage";
import { clamp } from "~/lib/clamp";
import { errorText } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";

/** 一次「检测更新」的结果：是否有可用更新及其元信息。 */
export type AppUpdateInfo = {
  body?: string | undefined;
  currentVersion: string;
  date?: string | undefined;
  /** 远端可用版本；无更新时为 null。 */
  version: string | null;
};

export type AppUpdateCheckResult = {
  /** 是否确有可用更新。 */
  available: boolean;
  /** 当前本机版本；桌面壳内读取失败时为 null（不影响检测结果本身）。 */
  currentVersion: string | null;
  /** 可读结果 / 失败原因。 */
  detail: string;
  ok: boolean;
  /** available 为 true 时附带的更新元信息。 */
  update?: AppUpdateInfo;
};

export type AppUpdateInstallResult = {
  detail: string;
  ok: boolean;
  /** 回滚点准备失败需要用户明确确认后才能继续安装。 */
  requiresRollbackConfirmation?: boolean;
  /** 本次安装缺少回滚点时的警告文案。 */
  rollbackWarning?: string | null;
  /** 是否已触发安装/重启（Windows 端 install 后应用即退出）。 */
  triggered: boolean;
};

export type AppUpdateInstallOptions = {
  /** 用户已确认在回滚点准备失败时仍继续安装（默认阻断）。 */
  allowWithoutRollback?: boolean;
};

export type AppUpdateRollbackWarning = {
  detail: string;
  previousVersion: string;
  targetVersion: string;
};

/** 下载进度回调：已下载字节 / 总字节（contentLength 可能为空）。 */
export type AppUpdateProgress = (downloaded: number, total?: number) => void;

const NOT_SHELL = "当前不在桌面壳内，无法检测应用更新";
const ROLLBACK_WARNING_STORAGE_KEY = "comfyapp.update.rollbackMissing";

function formatRollbackWarning(warning: AppUpdateRollbackWarning): string {
  return `更新 ${warning.previousVersion} → ${warning.targetVersion} 未能记录回滚点：${warning.detail}。当前版本没有自动回滚保护。`;
}

function persistRollbackWarning(warning: AppUpdateRollbackWarning): string {
  writeStorageJson(ROLLBACK_WARNING_STORAGE_KEY, warning);
  return formatRollbackWarning(warning);
}

/** 读取上次「无回滚点」更新留下的持久警告；没有或数据不完整时返回 null。 */
export function readAppUpdateRollbackWarning(): string | null {
  const raw = readStorageJson<unknown>(ROLLBACK_WARNING_STORAGE_KEY, null);
  if (!isRecord(raw)) {
    return null;
  }
  const detail = raw["detail"];
  const previousVersion = raw["previousVersion"];
  const targetVersion = raw["targetVersion"];
  if (
    typeof detail !== "string" ||
    detail.trim() === "" ||
    typeof previousVersion !== "string" ||
    previousVersion.trim() === "" ||
    typeof targetVersion !== "string" ||
    targetVersion.trim() === ""
  ) {
    return null;
  }
  return formatRollbackWarning({ detail, previousVersion, targetVersion });
}

/** 清除持久化的「无回滚点」警告（用户确认已读，或后续成功记录回滚点）。 */
export function clearAppUpdateRollbackWarning(): void {
  removeStorageItem(ROLLBACK_WARNING_STORAGE_KEY);
}

/** 读取本机应用版本；失败不阻断检测，交由调用方展示「尚未读取」。 */
async function readCurrentVersion(): Promise<string | null> {
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    const version = await getVersion();
    const trimmed = typeof version === "string" ? version.trim() : "";
    return trimmed === "" ? null : trimmed;
  } catch {
    /* catch-ignore: 读本机版本失败不阻断更新检测，仍按 updater 结果继续 */
    return null;
  }
}

/** 更新通道未配置的可读出口（不含「已是最新」：缺件时不假装能更新）。 */
export const UPDATE_CHANNEL_UNCONFIGURED =
  "更新通道未配置：缺少更新清单地址或签名公钥，请检查 plugins.updater 配置";

/** 2.14.1 插件在端点为空 / 公钥缺失时抛出的原文（英文），归到同一个可读出口。 */
export function isUpdateChannelUnconfiguredError(error: unknown): boolean {
  const raw = `${errorText(error, "")} ${error instanceof Error ? (error.cause ? errorText(error.cause, "") : "") : ""}`;
  return (
    /does not have any endpoints set/i.test(raw) ||
    /empty\s+endpoints/i.test(raw) ||
    /failed to decode pubkey|pubkey (?:is )?(?:empty|missing)|public key.*(?:missing|empty)/i.test(
      raw,
    )
  );
}

/**
 * 检测应用更新。仅桌面壳内可用；非壳环境或未配置更新源时返回 ok=false /
 * available=false，调用方据此给出可读提示。
 */
export async function checkAppUpdate(): Promise<AppUpdateCheckResult> {
  if (!isDesktopShell()) {
    return { ok: false, available: false, currentVersion: null, detail: NOT_SHELL };
  }
  const localVersion = await readCurrentVersion();
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      return {
        ok: true,
        available: false,
        currentVersion: localVersion,
        detail: "当前已是最新版本",
      };
    }
    const remoteCurrent =
      typeof update.currentVersion === "string" ? update.currentVersion.trim() : "";
    const currentVersion = remoteCurrent === "" ? (localVersion ?? "") : remoteCurrent;
    return {
      ok: true,
      available: true,
      currentVersion: currentVersion === "" ? null : currentVersion,
      detail: `发现新版本 ${update.version}（当前 ${currentVersion === "" ? "未知" : currentVersion}）`,
      update: {
        currentVersion,
        version: update.version,
        date: update.date,
        body: update.body,
      },
    };
  } catch (error) {
    if (isUpdateChannelUnconfiguredError(error)) {
      return {
        ok: false,
        available: false,
        currentVersion: localVersion,
        detail: UPDATE_CHANNEL_UNCONFIGURED,
      };
    }
    return {
      ok: false,
      available: false,
      currentVersion: localVersion,
      detail: `${errorText(error, "检测更新失败")}。请确认已配置更新源与签名公钥。`,
    };
  }
}

/**
 * 安装更新前记录回滚点（备份当前可执行文件 + 写 pending 状态）。
 * 返回准备结果，由调用方决定是否继续（默认阻断，用户确认才可跳过）。
 */
async function prepareAppUpdateRollback(
  targetVersion: string,
  previousVersion: string,
): Promise<{ detail: string; ok: boolean }> {
  if (!isDesktopShell()) {
    return { ok: false, detail: NOT_SHELL };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("prepare_app_update", { targetVersion, previousVersion });
    return { ok: true, detail: "已记录更新回滚点" };
  } catch (error) {
    return { ok: false, detail: errorText(error, "记录更新回滚点失败") };
  }
}

/**
 * 应用启动健康后调用：清除更新回滚 pending 状态（避免下次误判为失败启动）。
 * 非桌面壳 / 命令不可用时返回可读原因，不抛出。
 */
export async function markAppUpdateHealthy(): Promise<{ detail: string; ok: boolean }> {
  if (!isDesktopShell()) {
    return { ok: false, detail: NOT_SHELL };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("mark_app_update_healthy");
    return { ok: true, detail: "已确认更新健康" };
  } catch (error) {
    return { ok: false, detail: errorText(error, "标记更新健康失败") };
  }
}

export type AppUpdateHealthOptions = {
  /** 健康探测请求实现（测试注入用）。 */
  fetchImpl?: typeof fetch;
  /** 两次探测之间的间隔。 */
  intervalMs?: number;
  /** 首次健康后继续观察的时长，观察期结束再次确认才清除 pending。 */
  observationMs?: number;
  /** 单次探测请求的超时上限。 */
  probeTimeoutMs?: number;
  /** 等待核心服务就绪的总超时。 */
  timeoutMs?: number;
};

export type AppUpdateHealthResult = {
  detail: string;
  ok: boolean;
  /** 本次确认是否清除了待确认的更新状态。 */
  pendingCleared: boolean;
};

const APP_HEALTH_ENDPOINT = "/api/health";
const DEFAULT_HEALTH_TIMEOUT_MS = 120_000;
const DEFAULT_HEALTH_INTERVAL_MS = 1000;
const DEFAULT_HEALTH_OBSERVATION_MS = 5000;
const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 5000;

async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, Math.max(0, ms));
  });
}

async function readPendingTargetVersion(): Promise<
  { detail: string; ok: false } | { ok: true; pending: string | null }
> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const state: unknown = await invoke("get_app_update_rollback_state");
    const raw = isRecord(state) ? state["pendingTargetVersion"] : undefined;
    const pending = typeof raw === "string" ? raw.trim() : "";
    return { ok: true, pending: pending === "" ? null : pending };
  } catch (error) {
    return {
      ok: false,
      detail: errorText(error, "读取更新回滚状态失败"),
    };
  }
}

async function probeCoreHealth(fetchImpl: typeof fetch, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => {
      controller.abort();
    },
    Math.max(1, timeoutMs),
  );
  try {
    const response = await fetchImpl(APP_HEALTH_ENDPOINT, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      return false;
    }
    const payload: unknown = await response.json();
    return isRecord(payload) && payload["status"] === "ok";
  } catch {
    /* catch-ignore: 核心服务未就绪或探测超时按不健康处理，继续下一轮等待 */
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForCoreHealth(
  fetchImpl: typeof fetch,
  deadline: number,
  intervalMs: number,
  probeTimeoutMs: number,
): Promise<boolean> {
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    if (await probeCoreHealth(fetchImpl, Math.min(probeTimeoutMs, remaining))) {
      return true;
    }
    await delay(clamp(deadline - Date.now(), 0, intervalMs));
  }
  return false;
}

/**
 * 更新后健康确认：只有存在待确认的更新时才等待核心服务就绪（/api/health 200 且
 * status=ok），并在观察期结束再次确认后清除 pending 与清理备份。页面壳挂载本身
 * 不再视为健康；超时或探测失败保留 pending 供下次启动重试/回滚。
 */
export async function confirmAppUpdateHealthy(
  options: AppUpdateHealthOptions = {},
): Promise<AppUpdateHealthResult> {
  if (!isDesktopShell()) {
    return { ok: false, detail: NOT_SHELL, pendingCleared: false };
  }
  const state = await readPendingTargetVersion();
  if (!state.ok) {
    return { ok: false, detail: state.detail, pendingCleared: false };
  }
  if (state.pending === null) {
    return { ok: true, detail: "无待确认的更新状态", pendingCleared: false };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
  const observationMs = options.observationMs ?? DEFAULT_HEALTH_OBSERVATION_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_HEALTH_PROBE_TIMEOUT_MS;
  const deadline = Date.now() + Math.max(0, timeoutMs);

  const healthy = await waitForCoreHealth(fetchImpl, deadline, intervalMs, probeTimeoutMs);
  if (!healthy) {
    return {
      ok: false,
      detail: `核心服务在 ${timeoutMs}ms 内未就绪，保留更新回滚状态`,
      pendingCleared: false,
    };
  }

  await delay(observationMs);
  const observed = await probeCoreHealth(fetchImpl, probeTimeoutMs);
  if (!observed) {
    return {
      ok: false,
      detail: "观察期内核心服务不健康，保留更新回滚状态",
      pendingCleared: false,
    };
  }
  const marked = await markAppUpdateHealthy();
  if (!marked.ok) {
    return { ok: false, detail: marked.detail, pendingCleared: false };
  }
  return {
    ok: true,
    detail: `更新 ${state.pending} 已确认健康`,
    pendingCleared: true,
  };
}

function blockedByRollbackResult(warningText: string): AppUpdateInstallResult {
  return {
    ok: false,
    triggered: false,
    requiresRollbackConfirmation: true,
    rollbackWarning: warningText,
    detail: `回滚点准备失败，已阻止安装：${warningText}请确认后决定是否仍要继续。`,
  };
}

async function clearPendingIfStillOldVersion(previousVersion: string): Promise<void> {
  // 安装失败：仅当当前仍是旧版本在运行时才说明更新未落地，可以清除 pending；
  // 版本已变化（部分生效）时保留回滚状态，交给下次启动守卫处理。
  if (previousVersion === "") {
    return;
  }
  const currentVersion = await readCurrentVersion();
  if (currentVersion === previousVersion) {
    await markAppUpdateHealthy();
    clearAppUpdateRollbackWarning();
  }
}

/**
 * 下载并安装应用更新。回滚点准备失败时默认阻断并要求调用方取得用户明确确认；
 * 用户确认继续后在重启前展示警告并持久化「无回滚点」状态。安装成功后由用户
 * 点击「重启应用」完成重启（Windows 端安装器通常会自行退出当前进程）。
 */
export async function downloadAndInstallUpdate(
  reportProgress?: AppUpdateProgress,
  options: AppUpdateInstallOptions = {},
): Promise<AppUpdateInstallResult> {
  if (!isDesktopShell()) {
    return { ok: false, triggered: false, detail: NOT_SHELL };
  }
  let previousVersion = "";
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      return { ok: false, triggered: false, detail: "未发现可用更新" };
    }
    previousVersion = typeof update.currentVersion === "string" ? update.currentVersion.trim() : "";
    const targetVersion = typeof update.version === "string" ? update.version.trim() : "";
    const rollback = await prepareAppUpdateRollback(targetVersion, previousVersion);
    let rollbackWarning: string | null = null;
    if (!rollback.ok) {
      const warning: AppUpdateRollbackWarning = {
        detail: rollback.detail,
        previousVersion: previousVersion === "" ? "未知版本" : previousVersion,
        targetVersion: targetVersion === "" ? "未知版本" : targetVersion,
      };
      const warningText = formatRollbackWarning(warning);
      if (options.allowWithoutRollback !== true) {
        return blockedByRollbackResult(warningText);
      }
      rollbackWarning = persistRollbackWarning(warning);
    }
    let downloaded = 0;
    let total: number | undefined;
    await update.downloadAndInstall(
      (event) => {
        if (event.event === "Started") {
          total = event.data.contentLength;
          reportProgress?.(0, total);
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          reportProgress?.(downloaded, total);
        }
      },
      { restartAfterInstall: true },
    );
    if (rollback.ok) {
      clearAppUpdateRollbackWarning();
    }
    const suffix = rollbackWarning === null ? "" : `（警告：${rollbackWarning}）`;
    return {
      ok: true,
      triggered: true,
      rollbackWarning,
      detail: `更新已安装，请点击「重启应用」完成重启${suffix}`,
    };
  } catch (error) {
    if (isUpdateChannelUnconfiguredError(error)) {
      return { ok: false, triggered: false, detail: UPDATE_CHANNEL_UNCONFIGURED };
    }
    await clearPendingIfStillOldVersion(previousVersion);
    return {
      ok: false,
      triggered: false,
      detail: errorText(error, "更新失败"),
    };
  }
}

/**
 * 重启应用（不涉及更新）。由「重启应用」按钮调用，也作为更新流程的收尾兜底。
 */
export async function relaunchApp(): Promise<{ detail: string; ok: boolean }> {
  if (!isDesktopShell()) {
    return { ok: false, detail: NOT_SHELL };
  }
  try {
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
    // relaunch 成功即触发进程重启，此调用通常不返回。
    return { ok: true, detail: "已触发重启" };
  } catch (error) {
    return {
      ok: false,
      detail: errorText(error, "重启失败"),
    };
  }
}
