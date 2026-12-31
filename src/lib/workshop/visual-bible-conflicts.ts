// ── 视觉圣经角色识别色的跨阶段冲突读数 ──
// 剧本 / 角色卡 / 镜头描述与提示词里若出现与圣经识别色不同的颜色，给出可读冲突清单；
// 只做确定性词面比对，不调用模型，供编排器回包与自主 run 日志提示。
import { asRecord } from "~/lib/is-record";
import { parseVisualBible } from "./visual-bible";

const CHINESE_COLOR_RE =
  /(?:深|浅|暗|亮|墨|藏|天|草|酒|米|奶|雪|纯|荧|玫瑰|咖啡)?(?<base>白|黑|红|蓝|绿|黄|紫|灰|金|银|棕|褐|粉|橙|青)色?/g;

const EN_COLOR_BASES: Record<string, string> = {
  black: "黑",
  blue: "蓝",
  brown: "棕",
  golden: "金",
  gold: "金",
  gray: "灰",
  green: "绿",
  grey: "灰",
  orange: "橙",
  pink: "粉",
  purple: "紫",
  red: "红",
  silver: "银",
  violet: "紫",
  white: "白",
  yellow: "黄",
};

function colorBasesOf(text: string): Set<string> {
  const bases = new Set<string>();
  for (const match of text.matchAll(CHINESE_COLOR_RE)) {
    const base = match.groups?.["base"];
    if (base !== undefined) {
      bases.add(base);
    }
  }
  for (const [word, base] of Object.entries(EN_COLOR_BASES)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(text)) {
      bases.add(base);
    }
  }
  return bases;
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function snippetsForName(text: string, name: string): Array<string> {
  const snippets = new Set<string>();
  const aliasRe = new RegExp(`${escapeRegExp(name)}\\s*[（(]([^）)]{1,40})[）)]`, "g");
  for (const match of text.matchAll(aliasRe)) {
    const snippet = match[0].trim();
    if (snippet !== "") {
      snippets.add(snippet);
    }
  }
  if (snippets.size > 0) {
    return [...snippets];
  }
  for (const clause of text.split(/[，,。；;！？!?\n]/)) {
    const trimmed = clause.trim();
    if (trimmed.includes(name)) {
      snippets.add(trimmed.slice(0, 80));
    }
  }
  return [...snippets];
}

function conflictingBases(snippet: string, bibleValue: string): Array<string> {
  const allowed = colorBasesOf(bibleValue);
  if (allowed.size === 0) {
    return [];
  }
  return [...colorBasesOf(snippet)].filter((base) => !allowed.has(base));
}

function colorConflictsInText(input: {
  label: string;
  name: string;
  text: string;
  value: string;
}): Array<string> {
  const allowed = colorBasesOf(input.value);
  if (allowed.size === 0) {
    return [];
  }
  const issues: Array<string> = [];
  for (const snippet of snippetsForName(input.text, input.name)) {
    const conflicting = conflictingBases(snippet, input.value);
    if (conflicting.length === 0) {
      continue;
    }
    issues.push(
      `${input.label}「${snippet}」出现颜色「${conflicting.join("、")}」，与视觉圣经识别色「${input.name}=${input.value}」不一致（以圣经为准）`,
    );
  }
  return issues;
}

function readStringArray(value: unknown): Array<string> {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

/** 剧本正文里与视觉圣经角色识别色冲突的描述。 */
export function scriptVisualBibleConflicts(
  script: string | undefined,
  meta: { visualBible?: string | null | undefined } | undefined,
): Array<string> {
  const text = script?.trim() ?? "";
  if (text === "") {
    return [];
  }
  const issues: Array<string> = [];
  for (const [name, value] of Object.entries(parseVisualBible(meta?.visualBible).characterColors)) {
    issues.push(
      ...colorConflictsInText({
        label: "剧本中角色描述",
        name,
        text,
        value,
      }),
    );
  }
  return [...new Set(issues)];
}

/** 角色卡服装描述与视觉圣经角色识别色不一致的条目。 */
export function characterVisualBibleConflicts(
  characters: ReadonlyArray<unknown> | undefined,
  meta: { visualBible?: string | null | undefined } | undefined,
): Array<string> {
  const parsed = parseVisualBible(meta?.visualBible).characterColors;
  if (characters === undefined || characters.length === 0 || Object.keys(parsed).length === 0) {
    return [];
  }
  const issues: Array<string> = [];
  for (const raw of characters) {
    const record = asRecord(raw);
    if (record === null) {
      continue;
    }
    const name = typeof record["name"] === "string" ? record["name"].trim() : "";
    const value = parsed[name];
    if (name === "" || value === undefined) {
      continue;
    }
    const costume = typeof record["costume"] === "string" ? record["costume"].trim() : "";
    const costumeEn = typeof record["costumeEn"] === "string" ? record["costumeEn"].trim() : "";
    const costumeText = [costume, costumeEn].filter((part) => part !== "").join("，");
    if (costumeText === "") {
      continue;
    }
    const conflicting = conflictingBases(costumeText, value);
    if (conflicting.length === 0) {
      continue;
    }
    issues.push(
      `角色卡「${name}」的服装描述「${costumeText}」出现颜色「${conflicting.join("、")}」，与视觉圣经识别色「${name}=${value}」不一致（以圣经为准）`,
    );
  }
  return [...new Set(issues)];
}

/** 角色卡 id → 角色名映射（镜头 characterIds 回查角色名用）。 */
function characterNameMap(characters: ReadonlyArray<unknown> | undefined): Map<string, string> {
  const idToName = new Map<string, string>();
  for (const raw of characters ?? []) {
    const record = asRecord(raw);
    if (record === null) {
      continue;
    }
    const id = typeof record["id"] === "string" ? record["id"].trim() : "";
    const name = typeof record["name"] === "string" ? record["name"].trim() : "";
    if (id !== "" && name !== "") {
      idToName.set(id, name);
    }
  }
  return idToName;
}

/** 单镜的识别色缺失 / 冲突提示（镜头提示词缺色、描述出现冲突颜色）。 */
function shotConflictIssues(input: {
  bible: Record<string, string>;
  idToName: Map<string, string>;
  shot: Record<string, unknown>;
}): Array<string> {
  const { bible, idToName, shot } = input;
  const shotId = typeof shot["id"] === "string" ? shot["id"].trim() : "";
  const label = shotId === "" ? "镜头" : `镜头 ${shotId} `;
  const prompt = typeof shot["prompt"] === "string" ? shot["prompt"].trim() : "";
  const description = typeof shot["description"] === "string" ? shot["description"].trim() : "";
  const linkedNames = readStringArray(shot["characterIds"])
    .map((id) => idToName.get(id))
    .filter((name): name is string => name !== undefined);
  const issues: Array<string> = [];
  for (const name of linkedNames) {
    const value = bible[name];
    if (value === undefined) {
      continue;
    }
    if (prompt !== "" && !prompt.includes(value)) {
      issues.push(`${label}的提示词缺少视觉圣经识别色「${name}=${value}」`);
    }
    if (description !== "") {
      issues.push(
        ...colorConflictsInText({
          label: `${label}的角色描述`,
          name,
          text: description,
          value,
        }),
      );
    }
  }
  return issues;
}

/** 镜头提示词缺少圣经识别色，或镜头描述出现冲突颜色时的提示。 */
export function shotVisualBibleConflicts(
  shots: ReadonlyArray<unknown> | undefined,
  characters: ReadonlyArray<unknown> | undefined,
  meta: { visualBible?: string | null | undefined } | undefined,
): Array<string> {
  const bible = parseVisualBible(meta?.visualBible).characterColors;
  if (shots === undefined || shots.length === 0 || Object.keys(bible).length === 0) {
    return [];
  }
  const idToName = characterNameMap(characters);
  const issues: Array<string> = [];
  for (const raw of shots) {
    const shot = asRecord(raw);
    if (shot !== null) {
      issues.push(...shotConflictIssues({ bible, idToName, shot }));
    }
  }
  return [...new Set(issues)];
}

export type VisualBibleConflictSource = {
  characters?: ReadonlyArray<unknown> | undefined;
  script?: string | undefined;
  shots?: ReadonlyArray<unknown> | undefined;
  visualBible?: string | null | undefined;
};

/** 汇总一份创作内容在剧本 / 角色卡 / 镜头三处的视觉圣经冲突。 */
export function visualBibleConflictsOf(source: VisualBibleConflictSource): Array<string> {
  const meta = { visualBible: source.visualBible };
  return [
    ...new Set([
      ...scriptVisualBibleConflicts(source.script, meta),
      ...characterVisualBibleConflicts(source.characters, meta),
      ...shotVisualBibleConflicts(source.shots, source.characters, meta),
    ]),
  ];
}
