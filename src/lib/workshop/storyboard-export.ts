/**
 * 分镜专业字段与导出（ISSUE #5507 / G-QA-FIELD / #5486）：纯函数层。
 *
 * 把 `Shot` 归一成可读导出行，并把三档格式序列化出去：
 *   ① 人读分镜表 → CSV（`storyboardToCsv`）；
 *   ② 剧本交换 → Fountain（`scriptToFountain`）；
 *   ③ 后期交接 → EDL（`editDecisionListExport`）。
 *
 * 纯函数口径：只吃数据、吐字符串 / 行数组，不碰 IO、DB、时钟；未知字段由调用方
 * 在导入侧留出 `unrecognized` 口径，本模块不替导入方做静默吞掉。
 */
import type { Shot } from "./types";
import { shotLabel, shotNumber } from "./shot-label";

/** 可读导出行：从 Shot 归一后的字段子集（专业字段缺省即缺，不替填假值）。 */
export type StoryboardExportRow = {
  actionBeat?: string;
  cameraAngle?: string;
  cameraFocalLength?: number;
  characterIds: ReadonlyArray<string>;
  description: string;
  dialogueTiming?: string;
  id: string;
  index: number;
  negativePrompt: string;
  notes?: string;
  prompt: string;
  sceneHeading: string;
  shotType: string;
  soundMood?: string;
};

/** 从 `Shot` 归一成导出行；专业字段未给 → 该键整体缺省（不补空串假值）。 */
export function storyboardExportRows(shots: ReadonlyArray<Shot>): Array<StoryboardExportRow> {
  return shots.map((shot) => {
    const row: StoryboardExportRow = {
      characterIds: Array.isArray(shot.characterIds) ? shot.characterIds : [],
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      description: shot.description ?? "",
      id: shot.id,
      index: shotNumber(shot.index),
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      negativePrompt: shot.negativePrompt ?? "",
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      sceneHeading: shot.sceneHeading ?? "",
      shotType: shot.shotType,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      prompt: shot.prompt ?? "",
    };
    if (shot.actionBeat !== undefined) {
      row.actionBeat = shot.actionBeat;
    }
    if (shot.cameraAngle !== undefined) {
      row.cameraAngle = shot.cameraAngle;
    }
    if (shot.cameraFocalLength !== undefined) {
      row.cameraFocalLength = shot.cameraFocalLength;
    }
    if (shot.dialogueTiming !== undefined) {
      row.dialogueTiming = shot.dialogueTiming;
    }
    if (shot.notes !== undefined) {
      row.notes = shot.notes;
    }
    if (shot.soundMood !== undefined) {
      row.soundMood = shot.soundMood;
    }
    return row;
  });
}

/** 人读分镜表 → CSV（header + 每镜一行；字段内逗号 / 换行按最小 quoting 转义）。 */
export function storyboardToCsv(shots: ReadonlyArray<Shot>): string {
  const header = [
    "index",
    "sceneHeading",
    "shotType",
    "cameraAngle",
    "description",
    "characterIds",
    "prompt",
    "negativePrompt",
    "cameraFocalLength",
    "actionBeat",
    "dialogueTiming",
    "soundMood",
    "notes",
  ];
  const lines: Array<string> = [header.join(",")];
  for (const row of storyboardExportRows(shots)) {
    lines.push(
      [
        row.index,
        csvField(String(row.sceneHeading)),
        String(row.shotType),
        csvField(row.cameraAngle ?? ""),
        csvField(row.description),
        csvField(row.characterIds.join(",")),
        csvField(row.prompt),
        csvField(row.negativePrompt),
        row.cameraFocalLength === undefined ? "" : String(row.cameraFocalLength),
        csvField(row.actionBeat ?? ""),
        csvField(row.dialogueTiming ?? ""),
        csvField(row.soundMood ?? ""),
        csvField(row.notes ?? ""),
      ].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

function csvField(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\r") || value.includes("\n")) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 剧本交换 → Fountain：先场景（来自 scriptMarkdown 标题与镜头场景信息），再镜头动作/对白。 */
export function scriptToFountain(input: {
  scriptMarkdown?: string;
  shots: ReadonlyArray<Shot>;
}): string {
  const scenes = new Map<string, Array<Shot>>();
  for (const shot of input.shots) {
    const key = shot.sceneHeading || shot.sceneId;
    const bucket = scenes.get(key) ?? [];
    bucket.push(shot);
    scenes.set(key, bucket);
  }
  const lines: Array<string> = ["Title: 分镜导出"];
  let sceneIndex = 0;
  for (const [sceneHeading, sceneShots] of [...scenes.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    sceneIndex += 1;
    lines.push(`Scene ${sceneIndex}: ${sceneHeading}`);
    for (const shot of sceneShots) {
      lines.push(`Action: ${shot.description || shot.prompt}`);
      if ((shot.dialogue ?? "") !== "") {
        lines.push(`${shot.characterIds[0] ?? "角色"}: ${shot.dialogue}`);
      }
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** 后期交接 → EDL 文本（CUT / DISSOLVE / 镜头级指令；子集，不写仓库固定名文件）。 */
export function editDecisionListExport(input: { shots: ReadonlyArray<Shot> }): string {
  const lines: Array<string> = ["TITLE: storyboard-export"];
  for (const shot of input.shots) {
    lines.push(
      [
        `SHOT ${shotLabel(shot.index).padStart(3, "0")} ${shot.sceneHeading || "-"} "${shot.prompt || shot.description}"`,
      ].join(" "),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

export type StoryboardImportResult = {
  rows: Array<Record<string, unknown>>;
  /** 行里出现但不在 knownKeys 里的字段名（去重、按出现顺序）。 */
  unrecognized: Array<string>;
};

/**
 * 导入：JSON（镜头行数组）或 CSV（header + 行）→ 归一行 + 未知键报出。
 * 未知键不静默吞：带进 `unrecognized`，调用方据此提示或拒绝。
 */
export function storyboardImport(
  input: unknown,
  knownKeys: ReadonlyArray<string>,
): StoryboardImportResult {
  const known = new Set<string>(knownKeys);
  const rows: Array<Record<string, unknown>> = [];
  const unrecognized: Array<string> = [];
  const pushRow = (row: Record<string, unknown>) => {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (known.has(key)) {
        clean[key] = value;
      } else if (!unrecognized.includes(key)) {
        unrecognized.push(key);
      }
    }
    rows.push(clean);
  };
  if (typeof input === "string" && input.includes(",")) {
    const rawLines = input.split(/\r\n|\r|\n/);
    const lines = rawLines.filter((line) => line.trim() !== "");
    const header = (lines[0] ?? "").split(",").map((h) => h.trim());
    for (let i = 1; i < lines.length; i += 1) {
      const values = (lines[i] ?? "").split(",").map((v) => v.trim());
      const row: Record<string, unknown> = {};
      header.forEach((key, idx) => {
        row[key] = values[idx];
      });
      pushRow(row);
    }
  }
  const items: ReadonlyArray<unknown> = Array.isArray(input) ? input : [];
  for (const item of items) {
    if (isRecordValue(item)) {
      pushRow(item);
    }
  }
  return { rows, unrecognized };
}
