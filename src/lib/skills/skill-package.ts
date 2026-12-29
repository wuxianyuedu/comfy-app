/**
 * Agent Skills 开放规范的技能包编解码（FR-AG-03）。
 *
 * 一个技能包就是一份 `SKILL.md`：YAML frontmatter 放 `name` / `description`，
 * 以及 `metadata.comfyapp` 下的本仓扩展（slug / category / tags / negativePrompt /
 * defaultParams 阶段策略等），Markdown 正文作为风格提示词模板。外部按开放规范写的
 * 技能包即使只给 name / description / 正文，也能直接导入成用户 skill 记录。
 */
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { errorText } from "~/lib/error-message";
import { asRecord } from "~/lib/is-record";

const SLUG_PATTERN = /^[a-z0-9-]+$/;
const FRONTMATTER_PATTERN = /^---\r?\n(?<body>[\s\S]*?)\r?\n---(?:\r?\n|$)/;
export type SkillPackageFields = {
  category: string;
  coverUrl?: string;
  defaultParams?: Record<string, unknown>;
  description: string;
  icon: string;
  name: string;
  negativePrompt?: string;
  promptTemplate: string;
  recommendedModel?: string;
  slug: string;
  sortOrder?: number;
  tags: Array<string>;
};
function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function fnv1a(input: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
/** 由名字派生稳定 slug：ASCII 名字转连字符形态，纯中文等无 ASCII 情形退到哈希。 */
export function deriveSkillPackageSlug(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  if (ascii !== "" && SLUG_PATTERN.test(ascii)) {
    return ascii.slice(0, 60);
  }
  return `skill-${fnv1a(name.trim())}`;
}

function readTags(raw: unknown): Array<string> {
  if (Array.isArray(raw)) {
    const out: Array<string> = [];
    for (const item of raw) {
      const text = textOf(item);
      if (text !== "") {
        out.push(text);
      }
    }
    return out;
  }
  const text = textOf(raw);
  if (text === "") {
    return [];
  }
  const out: Array<string> = [];
  for (const tag of text.split(/[,，]/)) {
    const trimmed = tag.trim();
    if (trimmed !== "") {
      out.push(trimmed);
    }
  }
  return out;
}

type FrontmatterParts = {
  body: string;
  front: Record<string, unknown>;
};

function parseFrontmatter(markdown: string): FrontmatterParts {
  const source = markdown.replace(/^\uFEFF/, "");
  const match = FRONTMATTER_PATTERN.exec(source);
  if (!match) {
    throw new Error("SKILL.md 缺少 YAML frontmatter（文件需以 --- 开头并闭合）");
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(match.groups?.["body"] ?? "");
  } catch (error) {
    throw new Error(errorText(error, "SKILL.md frontmatter YAML 无法解析"), { cause: error });
  }
  const front = asRecord(parsed);
  if (!front) {
    throw new Error("SKILL.md frontmatter 必须是 YAML 映射（键值对象）");
  }
  return { body: source.slice(match[0].length).trim(), front };
}

function readRequiredText(front: Record<string, unknown>): { description: string; name: string } {
  const name = textOf(front["name"]);
  const description = textOf(front["description"]);
  if (name === "") {
    throw new Error("SKILL.md 缺少 name");
  }
  if (description === "") {
    throw new Error("SKILL.md 缺少 description");
  }
  return { description, name };
}

function resolvePackageSlug(
  name: string,
  slugOverride: string | undefined,
  comfy: Record<string, unknown>,
  metadataRoot: Record<string, unknown>,
  front: Record<string, unknown>,
): string {
  const explicitSlug =
    textOf(slugOverride) ||
    textOf(comfy["slug"]) ||
    textOf(metadataRoot["slug"]) ||
    textOf(front["slug"]);
  const slug = explicitSlug === "" ? deriveSkillPackageSlug(name) : explicitSlug;
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error("技能包 slug 只允许小写字母、数字与连字符");
  }
  return slug;
}

function packagePrompt(body: string, comfy: Record<string, unknown>): string {
  const promptTemplate = body === "" ? textOf(comfy["promptTemplate"]) : body;
  if (promptTemplate === "") {
    throw new Error("SKILL.md 正文为空，无法作为风格提示词模板");
  }
  return promptTemplate;
}

type OptionalPackageFields = Pick<
  SkillPackageFields,
  | "category"
  | "coverUrl"
  | "defaultParams"
  | "icon"
  | "negativePrompt"
  | "recommendedModel"
  | "sortOrder"
  | "tags"
>;

function optionalTextFields(
  comfy: Record<string, unknown>,
  metadataRoot: Record<string, unknown>,
): Pick<
  OptionalPackageFields,
  "category" | "coverUrl" | "icon" | "negativePrompt" | "recommendedModel"
> {
  const negativePrompt = textOf(comfy["negativePrompt"]) || textOf(metadataRoot["negativePrompt"]);
  const recommendedModel =
    textOf(comfy["recommendedModel"]) || textOf(metadataRoot["recommendedModel"]);
  const coverUrl = textOf(comfy["coverUrl"]) || textOf(metadataRoot["coverUrl"]);
  return {
    category: textOf(comfy["category"]) || "style",
    ...(coverUrl === "" ? {} : { coverUrl }),
    icon: textOf(comfy["icon"]) || "sparkles",
    ...(negativePrompt === "" ? {} : { negativePrompt }),
    ...(recommendedModel === "" ? {} : { recommendedModel }),
  };
}

function optionalDataFields(
  front: Record<string, unknown>,
  metadataRoot: Record<string, unknown>,
  comfy: Record<string, unknown>,
): Pick<OptionalPackageFields, "defaultParams" | "tags"> {
  const defaultParamsSource =
    asRecord(comfy["defaultParams"]) ?? asRecord(metadataRoot["defaultParams"]);
  return {
    ...(defaultParamsSource === null ? {} : { defaultParams: defaultParamsSource }),
    tags: readTags(comfy["tags"] ?? metadataRoot["tags"] ?? front["tags"]),
  };
}

function optionalSortOrderField(
  metadataRoot: Record<string, unknown>,
  comfy: Record<string, unknown>,
): Pick<OptionalPackageFields, "sortOrder"> {
  const sortOrderRaw = comfy["sortOrder"] ?? metadataRoot["sortOrder"];
  if (typeof sortOrderRaw === "number" && Number.isFinite(sortOrderRaw)) {
    return { sortOrder: Math.trunc(sortOrderRaw) };
  }
  return {};
}

function optionalPackageFields(
  front: Record<string, unknown>,
  metadataRoot: Record<string, unknown>,
  comfy: Record<string, unknown>,
): OptionalPackageFields {
  return {
    ...optionalTextFields(comfy, metadataRoot),
    ...optionalDataFields(front, metadataRoot, comfy),
    ...optionalSortOrderField(metadataRoot, comfy),
  };
}

/**
 * 解析 `SKILL.md` 文本成 skill 记录字段；不合法时抛出带原因的中文 Error。
 * `slugOverride` 用于界面导入时显式指定标识（覆盖 frontmatter metadata 里的 slug）。
 */
export function parseSkillPackageMarkdown(
  markdown: string,
  slugOverride?: string,
): SkillPackageFields {
  const { body, front } = parseFrontmatter(markdown);
  const { description, name } = readRequiredText(front);
  const metadataRoot = asRecord(front["metadata"]) ?? {};
  const comfy = asRecord(metadataRoot["comfyapp"]) ?? asRecord(front["comfyapp"]) ?? {};
  return {
    ...optionalPackageFields(front, metadataRoot, comfy),
    description,
    name,
    promptTemplate: packagePrompt(body, comfy),
    slug: resolvePackageSlug(name, slugOverride, comfy, metadataRoot, front),
  };
}

export type SkillPackageRenderInput = {
  category: string;
  coverUrl?: string | null;
  defaultParams?: unknown;
  description: string;
  icon: string;
  name: string;
  negativePrompt?: string | null;
  promptTemplate: string;
  recommendedModel?: string | null;
  slug: string;
  sortOrder?: number;
  tags: Array<string>;
};

/** 把一条 skill 记录渲染成符合 Agent Skills 开放规范的 `SKILL.md` 文本。 */
export function renderSkillPackageMarkdown(skill: SkillPackageRenderInput): string {
  const comfy: Record<string, unknown> = {
    slug: skill.slug,
    category: skill.category,
    icon: skill.icon,
  };
  if (skill.negativePrompt !== undefined && skill.negativePrompt !== null) {
    comfy["negativePrompt"] = skill.negativePrompt;
  }
  if (skill.recommendedModel !== undefined && skill.recommendedModel !== null) {
    comfy["recommendedModel"] = skill.recommendedModel;
  }
  if (skill.coverUrl !== undefined && skill.coverUrl !== null) {
    comfy["coverUrl"] = skill.coverUrl;
  }
  if (skill.tags.length > 0) {
    comfy["tags"] = skill.tags;
  }
  if (skill.sortOrder !== undefined) {
    comfy["sortOrder"] = skill.sortOrder;
  }
  const defaultParams = asRecord(skill.defaultParams);
  if (defaultParams && Object.keys(defaultParams).length > 0) {
    comfy["defaultParams"] = defaultParams;
  }
  const frontmatter = stringifyYaml(
    {
      name: skill.name,
      description: skill.description,
      metadata: { comfyapp: comfy },
    },
    { lineWidth: 0 },
  ).trimEnd();
  return `---\n${frontmatter}\n---\n\n${skill.promptTemplate.trim()}\n`;
}
