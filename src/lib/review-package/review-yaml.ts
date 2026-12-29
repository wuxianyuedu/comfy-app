/**
 * `review.yaml` 生成 / 受控解析与导入决策汇总（FR-TM-02）。纯函数，不碰 IO / 数据库。
 */
import {
  REVIEW_PACKAGE_VERSION,
  type ReviewPackageDecision,
  type ReviewPackageDocument,
} from "./review-doc";

function yamlScalar(value: string | number | boolean | null): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return String(value);
}

function yamlDecisionLines(decision: ReviewPackageDecision, indent: string): Array<string> {
  return [
    `${indent}pass: ${yamlScalar(decision.pass)}`,
    `${indent}note: ${yamlScalar(decision.note)}`,
    `${indent}rating: ${yamlScalar(decision.rating)}`,
  ];
}

/** 评审包文档 → `review.yaml`（块格式；字符串按 JSON 双引号转义，是合法 YAML 标量）。 */
export function serializeReviewYaml(doc: ReviewPackageDocument): string {
  const lines: Array<string> = [
    "# FR-TM-02 评审包 · 逐条填写 pass(true/false) / note / rating(0-5)",
    `version: ${String(doc.version)}`,
    `projectId: ${yamlScalar(doc.projectId)}`,
    `projectTitle: ${yamlScalar(doc.projectTitle)}`,
    `fingerprint: ${yamlScalar(doc.fingerprint)}`,
    `generatedAt: ${yamlScalar(doc.generatedAt)}`,
    "script:",
    ...yamlDecisionLines(doc.script, "  "),
    "shots:",
  ];
  for (const shot of doc.shots) {
    lines.push(
      `  - id: ${yamlScalar(shot.id)}`,
      `    number: ${String(shot.number)}`,
      `    frame: ${yamlScalar(shot.frame)}`,
      `    sketch: ${yamlScalar(shot.sketch)}`,
      ...yamlDecisionLines(shot, "    "),
    );
  }
  lines.push("characters:");
  for (const character of doc.characters) {
    lines.push(
      `  - id: ${yamlScalar(character.id)}`,
      `    name: ${yamlScalar(character.name)}`,
      `    portrait: ${yamlScalar(character.portrait)}`,
      `    threeView: ${yamlScalar(character.threeView)}`,
      ...yamlDecisionLines(character, "    "),
    );
  }
  return `${lines.join("\n")}\n`;
}

function parseScalar(raw: string, path: string): string | number | boolean | null {
  const value = raw.trim();
  if (value === "" || value === "null" || value === "~") {
    return null;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (value.startsWith('"')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new Error(`review.yaml 格式错误：${path} 的双引号字符串无法解析`, { cause: error });
    }
    if (typeof parsed === "string") {
      return parsed;
    }
    throw new Error(`review.yaml 格式错误：${path} 的双引号字符串无法解析`);
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (/^-?\d+(?:\.\d+)?$/.test(value)) {
    return Number(value);
  }
  return value;
}

function scalarText(value: string | number | boolean | null, path: string): string {
  if (typeof value === "string") {
    return value;
  }
  throw new Error(`review.yaml 格式错误：${path} 应为字符串`);
}

function scalarTextOrNull(value: string | number | boolean | null, path: string): string | null {
  return value === null ? null : scalarText(value, path);
}

function scalarBooleanOrNull(
  value: string | number | boolean | null,
  path: string,
): boolean | null {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  throw new Error(`review.yaml 格式错误：${path} 应为 true / false / null`);
}

function scalarRatingOrNull(value: string | number | boolean | null, path: string): number | null {
  if (value === null) {
    return null;
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 5) {
    return value;
  }
  throw new Error(`review.yaml 格式错误：${path} 应为 0~5 的整数或 null`);
}

function scalarNumber(value: string | number | boolean | null, path: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  throw new Error(`review.yaml 格式错误：${path} 应为数字`);
}

type RawScalar = string | number | boolean | null;

function parseDecisionFields(
  values: Record<string, RawScalar>,
  path: string,
): ReviewPackageDecision {
  const note = values["note"] ?? "";
  return {
    pass: scalarBooleanOrNull(values["pass"] ?? null, `${path}.pass`),
    note: scalarText(note, `${path}.note`),
    rating: scalarRatingOrNull(values["rating"] ?? null, `${path}.rating`),
  };
}

function splitKeyValue(line: string, path: string): [string, string] {
  const index = line.indexOf(":");
  if (index <= 0) {
    throw new Error(`review.yaml 格式错误：${path} 缺少「键: 值」`);
  }
  return [line.slice(0, index).trim(), line.slice(index + 1)];
}

type RawItem = { fields: Record<string, RawScalar>; index: number };

type ReviewYamlState = {
  characterItems: Array<RawItem>;
  currentItem: Record<string, RawScalar> | null;
  fingerprint: string;
  generatedAt: string;
  projectId: string;
  projectTitle: string;
  scriptValues: Record<string, RawScalar>;
  section: "none" | "script" | "shots" | "characters";
  shotItems: Array<RawItem>;
  version: number | null;
};

const TOP_LEVEL_SECTIONS = new Map<string, ReviewYamlState["section"]>([
  ["script:", "script"],
  ["shots:", "shots"],
  ["characters:", "characters"],
]);

function assignTopLevelField(state: ReviewYamlState, key: string, value: RawScalar): void {
  if (key === "version") {
    state.version = scalarNumber(value, "version");
    return;
  }
  if (key === "projectId") {
    state.projectId = scalarText(value, "projectId");
    return;
  }
  if (key === "projectTitle") {
    state.projectTitle = scalarText(value, "projectTitle");
    return;
  }
  if (key === "fingerprint") {
    state.fingerprint = scalarText(value, "fingerprint");
    return;
  }
  if (key === "generatedAt") {
    state.generatedAt = scalarText(value, "generatedAt");
    return;
  }
  throw new Error(`review.yaml 格式错误：不认识的顶层字段 ${key}`);
}

function applyTopLevelLine(state: ReviewYamlState, trimmed: string, lineNo: number): void {
  const section = TOP_LEVEL_SECTIONS.get(trimmed);
  if (section !== undefined) {
    state.section = section;
    return;
  }
  state.section = "none";
  const [key, valueRaw] = splitKeyValue(trimmed, `第 ${String(lineNo + 1)} 行`);
  assignTopLevelField(state, key, parseScalar(valueRaw, key));
}

function applyIndentedLine(state: ReviewYamlState, trimmed: string, lineNo: number): void {
  if (state.section === "none") {
    throw new Error(`review.yaml 格式错误：第 ${String(lineNo + 1)} 行不在任何段落里`);
  }
  if (state.section === "script") {
    const [key, valueRaw] = splitKeyValue(trimmed, `script.${trimmed}`);
    state.scriptValues[key] = parseScalar(valueRaw, `script.${key}`);
    return;
  }
  if (trimmed.startsWith("- ")) {
    const fields: Record<string, RawScalar> = {};
    state.currentItem = fields;
    const item = { fields, index: 0 };
    if (state.section === "shots") {
      state.shotItems.push(item);
    } else {
      state.characterItems.push(item);
    }
    const [key, valueRaw] = splitKeyValue(trimmed.slice(2).trim(), state.section);
    fields[key] = parseScalar(valueRaw, `${state.section}.${key}`);
    return;
  }
  if (state.currentItem === null) {
    throw new Error(`review.yaml 格式错误：第 ${String(lineNo + 1)} 行缺少「- 」条目开头`);
  }
  const [key, valueRaw] = splitKeyValue(trimmed, state.section);
  state.currentItem[key] = parseScalar(valueRaw, `${state.section}.${key}`);
}

/** `review.yaml` → 受控文档；未知顶层键 / 缺字段 / 越界评分一律报错，不静默吞。 */
export function parseReviewYaml(text: string): ReviewPackageDocument {
  const state: ReviewYamlState = {
    version: null,
    projectId: "",
    projectTitle: "",
    fingerprint: "",
    generatedAt: "",
    section: "none",
    scriptValues: {},
    shotItems: [],
    characterItems: [],
    currentItem: null,
  };
  const lines = text.split(/\r\n|\r|\n/);
  for (let lineNo = 0; lineNo < lines.length; lineNo += 1) {
    const rawLine = lines[lineNo] ?? "";
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    if (rawLine.length - rawLine.trimStart().length === 0) {
      state.currentItem = null;
      applyTopLevelLine(state, trimmed, lineNo);
      continue;
    }
    applyIndentedLine(state, trimmed, lineNo);
  }
  if (state.version !== REVIEW_PACKAGE_VERSION) {
    throw new Error(`review.yaml 版本不受支持：${String(state.version)}`);
  }
  if (state.projectId === "" || state.fingerprint === "" || state.generatedAt === "") {
    throw new Error("review.yaml 缺少 projectId、fingerprint 或 generatedAt");
  }
  const shots = state.shotItems.map((item, index) => {
    const path = `shots[${String(index)}]`;
    const values = item.fields;
    return {
      id: scalarText(values["id"] ?? null, `${path}.id`),
      number: scalarNumber(values["number"] ?? null, `${path}.number`),
      frame: scalarTextOrNull(values["frame"] ?? null, `${path}.frame`),
      sketch: scalarTextOrNull(values["sketch"] ?? null, `${path}.sketch`),
      ...parseDecisionFields(values, path),
    };
  });
  const characters = state.characterItems.map((item, index) => {
    const path = `characters[${String(index)}]`;
    const values = item.fields;
    return {
      id: scalarText(values["id"] ?? null, `${path}.id`),
      name: scalarText(values["name"] ?? "", `${path}.name`),
      portrait: scalarTextOrNull(values["portrait"] ?? null, `${path}.portrait`),
      threeView: scalarTextOrNull(values["threeView"] ?? null, `${path}.threeView`),
      ...parseDecisionFields(values, path),
    };
  });
  return {
    version: state.version,
    projectId: state.projectId,
    projectTitle: state.projectTitle,
    fingerprint: state.fingerprint,
    generatedAt: state.generatedAt,
    script: parseDecisionFields(state.scriptValues, "script"),
    shots,
    characters,
  };
}

/** 导入决策汇总：空条目（pass/rating 都没填、note 也空）不进清单。 */
export type ReviewImportPlan = {
  characters: Array<{ id: string; note: string; pass: boolean | null; rating: number | null }>;
  notes: Array<string>;
  script: { note: string; pass: boolean | null; rating: number | null };
  shots: Array<{ id: string; note: string; pass: boolean | null; rating: number | null }>;
};

function isBlankDecision(item: ReviewPackageDecision): boolean {
  return item.pass === null && item.rating === null && item.note.trim() === "";
}

function collectShotPlan(
  shots: ReadonlyArray<ReviewPackageDocument["shots"][number]>,
  notes: Array<string>,
): ReviewImportPlan["shots"] {
  const out: ReviewImportPlan["shots"] = [];
  for (const shot of shots) {
    if (isBlankDecision(shot)) {
      continue;
    }
    if (shot.pass === null && shot.note.trim() !== "") {
      notes.push(`镜头 ${shot.id} 只写了备注、没填 pass，未写回裁决`);
    }
    if (shot.pass !== null || shot.rating !== null) {
      out.push({ id: shot.id, pass: shot.pass, note: shot.note.trim(), rating: shot.rating });
    }
  }
  return out;
}

function collectCharacterPlan(
  characters: ReadonlyArray<ReviewPackageDocument["characters"][number]>,
  notes: Array<string>,
): ReviewImportPlan["characters"] {
  const out: ReviewImportPlan["characters"] = [];
  for (const character of characters) {
    if (isBlankDecision(character)) {
      continue;
    }
    if (character.rating !== null) {
      notes.push(`角色 ${character.id} 的评分没有对应的系统写入通道，已忽略`);
    }
    if (character.pass === null && character.note.trim() !== "") {
      notes.push(`角色 ${character.id} 只写了备注、没填 pass，未写回裁决`);
    }
    if (character.pass !== null) {
      out.push({
        id: character.id,
        pass: character.pass,
        note: character.note.trim(),
        rating: character.rating,
      });
    }
  }
  return out;
}

export function collectReviewImportPlan(doc: ReviewPackageDocument): ReviewImportPlan {
  const notes: Array<string> = [];
  if (doc.script.rating !== null) {
    notes.push("剧本评分没有对应的系统写入通道，已忽略（通过 / 驳回与备注照常写回）");
  }
  if (doc.script.pass === null && doc.script.note.trim() !== "") {
    notes.push("script 只写了备注、没填 pass，未写回");
  }
  return {
    script: {
      pass: doc.script.pass,
      note: doc.script.note.trim(),
      rating: doc.script.rating,
    },
    shots: collectShotPlan(doc.shots, notes),
    characters: collectCharacterPlan(doc.characters, notes),
    notes,
  };
}
