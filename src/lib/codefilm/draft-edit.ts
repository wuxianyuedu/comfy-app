/** 合同草稿（界面里的 JSON 文本）的结构化小编辑（纯函数，无 IO）。
 *
 *  工作台的「资产目录」只改三个位置：配色引用 `render.paletteRef`、天穹引用
 *  `render.skyRef`、场景预设追加 `render.setPresetRefs`。这些改动走同一份实现，
 *  避免每个按钮各写一遍 `JSON.parse` / 拼装（§12.12）。
 */
import { isRecord } from "~/lib/is-record";
import { BUILTIN_CHARACTERS } from "./builtin-characters";
import { findSetPreset } from "./builtins";
import type { CAMERA_MOVE_IDS } from "./builtin-camera-moves";
import type { COMPOSITION_IDS } from "./builtin-compositions";
import type { CUT_KIND_IDS } from "./builtin-cuts";
import type { LINE_STYLE_IDS, PaperMode } from "./builtin-line-styles";

export type DraftPatch = {
  /** 追加一个内置角色（已存在同 id 则不重复）。 */
  addCharacterId?: string;
  addSetRef?: string;
  /** 给所有已有机位的镜头套运镜模板（L3）。 */
  cameraMoveRef?: (typeof CAMERA_MOVE_IDS)[number];
  /** 给所有已有机位的镜头套构图模板（L3）。 */
  composition?: (typeof COMPOSITION_IDS)[number];
  /** 线稿样式预设（L3）：写进 render.lineStyle.presetRef。 */
  lineStylePreset?: (typeof LINE_STYLE_IDS)[number];
  /** 程序化配乐（L3 声音）：写进 render.musicRef；`none` 删除该键（无声）。 */
  musicRef?: "dusk" | "night" | "none";
  paletteRef?: string;
  /** 纸面质感档：dots 网点 / watercolor 水彩边缘；null = 关闭（写 paperGrain 0，覆盖预设默认）。 */
  paperMode?: PaperMode | null;
  /** 删除落在这一帧的切点。 */
  removeCutAtFrame?: number;
  /** 场景预设 + 它的推荐机位：一次写进 setPresetRefs 与每条镜头的 cameraSpec。 */
  setWithCameraRef?: string;
  /** 逐镜字段；shotIds 省略 = 全部镜头。composition / move 只作用于已有机位的镜头。 */
  shotFields?: {
    clearComposition?: boolean;
    clearMove?: boolean;
    composition?: (typeof COMPOSITION_IDS)[number];
    lineQuality?: "default" | "enhanced";
    move?: (typeof CAMERA_MOVE_IDS)[number];
    shotIds?: Array<string>;
  };
  skyRef?: string;
  /** 切点：同 atFrame 覆盖，否则追加并按帧升序（结构化编辑器）。 */
  upsertCut?: {
    atFrame: number;
    /** 软切必填正数；硬切强制写 0。 */
    duration?: number;
    kind: (typeof CUT_KIND_IDS)[number];
  };
};

export type DraftPatchResult = { error: string | null; text: string };

function stringRefsOf(value: unknown): Array<string> {
  return Array.isArray(value) ? value.filter((ref): ref is string => typeof ref === "string") : [];
}

function appendStringRef(render: Record<string, unknown>, key: string, ref: string): void {
  const current = stringRefsOf(render[key]);
  if (!current.includes(ref)) {
    render[key] = [...current, ref];
  }
}

function applyRenderBasics(render: Record<string, unknown>, patch: DraftPatch): void {
  if (patch.paletteRef !== undefined) {
    render["paletteRef"] = patch.paletteRef;
    delete render["palette"];
  }
  if (patch.musicRef !== undefined) {
    if (patch.musicRef === "none") {
      delete render["musicRef"];
    } else {
      render["musicRef"] = patch.musicRef;
    }
  }
  if (patch.skyRef !== undefined) {
    render["skyRef"] = patch.skyRef;
    delete render["sky"];
  }
  if (patch.addSetRef !== undefined) {
    appendStringRef(render, "setPresetRefs", patch.addSetRef);
  }
}

function applyCharacterPatch(
  next: Record<string, unknown>,
  parsed: Record<string, unknown>,
  addCharacterId: string | undefined,
): string | null {
  if (addCharacterId === undefined) {
    return null;
  }
  const preset = BUILTIN_CHARACTERS.find((character) => character.id === addCharacterId);
  if (preset === undefined) {
    return `未知内置角色 ${addCharacterId}`;
  }
  const rawCharacters: unknown = parsed["characters"];
  const existing: Array<unknown> = Array.isArray(rawCharacters) ? rawCharacters : [];
  const has = existing.some((character) => isRecord(character) && character["id"] === preset.id);
  next["characters"] = has ? existing : [...existing, preset];
  return null;
}

function applySetWithCameraPatch(
  next: Record<string, unknown>,
  render: Record<string, unknown>,
  parsed: Record<string, unknown>,
  setWithCameraRef: string | undefined,
): string | null {
  if (setWithCameraRef === undefined) {
    return null;
  }
  const preset = findSetPreset(setWithCameraRef);
  if (preset === undefined) {
    return `未知场景预设 ${setWithCameraRef}`;
  }
  appendStringRef(render, "setPresetRefs", preset.id);
  if (preset.camera !== undefined) {
    const maybeShots: unknown = parsed["shots"];
    if (Array.isArray(maybeShots)) {
      next["shots"] = (maybeShots as Array<unknown>).map((shot) => {
        if (!isRecord(shot) || !isRecord(shot["cameraSpec"])) {
          return shot;
        }
        return {
          ...shot,
          cameraSpec: {
            ...shot["cameraSpec"],
            ...(preset.camera?.lens === undefined ? {} : { lens: preset.camera.lens }),
            position: preset.camera?.position,
            target: preset.camera?.target,
          },
        };
      });
    }
  }
  return null;
}

function applyCameraTemplatePatch(
  next: Record<string, unknown>,
  parsed: Record<string, unknown>,
  patch: DraftPatch,
): string | null {
  if (patch.cameraMoveRef === undefined && patch.composition === undefined) {
    return null;
  }
  const maybeShots: unknown = parsed["shots"];
  if (!Array.isArray(maybeShots)) {
    return "合同缺少 shots 数组";
  }
  const rawShots: Array<unknown> = maybeShots;
  let applied = 0;
  next["shots"] = rawShots.map((shot) => {
    if (!isRecord(shot) || !isRecord(shot["cameraSpec"])) {
      return shot;
    }
    applied += 1;
    return {
      ...shot,
      cameraSpec: {
        ...shot["cameraSpec"],
        ...(patch.cameraMoveRef === undefined ? {} : { move: { moveRef: patch.cameraMoveRef } }),
        ...(patch.composition === undefined ? {} : { composition: patch.composition }),
      },
    };
  });
  return applied === 0 ? "没有带机位的镜头可套模板（先给镜头补 cameraSpec）" : null;
}

function applyTimelinePatch(
  next: Record<string, unknown>,
  parsed: Record<string, unknown>,
  patch: DraftPatch,
): string | null {
  if (patch.upsertCut === undefined && patch.removeCutAtFrame === undefined) {
    return null;
  }
  const rawTimeline: Record<string, unknown> = isRecord(parsed["timeline"])
    ? parsed["timeline"]
    : {};
  const rawCuts: Array<unknown> = Array.isArray(rawTimeline["cuts"]) ? rawTimeline["cuts"] : [];
  let cuts: Array<Record<string, unknown>> = rawCuts.filter(isRecord);
  if (patch.removeCutAtFrame !== undefined) {
    cuts = cuts.filter((cut) => cut["atFrame"] !== patch.removeCutAtFrame);
  }
  if (patch.upsertCut !== undefined) {
    const { atFrame, kind, duration } = patch.upsertCut;
    if (!Number.isInteger(atFrame) || atFrame <= 0) {
      return "切点帧必须是正整数";
    }
    const normalized: Record<string, unknown> =
      kind === "hard"
        ? { atFrame, kind, duration: 0 }
        : duration === undefined
          ? { atFrame, kind }
          : { atFrame, kind, duration };
    cuts = [...cuts.filter((cut) => cut["atFrame"] !== atFrame), normalized];
    cuts.sort((a, b) => Number(a["atFrame"]) - Number(b["atFrame"]));
  }
  next["timeline"] = { ...rawTimeline, cuts };
  return null;
}

function applyShotFieldsPatch(
  next: Record<string, unknown>,
  parsed: Record<string, unknown>,
  fields: NonNullable<DraftPatch["shotFields"]>,
): string | null {
  const maybeShots: unknown = parsed["shots"];
  if (!Array.isArray(maybeShots)) {
    return "合同缺少 shots 数组";
  }
  const wanted = fields.shotIds === undefined ? null : new Set(fields.shotIds);
  const needsCamera =
    fields.composition !== undefined ||
    fields.move !== undefined ||
    fields.clearComposition === true ||
    fields.clearMove === true;
  let matched = 0;
  let cameraMatched = 0;
  next["shots"] = (maybeShots as Array<unknown>).map((shot) => {
    if (!isRecord(shot)) {
      return shot;
    }
    const shotId = typeof shot["id"] === "string" ? shot["id"] : "";
    if (wanted !== null && !wanted.has(shotId)) {
      return shot;
    }
    matched += 1;
    const updated: Record<string, unknown> = { ...shot };
    if (fields.lineQuality !== undefined) {
      updated["lineQuality"] = fields.lineQuality;
    }
    if (needsCamera) {
      if (!isRecord(shot["cameraSpec"])) {
        return shot;
      }
      cameraMatched += 1;
      updated["cameraSpec"] = mergeShotCameraSpec(shot["cameraSpec"], fields);
    }
    return updated;
  });
  if (matched === 0) {
    return "没有可编辑的镜头（shotIds 未命中）";
  }
  if (needsCamera && cameraMatched === 0) {
    return "没有带机位的镜头可套模板（先给镜头补 cameraSpec）";
  }
  return null;
}

function mergeShotCameraSpec(
  source: Record<string, unknown>,
  fields: NonNullable<DraftPatch["shotFields"]>,
): Record<string, unknown> {
  const cameraSpec: Record<string, unknown> = { ...source };
  if (fields.composition !== undefined) {
    cameraSpec["composition"] = fields.composition;
  } else if (fields.clearComposition === true) {
    delete cameraSpec["composition"];
  }
  if (fields.move !== undefined) {
    cameraSpec["move"] = { moveRef: fields.move };
  } else if (fields.clearMove === true) {
    delete cameraSpec["move"];
  }
  return cameraSpec;
}

function applyLineStylePatch(render: Record<string, unknown>, patch: DraftPatch): void {
  if (patch.lineStylePreset !== undefined) {
    render["lineStyle"] = { presetRef: patch.lineStylePreset };
  }
  if (patch.paperMode === undefined) {
    return;
  }
  const current = isRecord(render["lineStyle"]) ? { ...render["lineStyle"] } : {};
  if (patch.paperMode === null) {
    current["paperGrain"] = 0;
    delete current["paperMode"];
  } else {
    current["paperMode"] = patch.paperMode;
    const grain = typeof current["paperGrain"] === "number" ? current["paperGrain"] : 0;
    // 已有显式颗粒强度就保留；没有则按档给默认值（与预设默认一致）。
    current["paperGrain"] = grain > 0 ? grain : patch.paperMode === "dots" ? 0.25 : 0.3;
  }
  render["lineStyle"] = current;
}

/** 在草稿 JSON 上打这批补丁；解析失败 / 顶层不是对象都只报错、不改文本。 */
export function patchContractDraft(text: string, patch: DraftPatch): DraftPatchResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "合同不是合法 JSON，先修好再插入预设", text };
  }
  if (!isRecord(parsed)) {
    return { error: "合同顶层必须是对象", text };
  }
  const next: Record<string, unknown> = { ...parsed };
  const render = isRecord(parsed["render"]) ? { ...parsed["render"] } : {};
  applyRenderBasics(render, patch);
  const errors = [
    applyCharacterPatch(next, parsed, patch.addCharacterId),
    applySetWithCameraPatch(next, render, parsed, patch.setWithCameraRef),
    applyCameraTemplatePatch(next, parsed, patch),
    applyTimelinePatch(next, parsed, patch),
    patch.shotFields === undefined ? null : applyShotFieldsPatch(next, parsed, patch.shotFields),
  ];
  const error = errors.find((item): item is string => item !== null);
  if (error !== undefined) {
    return { error, text };
  }
  applyLineStylePatch(render, patch);
  next["render"] = render;
  return { error: null, text: JSON.stringify(next, null, 2) };
}

/** QA issue 的结构化归属：让校验错误能落到控件旁，而不是只在顶部列表里。 */
export type DraftIssueScope = {
  cutMessages: Map<number, Array<string>>;
  other: Array<{ message: string; path: string }>;
  renderMessages: Array<string>;
  shotMessages: Map<string, Array<string>>;
};

/**
 * 按 `path` 前缀把 issue 归到切点 / 镜头 / 资产 / 其余四档（纯函数）。
 * 镜头 path 既有 `shots[0].…`（下标）也有 `shots.s1.…`（id）两种形状，
 * 用 `shotIds` 把下标换成 id，控件侧只认一个键。
 */
export function scopeDraftIssues(
  issues: ReadonlyArray<{ message: string; path: string }>,
  shotIds: ReadonlyArray<string>,
): DraftIssueScope {
  const scope: DraftIssueScope = {
    cutMessages: new Map(),
    other: [],
    renderMessages: [],
    shotMessages: new Map(),
  };
  const push = <K>(map: Map<K, Array<string>>, key: K, message: string): void => {
    const list = map.get(key) ?? [];
    list.push(message);
    map.set(key, list);
  };
  for (const issue of issues) {
    const cut = /^timeline\.cuts\[(?<index>\d+)\]/.exec(issue.path);
    if (cut !== null) {
      push(scope.cutMessages, Number(cut.groups?.["index"]), issue.message);
      continue;
    }
    const byIndex = /^shots\[(?<index>\d+)\]/.exec(issue.path);
    const byId = /^shots\.(?<id>[^.]+)/.exec(issue.path);
    if (byIndex !== null || byId !== null) {
      const key =
        byIndex === null ? byId?.groups?.["id"] : shotIds[Number(byIndex.groups?.["index"])];
      if (key === undefined) {
        scope.other.push(issue);
      } else {
        push(scope.shotMessages, key, issue.message);
      }
      continue;
    }
    if (issue.path.startsWith("render.")) {
      scope.renderMessages.push(issue.message);
      continue;
    }
    scope.other.push(issue);
  }
  return scope;
}
