// 项目级默认工作流与 run 启动前的有效工作流解析（纯函数）。
// 项目设置保存四类默认工作流；run.start 未显式传图类 / 视频类时按「入参 → run 现值 → 项目默认」回落。
import { asRecord } from "~/lib/is-record";

export type ProjectWorkflowDefaults = {
  imageWorkflowId: string;
  lipSyncWorkflowId: string;
  ttsWorkflowId: string;
  videoWorkflowId: string;
};

export type WorkflowDefaultsPatch = Partial<ProjectWorkflowDefaults>;

export const EMPTY_WORKFLOW_DEFAULTS: ProjectWorkflowDefaults = {
  imageWorkflowId: "",
  lipSyncWorkflowId: "",
  ttsWorkflowId: "",
  videoWorkflowId: "",
};

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 读侧归一：缺失 / 脏类型 / 旧形状一律回落空串，不抛。 */
export function normalizeProjectWorkflowDefaults(raw: unknown): ProjectWorkflowDefaults {
  const rec = asRecord(raw) ?? {};
  return {
    imageWorkflowId: textOf(rec["imageWorkflowId"]),
    lipSyncWorkflowId: textOf(rec["lipSyncWorkflowId"]),
    ttsWorkflowId: textOf(rec["ttsWorkflowId"]),
    videoWorkflowId: textOf(rec["videoWorkflowId"]),
  };
}

/** 局部更新：只覆盖 patch 里显式给出的字段（空串表示清空）。 */
export function mergeWorkflowDefaults(
  current: ProjectWorkflowDefaults,
  patch: WorkflowDefaultsPatch,
): ProjectWorkflowDefaults {
  return {
    imageWorkflowId:
      patch.imageWorkflowId === undefined ? current.imageWorkflowId : patch.imageWorkflowId.trim(),
    lipSyncWorkflowId:
      patch.lipSyncWorkflowId === undefined
        ? current.lipSyncWorkflowId
        : patch.lipSyncWorkflowId.trim(),
    ttsWorkflowId:
      patch.ttsWorkflowId === undefined ? current.ttsWorkflowId : patch.ttsWorkflowId.trim(),
    videoWorkflowId:
      patch.videoWorkflowId === undefined ? current.videoWorkflowId : patch.videoWorkflowId.trim(),
  };
}

export type RunWorkflowSelection = {
  defaults: ProjectWorkflowDefaults;
  imageWorkflowId: string;
  source: {
    image: "input" | "run" | "project" | "missing";
    video: "input" | "run" | "project" | "missing";
  };
  videoWorkflowId: string;
};

function pickWorkflow(
  inputValue: string | undefined,
  runValue: string,
  projectValue: string,
): { source: "input" | "run" | "project" | "missing"; value: string } {
  const explicit = typeof inputValue === "string" ? inputValue.trim() : "";
  if (explicit !== "") {
    return { source: "input", value: explicit };
  }
  const fromRun = runValue.trim();
  if (fromRun !== "") {
    return { source: "run", value: fromRun };
  }
  const fromProject = projectValue.trim();
  if (fromProject !== "") {
    return { source: "project", value: fromProject };
  }
  return { source: "missing", value: "" };
}

/** 解析本次 run.start 生效的图类 / 视频类工作流 id 及来源（用于可读报错与回写）。 */
export function resolveRunWorkflowSelection(args: {
  current: { imageWorkflowId: string; videoWorkflowId: string };
  defaults: ProjectWorkflowDefaults;
  input: { imageWorkflowId?: string | undefined; videoWorkflowId?: string | undefined };
}): RunWorkflowSelection {
  const image = pickWorkflow(
    args.input.imageWorkflowId,
    args.current.imageWorkflowId,
    args.defaults.imageWorkflowId,
  );
  const video = pickWorkflow(
    args.input.videoWorkflowId,
    args.current.videoWorkflowId,
    args.defaults.videoWorkflowId,
  );
  return {
    defaults: args.defaults,
    imageWorkflowId: image.value,
    source: { image: image.source, video: video.source },
    videoWorkflowId: video.value,
  };
}

export type RunWorkflowAvailability = {
  image: "ok" | "missing" | "unavailable";
  video: "ok" | "missing" | "unavailable";
};

/** 启动前把缺失与失效合并成一条可行动错误；全部可用返回 null。 */
export function runStartWorkflowError(args: {
  availability: RunWorkflowAvailability;
  imageWorkflowId: string;
  videoWorkflowId: string;
}): string | null {
  const reasons: Array<string> = [];
  if (args.availability.image === "missing") {
    reasons.push("缺少图类工作流（imageWorkflowId）");
  } else if (args.availability.image === "unavailable") {
    reasons.push(`图类工作流 ${args.imageWorkflowId} 不存在、已停用或无权使用`);
  }
  if (args.availability.video === "missing") {
    reasons.push("缺少视频类工作流（videoWorkflowId）");
  } else if (args.availability.video === "unavailable") {
    reasons.push(`视频类工作流 ${args.videoWorkflowId} 不存在、已停用或无权使用`);
  }
  if (reasons.length === 0) {
    return null;
  }
  return (
    `无法启动自主执行：${reasons.join("；")}。` +
    "请先到「工作流库」导入并启用对应工作流（可从「漫剧推荐工作流包」一键下载），" +
    "再到项目设置的「默认工作流」里选择；" +
    "也可以在启动时显式传入：agent:film 用 --image-workflow / --video-workflow，" +
    "MCP run.start 传 imageWorkflowId / videoWorkflowId。"
  );
}

/** 解析本次 run 生效的 TTS 工作流：入参 → run 现值 → 项目默认（空串 = 不配音）。 */
export function resolveRunTtsWorkflowId(args: {
  current: string;
  defaults: ProjectWorkflowDefaults;
  input: string | undefined;
}): string {
  const explicit = typeof args.input === "string" ? args.input.trim() : "";
  if (explicit !== "") {
    return explicit;
  }
  const fromRun = args.current.trim();
  if (fromRun !== "") {
    return fromRun;
  }
  return args.defaults.ttsWorkflowId;
}
