"use client";

// ── 「测试模型能力」一格运行态（从 use-model-test-generate 拆出，ISSUE #6602）──
// use-model-test-generate 越过文件规模收缩棘轮（基线 530 行），按职责先把「运行态形状」
// 这条独立关注点搬出来：ModelTestSession（用途 + 模式 + 模型一格的 state，#4080 评论 12）、
// 它的空态工厂、以及「必备口缺漏清单」纯判据。use-model-test-generate 原样再导出
// 会话类型与工厂，既有 import 不改；缺漏判据由生成编排按需引入。

import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import { DEFAULT_CHAT_PARAMETERS } from "../model-test-config";
import type {
  ChatParameters,
  ModelTestInputMode,
  ModelTestInputRow,
  ModelTestValues,
} from "../model-test-config";
import type { ModelTestResult, ModelTestUsage } from "../model-test-result";

/** 每个用途 / 模式 / 模型格的执行日志最多保留的条数（会话与运行记录同一上限）。 */
export const MODEL_TEST_TASK_LOG_LIMIT = 300;

/** 一格（用途 + 模式 + 模型）的运行态（#4080 评论 12）：切走再切回各看各的，
 *  不同格可同时测试。 */
export type ModelTestSession = {
  chatParameters: ChatParameters;
  error: string | null;
  generating: boolean;
  generatingSince: number | null;
  inputMode: ModelTestInputMode;
  jsonText: string;
  /** 原生 IO 表单的 seed 四态覆盖（ioKey → 模式），随 IO 默认值播种。 */
  nativeSeedModes: Record<string, string>;
  /** 原生 IO 表单值（ioKey → 值；仅本地工作流候选使用，切模型不丢）。 */
  nativeValues: Record<string, unknown>;
  notice: { kind: "ok" | "err"; text: string } | null;
  /** 该格的「实际请求」预览行（dry-run 产物；#4080 评论 20：生成中保持可见）。 */
  previewRows: Array<ApiCallDebugRow>;
  /** 响应读数（真实调用回来了什么）：与「请求」分区显示（#4080 评论 13）。 */
  responseRows: Array<ApiCallDebugRow>;
  result: ModelTestResult;
  /** 本地提交行（工作流候选在封装后升级为带 workflowInputs 落点清单的实况）。 */
  submissionRow: ApiCallDebugRow | null;
  /** 本地工作流任务 id（入队后登记）：「大屏查看日志」弹窗按它连 SSE。 */
  taskId: string | null;
  taskLogs: Array<TaskLogEntry>;
  /** 最近一次对话测试的用量（非对话 / 失败时 null）。 */
  usage: ModelTestUsage | null;
  /** 该格的统一输入表单值（#4080 评论 19：切模型不丢已填参数）。 */
  values: ModelTestValues;
  /** 本地工作流任务进度（SSE state 帧）：pct 之外尽量带采样步数（value/max），
   *  进度面板的「553/8196 · it/s」由它算。 */
  workflowProgress: { label?: string; max?: number; pct: number; value?: number } | null;
};

/** 空会话（没有运行过的格的缺省态）。 */
export function emptyModelTestSession(): ModelTestSession {
  return {
    chatParameters: { ...DEFAULT_CHAT_PARAMETERS },
    error: null,
    generating: false,
    generatingSince: null,
    inputMode: "unified",
    jsonText: "",
    notice: null,
    nativeValues: {},
    nativeSeedModes: {},
    values: {},
    previewRows: [],
    responseRows: [],
    result: null,
    usage: null,
    submissionRow: null,
    taskId: null,
    taskLogs: [],
    workflowProgress: null,
  };
}

/** 必备口缺漏清单（#3949 需求 6/7 起：参考图行按数组判空，其余按单值判空）。 */
export function missingRequiredLabels(
  rows: ReadonlyArray<ModelTestInputRow>,
  values: ModelTestValues,
  referenceCount: number,
): Array<string> {
  return rows
    .filter((row) => row.required && !row.disabled && row.valueKey !== null)
    .filter((row) => {
      if (row.id === "reference-image") {
        /* 参考图行（#3949 需求 6/7）的值在数组里，不看 values.image。 */
        return referenceCount === 0;
      }
      const key = row.valueKey;
      return key !== null && (values[key]?.trim() ?? "") === "";
    })
    .map((row) => row.label);
}
