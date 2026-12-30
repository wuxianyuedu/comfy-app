// ── 视觉圣经的结构化读取 ──────────────────────────────────────────
// 视觉圣经是一段自由文本（可能含画风 / 光线规则 / 色板 / 逐角色识别色 /
// 禁止清单）。提示词构建不能把它整段原样塞进每条正向词：
//   · 全局画风 / 色板 / 质感 → 所有提示词；
//   · 光线规则 → 镜头提示词（定妆照不含场景光线）；
//   · 逐角色识别色 → 只进该角色出场 / 该角色自己的提示词；
//   · 禁止清单 → 只进负向词。
// 解析按「已知段标题 + 冒号」切段，识别不到的文本保留为全局段，兼容旧数据。
import { asRecord } from "~/lib/is-record";

export type ParsedVisualBible = {
  characterColors: Record<string, string>;
  forbidden: Array<string>;
  globalStyle: string;
  lighting: string;
};

const SECTION_LABELS = [
  "人物识别色(?:固定)?",
  "角色识别色(?:固定)?",
  "识别色(?:固定)?",
  "光线(?:规则)?",
  "打光(?:规则)?",
  "灯光(?:规则)?",
  "画风",
  "色板",
  "质感",
  "材质",
  "唯一例外",
  "禁止(?:清单|项|内容)?",
  "避免",
].join("|");

const FORBIDDEN_LABEL = "禁止(?:清单|项|内容)?|避免";
const CHARACTER_COLOR_LABEL = "人物识别色(?:固定)?|角色识别色(?:固定)?|识别色(?:固定)?";
const LIGHTING_LABEL = "光线(?:规则)?|打光(?:规则)?|灯光(?:规则)?";

function sectionPattern(labelSource: string): RegExp {
  return new RegExp(
    `(?:${labelSource})\\s*[：:]\\s*([\\s\\S]*?)(?=\\s*(?:${SECTION_LABELS})\\s*[：:]|。|\\n\\s*\\n|$)`,
    "i",
  );
}

function takeSection(text: string, labelSource: string): { content: string; rest: string } | null {
  const match = sectionPattern(labelSource).exec(text);
  if (match === null) {
    return null;
  }
  const content = (match[1] ?? "").trim();
  const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
  return { content, rest };
}

function cleanGlobalStyle(text: string): string {
  return text
    .replaceAll(/[，,、；;。\s]+$/g, "")
    .replaceAll(/^[，,、；;。\s]+/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
}

function splitForbidden(content: string): Array<string> {
  const seen = new Set<string>();
  const items: Array<string> = [];
  for (const raw of content.split(/[、,，;；\n]+/)) {
    const item = raw.trim().replace(/^[-*·•\s]+/, "");
    if (item === "") {
      continue;
    }
    const key = item.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    items.push(item);
  }
  return items;
}

function parseCharacterColors(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of content.split(/[；;\n]+/)) {
    const entry = raw.trim();
    if (entry === "") {
      continue;
    }
    const match = /^(?<name>[^=＝:：]+?)\s*[=＝:：]\s*(?<value>.+)$/.exec(entry);
    if (match === null) {
      continue;
    }
    const name = (match.groups?.["name"] ?? "").trim();
    const value = (match.groups?.["value"] ?? "").trim();
    if (name !== "" && value !== "") {
      out[name] = value;
    }
  }
  return out;
}

export function parseVisualBible(text: string | undefined | null): ParsedVisualBible {
  const original = (text ?? "").replaceAll("**", "").trim();
  if (original === "") {
    return { characterColors: {}, forbidden: [], globalStyle: "", lighting: "" };
  }
  let rest = original;
  const forbiddenSection = takeSection(rest, FORBIDDEN_LABEL);
  if (forbiddenSection !== null) {
    rest = forbiddenSection.rest;
  }
  const colorSection = takeSection(rest, CHARACTER_COLOR_LABEL);
  if (colorSection !== null) {
    rest = colorSection.rest;
  }
  const lightingSection = takeSection(rest, LIGHTING_LABEL);
  if (lightingSection !== null) {
    rest = lightingSection.rest;
  }
  const hadSections =
    forbiddenSection !== null || colorSection !== null || lightingSection !== null;
  return {
    characterColors: colorSection === null ? {} : parseCharacterColors(colorSection.content),
    forbidden: forbiddenSection === null ? [] : splitForbidden(forbiddenSection.content),
    globalStyle: hadSections ? cleanGlobalStyle(rest) : original,
    lighting: lightingSection === null ? "" : lightingSection.content.trim(),
  };
}

function joinUnique(parts: Array<string>): string {
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const raw of parts) {
    const piece = raw.trim().replaceAll(/^[，,；;。\s]+|[，,；;。\s]+$/g, "");
    if (piece === "" || seen.has(piece)) {
      continue;
    }
    seen.add(piece);
    out.push(piece);
  }
  return out.join("，");
}

function colorOf(parsed: ParsedVisualBible, name: string): string {
  const key = name.trim();
  if (key === "") {
    return "";
  }
  const exact = parsed.characterColors[key];
  if (exact !== undefined && exact !== "") {
    return `${key}=${exact}`;
  }
  const lower = key.toLowerCase();
  for (const [candidate, value] of Object.entries(parsed.characterColors)) {
    if (candidate.toLowerCase() === lower && value !== "") {
      return `${candidate}=${value}`;
    }
  }
  return "";
}

export function visualBibleForCharacter(
  meta: { visualBible?: string | null | undefined } | undefined,
  characterName: string | undefined,
): string {
  const parsed = parseVisualBible(meta?.visualBible);
  return joinUnique([
    parsed.globalStyle,
    characterName === undefined ? "" : colorOf(parsed, characterName),
  ]);
}

export function visualBibleForShot(
  meta: { visualBible?: string | null | undefined } | undefined,
  characterNames: ReadonlyArray<string>,
): string {
  const parsed = parseVisualBible(meta?.visualBible);
  return joinUnique([
    parsed.globalStyle,
    parsed.lighting,
    ...characterNames.map((name) => colorOf(parsed, name)),
  ]);
}

export function visualBibleForbidden(
  meta: { visualBible?: string | null | undefined } | undefined,
): Array<string> {
  return parseVisualBible(meta?.visualBible).forbidden;
}

/** 镜头出场角色名：给了 characterIds 就只取命中的角色；未给（旧数据）保留全部。 */
export function linkedCharacterNames(
  characters: ReadonlyArray<unknown>,
  characterIds?: ReadonlyArray<string>,
): Array<string> {
  const ids = Array.isArray(characterIds) ? characterIds : [];
  const idSet = new Set(ids);
  const filterByIds = idSet.size > 0;
  const out: Array<string> = [];
  for (const raw of characters) {
    const record = asRecord(raw);
    if (record === null) {
      continue;
    }
    const id = typeof record["id"] === "string" ? record["id"] : "";
    const name = typeof record["name"] === "string" ? record["name"].trim() : "";
    if (name === "") {
      continue;
    }
    if (filterByIds && !idSet.has(id)) {
      continue;
    }
    out.push(name);
  }
  return out;
}
