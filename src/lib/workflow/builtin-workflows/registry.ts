/**
 * 跟仓库走的内置工作流固件：纯数据 + 只读校验，不碰 IO / DB。
 *
 * 固件把整行在线工作流（RAW、paramMap、workflowIO、modes、默认模式、布局）收在仓库里，
 * 这样性能修复（关掉 caption 扩写节点的 thinking——开着它单条出图可达 5~11 分钟且极易超时）随代码走，而不是只停在本机
 * 被 gitignore 的 db.sqlite 里。补种执行者走仓储层，本模块只提供可校验的种子。
 */
import { isRecord } from "~/lib/is-record";
import { parseWorkflowIOMap } from "../workflow-io-types";
import { parseWorkflowParamMap } from "../workflow-param-map";
import { parseModesJson } from "../workflow-types";
import { parseWorkflowNoteTranslations } from "../workflow-note-translations";
import firmware from "./minimax-h3-image-t2i.json";

/** 一条内置工作流固件在仓储层的形状（字段与 workflowTemplate 行一一对应）。 */
export type BuiltinWorkflowSeed = {
  defaultMode: string | null;
  hasRaw: boolean;
  /** 稳定标识：补种按它判重，用户改名也不会丢身份。 */
  id: string;
  /** 固件清单键（日志与一致性读数里用）。 */
  key: string;
  modes: Array<string>;
  name: string;
  /** 说明页签译文（按原文 hash；随固件发布共享）。 */
  noteTranslations: unknown;
  paramMap: unknown;
  positions: unknown;
  rawJson: unknown;
  taskType: string;
  /** 按工作流独立超时（ISSUE #5378）：null = 沿用全局档；正数 = 毫秒。 */
  timeoutMs: number | null;
  workflowIO: unknown;
};

/** 把 JSON 固件读成权威种子形状；畸形字段就地报错，不静默降级。 */
export function parseBuiltinWorkflow(value: unknown): BuiltinWorkflowSeed {
  if (!isRecord(value)) {
    throw new Error("内置工作流固件不是对象");
  }
  const { id, key, name, taskType, defaultMode, rawJson, positions } = value;
  if (
    typeof id !== "string" ||
    id === "" ||
    typeof key !== "string" ||
    key === "" ||
    typeof name !== "string" ||
    name === "" ||
    typeof taskType !== "string" ||
    taskType === ""
  ) {
    throw new Error("内置工作流固件缺少 id / key / name / taskType");
  }
  const paramMap = parseWorkflowParamMap(value["paramMap"]);
  if (paramMap === null) {
    throw new Error(`内置工作流固件 ${key} 的 paramMap 不合法`);
  }
  return {
    id,
    key,
    name,
    taskType,
    modes: parseModesJson(value["modes"]),
    defaultMode: typeof defaultMode === "string" ? defaultMode : null,
    rawJson,
    paramMap,
    workflowIO: parseWorkflowIOMap(value["workflowIO"]),
    noteTranslations: parseWorkflowNoteTranslations(value["noteTranslations"]),
    positions: positions ?? null,
    hasRaw: value["hasRaw"] === true,
    timeoutMs: typeof value["timeoutMs"] === "number" ? value["timeoutMs"] : null,
  };
}

/** 递归找 RAW（含子图）里所有 TextGenerateV2 的 thinking 槽位值。 */
function captionThinkingValues(raw: unknown): Array<unknown> {
  const values: Array<unknown> = [];
  const visit = (node: unknown, depth: number): void => {
    if (depth > 6 || !isRecord(node)) {
      return;
    }
    if (
      node["type"] === "TextGenerateV2" &&
      Array.isArray(node["inputs"]) &&
      Array.isArray(node["widgets_values"])
    ) {
      /* widgets_values 只按「带 widget 的输入」顺序排列，inputs 数组里还夹着
       * clip / image / audio 这些连线输入，不能直接用 inputs 的下标。 */
      let widgetIndex = -1;
      for (const input of node["inputs"]) {
        if (!isRecord(input) || !isRecord(input["widget"])) {
          continue;
        }
        widgetIndex++;
        if (input["widget"]["name"] === "thinking") {
          values.push(node["widgets_values"][widgetIndex]);
          break;
        }
      }
    }
    if (Array.isArray(node["nodes"])) {
      for (const child of node["nodes"]) {
        visit(child, depth + 1);
      }
    }
    if (isRecord(node["definitions"]) && Array.isArray(node["definitions"]["subgraphs"])) {
      for (const subgraph of node["definitions"]["subgraphs"]) {
        visit(subgraph, depth + 1);
      }
    }
  };
  visit(raw, 0);
  return values;
}

/** 固件一致性校验：返回问题清单（空数组 = 可用）。只读、不抛。 */
export function validateBuiltinWorkflow(seed: BuiltinWorkflowSeed): Array<string> {
  const problems: Array<string> = [];
  if (seed.modes.length === 0) {
    problems.push(`${seed.key}：modes 为空`);
  }
  if (seed.defaultMode !== null && !seed.modes.includes(seed.defaultMode)) {
    problems.push(`${seed.key}：defaultMode 不在 modes 里`);
  }
  if (!isRecord(seed.rawJson) || !Array.isArray(seed.rawJson["nodes"])) {
    problems.push(`${seed.key}：rawJson 没有 nodes 数组`);
  }
  if (!isRecord(seed.paramMap) || !isRecord(seed.paramMap["source"])) {
    problems.push(`${seed.key}：paramMap.source（对外参数连线）缺失`);
  }
  if (!isRecord(seed.workflowIO) || Object.keys(seed.workflowIO).length === 0) {
    problems.push(`${seed.key}：workflowIO（模式默认值）为空`);
  }
  const thinking = captionThinkingValues(seed.rawJson);
  // 只有「存在 caption 扩写节点、且 thinking 开着」才判不一致。没有该节点的固件（如 I2I 编辑类
  // 工作流）不涉及这条性能修复，不能因取不到 thinking 就误判「未关闭」而拒绝写回。
  if (thinking.some((v) => v === true || v === "true" || v === 1)) {
    problems.push(
      `${seed.key}：caption 扩写节点的 thinking 未关闭——开着它单条出图可达 5~11 分钟且极易超时，官方版要求关闭`,
    );
  }
  if (seed.timeoutMs !== null && (!Number.isFinite(seed.timeoutMs) || seed.timeoutMs <= 0)) {
    problems.push(`${seed.key}：timeoutMs 必须是正数毫秒或 null`);
  }
  return problems;
}

/** 仓库固件的唯一清单（编译期 import，随代码走）。 */
export const BUILTIN_WORKFLOWS: ReadonlyArray<BuiltinWorkflowSeed> = Object.freeze([
  parseBuiltinWorkflow(firmware),
]);

/** 按稳定 id 查固件里的独立超时：没有对应固件 / 固件未配置 ⇒ null。
 *  入队解析时它优先于行内 paramMap，保证「改仓库 JSON 即对所有在线行生效」。 */
export function builtinTimeoutMsForId(id: string): number | null {
  const seed = BUILTIN_WORKFLOWS.find((workflow) => workflow.id === id);
  return seed?.timeoutMs ?? null;
}

/** 一条可写成固件的在线工作流行（只取固件需要的列，避免把 userId 等私有列写进版本库）。 */
export type OfficializableWorkflowRow = {
  defaultMode: string | null;
  hasRaw: boolean | null;
  id: string;
  modes: string | Array<string>;
  name: string;
  noteTranslations?: unknown;
  paramMap: unknown;
  positions: unknown;
  rawJson: unknown;
  taskType: string;
  workflowIO: unknown;
};

/** 由在线工作流行生成固件种子的 key：名字变 slug，安全文件名（#5869）。
 *  同名多次另存会被调用方按 id 查重后复用同一文件，不会堆出两份。 */
export function firmwareKeyOf(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return slug === "" ? "workflow" : slug;
}

/** DB 行 → 固件 JSON 形状（#5869）。纯函数，不碰 IO / DB；校验交给
 *  `parseBuiltinWorkflow` + `validateBuiltinWorkflow`，写盘交给 store.server。 */
export function seedFromWorkflowRow(row: OfficializableWorkflowRow): BuiltinWorkflowSeed {
  return {
    id: row.id,
    key: firmwareKeyOf(row.name),
    name: row.name,
    taskType: row.taskType,
    modes: parseModesJson(row.modes),
    defaultMode: row.defaultMode,
    rawJson: row.rawJson,
    paramMap: parseWorkflowParamMap(row.paramMap) ?? {},
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    workflowIO: parseWorkflowIOMap(row.workflowIO) ?? {},
    noteTranslations: parseWorkflowNoteTranslations(row.noteTranslations),
    positions: row.positions ?? null,
    hasRaw: row.hasRaw === true,
    timeoutMs: null,
  };
}
