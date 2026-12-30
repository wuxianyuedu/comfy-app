/**
 * `workflow-detail` 的**形状契约与 JSON 解析**（拆分件）。
 *
 * 下发形状（`WorkflowDetailFull` 一族）与「把库里那一列 JSON 读成它」的四个小件：
 * 形状判别、解析、必须解析（否则抛）、位置列解析。纯数据、无 IO，是主文件与
 * JSON 构建件共同的地基。
 */

import "server-only";
import { TRPCError } from "@trpc/server";
import type { workflowTemplateRepository } from "~/lib/core/repository";
import { asRecord, type ApiWorkflowNode } from "~/lib/comfyui/raw";
import { isRecord } from "~/lib/is-record";
import type { IOParamSlot } from "~/lib/workflow/workflow-io-types";
import type { WorkflowParamMap } from "~/lib/workflow/workflow-param-map";
import type { WorkflowNoteTranslations } from "~/lib/workflow/workflow-note-translations";
import type {
  DetailNodeView,
  RawNodeMeta,
  RawViewPacket,
  WorkflowImageInputPort,
} from "~/lib/comfyui/workflow-detail-raw";
import type { WorkflowIOEntry } from "~/lib/comfyui/workflow-detail-io";
import type { BoundaryLink, BoundaryPin } from "~/lib/comfyui/workflow-subgraph-parse";

export type WorkflowDetailIOEntry = IOParamSlot & Omit<WorkflowIOEntry, "direction" | "kind">;

/** ComfyUI group frames 的下发形状（镜像客户端 WorkflowGroup，bypass 恒写入）。 */
export type WorkflowDetailGroup = {
  bounding: [number, number, number, number];
  bypass: boolean;
  color: string;
  id: string;
  title: string;
};

/** Note / MarkdownNote 注记的下发形状（镜像客户端 WorkflowNote）。 */
export type WorkflowDetailNote = {
  color: string;
  id: string;
  pos: [number, number];
  size: [number, number];
  text: string;
  title: string;
};

/** 详情转换所需的行类型（整行，含 `rawJson` / `positions` 两个大字段）。
 *  单独起名是为了让 `buildWorkflowDetailJson` 的参数可读——
 *  它只依赖这份行数据，不依赖调用方的其它上下文。 */
export type WorkflowDetailTemplateRow = NonNullable<
  Awaited<ReturnType<typeof workflowTemplateRepository.findByIdForUser>>
>;

/** 历史的 `GET /api/workflows/:id`（及其子图变体）返回的形状 ——
 *  与客户端 components/studio/wf-types.ts 里的 `WorkflowDetail` 接口对应。
 *  有些字段只出现在子图变体上。
 *  subgraph variant. */
export type WorkflowDetailFull = {
  /** 该工作流可运行的全部模式码（从 JSON 字符串列解析）。
   *  子图变体不带这个字段。改名 `availableModes` 以与 `WorkflowIOParam.modeOverrides`
   *  （按模式码的覆盖层）区分 —— 两者同名 `modes` 是历史命名地雷。 */
  availableModes?: Array<string>;
  /** 子图变体：哨兵连线 ↔ pin/槽位 的配对。 */
  boundaryLinks?: Array<BoundaryLink>;
  /** 子图变体：边界 pin 实体。 */
  boundaryPins?: {
    inputs: Array<BoundaryPin>;
    outputs: Array<BoundaryPin>;
  };
  defaultMode?: string | null;
  format: string;
  graph: Record<string, ApiWorkflowNode>;
  groups: Array<WorkflowDetailGroup>;
  hasRaw?: boolean;
  id: string;
  /** 图里全部 IMAGE / MASK 连线输入口（含**未暴露**的张量口，#4405）——
   *  参考图装载「追加端口」的候选。30s 服务端缓存里的旧条目可能没有这个
   *  字段，消费方按空处理（候选回落已暴露的 workflowIO 图片口）。 */
  imageInputPorts?: Array<WorkflowImageInputPort>;
  name: string;
  nodes: Array<DetailNodeView>;
  notes: Array<WorkflowDetailNote>;
  /** 说明页签译文（按原文 hash）；旧缓存条目可能缺失。 */
  noteTranslations?: WorkflowNoteTranslations;
  /** `paramMap` JSON 列。形状的唯一出处是 `WorkflowParamMap` —— 这里声明成
   *  「一层 key → string」曾与运行时不符（库里是按模式归拢的三层结构），且没有
   *  任何消费点按它读（`buildWorkflowDetailJson` 此前靠 `as` 洗白）。 */
  paramMap: WorkflowParamMap;
  /** 子图变体：顶层工作流的 id。 */
  parentId?: string;
  positions: Record<string, [number, number]> | null;
  /** 导入时的原始 RAW（UI 格式）JSON。 */
  rawJson?: unknown;
  rawNodes: Array<RawNodeMeta>;
  /** 从 rawJson 重新推导出的 RAW 视图包（nodes / positions / graph）。 */
  rawView?: RawViewPacket | null;
  source?: "local" | "online";
  sourceMissing?: boolean;
  sourceOutdated?: boolean;
  sourcePath?: string | null;
  /** 子图变体：请求的子图 UUID。 */
  subgraphUid?: string;
  taskType: string;
  usable?: boolean;
  workflowIO: Record<string, WorkflowDetailIOEntry>;
};

/** 运行时校验一条序列化详情（缓存读回 / 自产 JSON 的边界）。 */
function isWorkflowDetailFull(value: unknown): value is WorkflowDetailFull {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["name"] === "string" &&
    typeof value["taskType"] === "string" &&
    typeof value["format"] === "string" &&
    isRecord(value["graph"]) &&
    Array.isArray(value["nodes"]) &&
    Array.isArray(value["groups"]) &&
    Array.isArray(value["notes"]) &&
    Array.isArray(value["rawNodes"]) &&
    (value["positions"] === null || isRecord(value["positions"]))
  );
}

/** 读回序列化详情；形状不可用（含 JSON 语法错误）返回 null。 */
export function parseWorkflowDetailJson(json: string): WorkflowDetailFull | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return isWorkflowDetailFull(parsed) ? parsed : null;
}

/** 读回**自产**的序列化详情：形状不可用说明内部序列化坏了，按 500 抛出。 */
export function requireWorkflowDetailJson(json: string): WorkflowDetailFull {
  const detail = parseWorkflowDetailJson(json);
  if (detail === null) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "工作流详情序列化结果形状不可用",
    });
  }
  return detail;
}

/** 坐标元组守卫：至少 [x, y] 两个 number。 */
function isPositionTuple(v: unknown): v is [number, number] {
  return Array.isArray(v) && v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number";
}

/** `positions` DB 列（JSON）→ 坐标表；非对象回落 null，非法条目丢弃。 */
export function parsePositionsColumn(value: unknown): Record<string, [number, number]> | null {
  const rec = asRecord(value);
  if (rec === null) {
    return null;
  }
  const out: Record<string, [number, number]> = {};
  for (const [key, pos] of Object.entries(rec)) {
    if (isPositionTuple(pos)) {
      out[key] = [pos[0], pos[1]];
    }
  }
  return out;
}

/** 把已读出的工作流行转换成下发给客户端的序列化 JSON。
 *
 *  这是 `buildWorkflowDetailFull` 里那段 278 行 `cacheJson` 闭包的正身：闭包体
 *  只被调用一次、又不返回值对象而是一段 JSON 字符串，所以「它做了什么」在调用点
 *  看不出来，缩进还与外层脱节（ISSUE #570 第 4 项）。抽成具名函数后语义与调用点
 *  分开、可单独 profile，`cacheJson` 在那头只做缓存包裹。
 *
 *  `sourcePath` / `sourceChanged` / `sourceMissing` 由调用方（re-import 判定）
 *  算好后传入 —— 本函数只管转换，不碰磁盘。 */
