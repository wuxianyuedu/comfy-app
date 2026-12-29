import { useCallback, useEffect, useRef, useState } from "react";

import { isRecord } from "~/lib/is-record";
import { readStorageItem, removeStorageItem, writeStorageJson } from "~/lib/browser-storage";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import type { SeedMode } from "~/lib/workflow/seed-mode";

import type { ModelTestResult, ModelTestUsage } from "./model-test-result";
import type { ChatParameters, ModelTestKind, ModelTestValues } from "./model-test-config";

export type ModelTestRun = {
  /** 本次**实际使用**的 seed（执行侧落库的真实值，随机 / 递增 时 ≠ 输入值；固定时相同）。 */
  actualSeed?: string | undefined;
  chatParameters?: ChatParameters | undefined;
  durationMs: number;
  endpoint?: string | undefined;
  error: string | null;
  id: string;
  /** 原生 IO 模式运行的标记；统一输入 / JSON 输入运行缺省。 */
  inputMode?: "native" | undefined;
  kind: ModelTestKind;
  mode: string;
  model: string;
  /** 原生 IO 表单的 seed 四态覆盖（ioKey → 模式）；仅原生 IO 运行记录带。 */
  nativeSeedModes?: Record<string, string> | undefined;
  /** 原生 IO 表单值（ioKey → 值）；仅原生 IO 运行记录带。 */
  nativeValues?: Record<string, unknown> | undefined;
  /** 该次运行的实际请求行（dry-run / 上游请求）；查看该次运行时恢复。 */
  previewRows?: Array<ApiCallDebugRow> | undefined;
  referenceImages: Array<string>;
  /** 该次运行的响应读数（真实调用回来了什么）；查看该次运行时恢复。 */
  responseRows?: Array<ApiCallDebugRow> | undefined;
  result: ModelTestResult;
  /** 本次实际生效的 seed「控件后行为」四态；未显式设定（无 control_after_generate）时缺省。 */
  seedMode?: SeedMode | undefined;
  sessionKey: string;
  startedAt: number;
  status: "cancelled" | "failed" | "succeeded";
  /** 本地提交行（工作流候选带 workflowInputs 落点清单）；查看时恢复。 */
  submissionRow?: ApiCallDebugRow | null | undefined;
  /** 本地工作流任务 id；查看时恢复「大屏查看日志」入口与分节点进度。 */
  taskId?: string | null | undefined;
  /** 该次运行捕获的执行日志（工作流通道 SSE log 帧，最多 300 条）；查看时恢复。 */
  taskLogs?: Array<TaskLogEntry> | undefined;
  /** 对话测试的 Token 用量（非对话 / 上游未给时为 undefined）。 */
  usage?: ModelTestUsage | undefined;
  values: ModelTestValues;
};

export type ModelTestRunInput = Omit<ModelTestRun, "id">;

export function classifyModelTestError(error: string | null): string {
  if (error === null) {
    return "未知";
  }
  if (/取消|abort/i.test(error)) {
    return "已取消";
  }
  if (/401|403|密钥|授权|api key/i.test(error)) {
    return "鉴权失败";
  }
  if (/429|rate.?limit|额度|配额/i.test(error)) {
    return "限流或额度";
  }
  if (/超时|timeout|timed out/i.test(error)) {
    return "请求超时";
  }
  if (/连不上|fetch failed|ECONNREFUSED|ECONNRESET|网络/i.test(error)) {
    return "连接失败";
  }
  if (/500|502|503|504|上游|服务器/i.test(error)) {
    return "上游故障";
  }
  if (/请填写|不存在|BAD_REQUEST|参数/i.test(error)) {
    return "参数或配置";
  }
  return "执行失败";
}

/** 运行记录的范围（#5716）：「当前模型」只看本格；「全部模型」跨模型对比。 */
export function runsForScope(
  runs: ReadonlyArray<ModelTestRun>,
  scope: "all" | "current",
  currentSessionKey: string,
): Array<ModelTestRun> {
  return scope === "all" ? [...runs] : runs.filter((run) => run.sessionKey === currentSessionKey);
}

/* 运行记录此前只活在组件的 useState 里，关掉应用窗口再打开就全没了（ISSUE #6527）。
 * 工作流库的同类记录（`~/lib/workflow/workflow-run-store`）早已做 localStorage 写穿
 *（「整个应用窗口关掉再打开后仍能恢复」），这里跟上同一套地基：挂载时 hydrate、
 * 变更后写穿、清空落盘、按 sessionKey 保留最近 30 条、坏数据丢弃、监听 `storage`
 * 事件跨窗口同步。SSR / 隐私模式 / 配额满由 `~/lib/browser-storage` 静默降级为仅会话内。 */

const RUNS_STORAGE_KEY = "workshop:model-test-runs:v1";
const MAX_PER_SESSION = 30;

/** 落库记录的最小可信形状：只认几个承重字段，缺任一即当坏数据丢弃（不显示假记录）。 */
function isStoredModelTestRun(value: unknown): value is ModelTestRun {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["sessionKey"] === "string" &&
    typeof value["startedAt"] === "number" &&
    typeof value["durationMs"] === "number" &&
    typeof value["kind"] === "string" &&
    typeof value["status"] === "string"
  );
}

/** 从存储恢复：非数组 / 解析失败 / 坏条目一律丢弃，不回落假数据。 */
function hydrateRuns(): Array<ModelTestRun> {
  const raw = readStorageItem(RUNS_STORAGE_KEY);
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isStoredModelTestRun).map((item) => ({
      ...item,
      previewRows: Array.isArray(item.previewRows) ? item.previewRows : undefined,
      referenceImages: Array.isArray(item.referenceImages) ? item.referenceImages : [],
      responseRows: Array.isArray(item.responseRows) ? item.responseRows : undefined,
      taskLogs: Array.isArray(item.taskLogs) ? item.taskLogs : undefined,
      values: isRecord(item.values) ? item.values : {},
    }));
  } catch {
    return [];
  }
}

/** 按 sessionKey 各保留最近 `MAX_PER_SESSION` 条（数组头是新记录）。 */
function trimPerSession(runs: Array<ModelTestRun>): Array<ModelTestRun> {
  const counts = new Map<string, number>();
  return runs.filter((item) => {
    const count = (counts.get(item.sessionKey) ?? 0) + 1;
    counts.set(item.sessionKey, count);
    return count <= MAX_PER_SESSION;
  });
}

/** 从 id（`<startedAt>-<序号>`）取末尾序号，用于恢复后越过已有最大值、避免新 id 撞车。 */
function sequenceOf(id: string): number {
  const matched = /-(?<seq>\d+)$/.exec(id);
  return matched?.groups?.["seq"] === undefined ? 0 : Number(matched.groups["seq"]);
}

export function useModelTestRuns() {
  const [runs, setRuns] = useState<Array<ModelTestRun>>(hydrateRuns);
  const sequence = useRef(0);

  const recordRun = useCallback((input: ModelTestRunInput) => {
    sequence.current += 1;
    const run: ModelTestRun = {
      ...input,
      id: `${String(input.startedAt)}-${String(sequence.current)}`,
    };
    setRuns((previous) => trimPerSession([run, ...previous]));
  }, []);
  const clearRuns = useCallback(() => {
    setRuns([]);
    removeStorageItem(RUNS_STORAGE_KEY);
  }, []);

  /* 从恢复出来的记录里把序号计数器垫到已有最大值之后，避免重开后新生成的 id 与恢复来的撞车。
   * 只在 effect 里动 ref（不在渲染期读写），且只升不降。 */
  useEffect(() => {
    let max = 0;
    for (const run of runs) {
      max = Math.max(max, sequenceOf(run.id));
    }
    if (max > sequence.current) {
      sequence.current = max;
    }
  }, [runs]);

  /* 写穿：runs 变化后落盘。首帧不写（挂载值本就是存储内容，写回是空转；且 clearRuns
   * 的 removeStorageItem 不该被紧随的首帧 effect 又写回一份空表）。 */
  const skipNextPersist = useRef(true);
  useEffect(() => {
    if (skipNextPersist.current) {
      skipNextPersist.current = false;
      return;
    }
    writeStorageJson(RUNS_STORAGE_KEY, runs);
  }, [runs]);

  /* 跨窗口同步：别的窗口写了这份记录时，本窗口按存储重新 hydrate（与 workflow-run-store 同形）。 */
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === RUNS_STORAGE_KEY) {
        setRuns(hydrateRuns());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return { clearRuns, recordRun, runs };
}
