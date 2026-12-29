/** 把模板里的占位符替换为实际值。
 *
 *  先解析成结构、再对**字符串值**做替换：此前在 JSON.stringify 的文本上做裸字符串手术，
 *  prompt / negative 里带引号、反斜杠或换行时会产出非法 JSON。占位符位于 ComfyUI API
 *  图节点的字符串字段内，按值遍历替换与原口径同范围（整树）。 */
export function substitutePlaceholders(
  template: unknown,
  vars: {
    audio?: string | undefined;
    cfg?: number | undefined;
    checkpoint?: string | undefined;
    duration?: number | undefined;
    fps?: number | undefined;
    frames?: number | undefined;
    height?: number | undefined;
    image?: string | undefined;
    images?: Array<string> | undefined;
    negative?: string | undefined;
    prompt: string;
    samplerName?: string | undefined;
    scheduler?: string | undefined;
    seed?: number | undefined;
    steps?: number | undefined;
    width?: number | undefined;
  },
): unknown {
  let parsed: unknown = template;
  if (typeof template === "string") {
    try {
      parsed = JSON.parse(template);
    } catch {
      throw new Error("工作流模板不是合法 JSON：请重新导入该模板");
    }
  }
  return substituteInValue(parsed, vars);
}

type SubVars = {
  audio?: string | undefined;
  cfg?: number | undefined;
  checkpoint?: string | undefined;
  duration?: number | undefined;
  fps?: number | undefined;
  frames?: number | undefined;
  height?: number | undefined;
  image?: string | undefined;
  images?: Array<string> | undefined;
  negative?: string | undefined;
  prompt: string;
  samplerName?: string | undefined;
  scheduler?: string | undefined;
  seed?: number | undefined;
  steps?: number | undefined;
  width?: number | undefined;
};

/** 整格命中时保留 number 的数字档（ComfyUI 的 seed/steps/size 等节点字段吃 number）。 */
const EXACT_NUMERIC_KEYS = [
  "cfg",
  "duration",
  "fps",
  "frames",
  "height",
  "seed",
  "steps",
  "width",
] as const satisfies ReadonlyArray<keyof SubVars>;

/** 数字占位符整格命中时保留数字类型；缺给的一律落空由后续文本档处理。 */
function exactNumericPlaceholder(value: string, vars: SubVars): number | null {
  for (const key of EXACT_NUMERIC_KEYS) {
    const n = vars[key];
    if (value === `{{${key}}}` && typeof n === "number") {
      return n;
    }
  }
  return null;
}

/** 可选数字按文本占位：缺省按空串替换。 */
function optionalNumberText(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

/** 视频数值档缺省时**保留占位符原样**：把 {{seed}} / {{duration}} 替成空串会当场
 *  打断 ComfyUI 的 INT/FLOAT 控件解析，保留原样让模板自身的默认值继续生效
 *  （生图链路 seed/steps/cfg 恒有值，不受此档影响；缺没缺由 numericParamNotes 如实回包）。 */
function givenNumberOrToken(token: string, value: number | undefined): string {
  return value === undefined ? token : String(value);
}

const PLACEHOLDER_RESOLVERS: Array<[string, (vars: SubVars) => string]> = [
  ["{{prompt}}", (vars) => vars.prompt],
  ["{{negative}}", (vars) => vars.negative ?? ""],
  ["{{image}}", (vars) => vars.image ?? vars.images?.[0] ?? ""],
  ["{{audio}}", (vars) => vars.audio ?? ""],
  ["{{width}}", (vars) => givenNumberOrToken("{{width}}", vars.width)],
  ["{{height}}", (vars) => givenNumberOrToken("{{height}}", vars.height)],
  ["{{seed}}", (vars) => givenNumberOrToken("{{seed}}", vars.seed)],
  ["{{duration}}", (vars) => givenNumberOrToken("{{duration}}", vars.duration)],
  ["{{frames}}", (vars) => givenNumberOrToken("{{frames}}", vars.frames)],
  ["{{fps}}", (vars) => givenNumberOrToken("{{fps}}", vars.fps)],
  ["{{steps}}", (vars) => optionalNumberText(vars.steps)],
  ["{{cfg}}", (vars) => optionalNumberText(vars.cfg)],
  ["{{checkpoint}}", (vars) => vars.checkpoint ?? ""],
  ["{{samplerName}}", (vars) => vars.samplerName ?? ""],
  ["{{scheduler}}", (vars) => vars.scheduler ?? ""],
];

/** 字符串值：整格数字占位保留 number，其余按占位符表依次替换（含多图）。 */
function substituteInString(value: string, vars: SubVars): unknown {
  const numeric = exactNumericPlaceholder(value, vars);
  if (numeric !== null) {
    return numeric;
  }
  let out = value;
  for (const [token, resolve] of PLACEHOLDER_RESOLVERS) {
    out = out.split(token).join(resolve(vars));
  }
  const images = vars.images ?? [];
  for (const [index, image] of images.entries()) {
    out = out.split(`{{image${index + 1}}}`).join(image);
  }
  return out;
}

/** 深度遍历：字符串值做占位替换，数组 / 对象递归，其余原样返回。 */
function substituteInValue(value: unknown, vars: SubVars): unknown {
  if (typeof value === "string") {
    return substituteInString(value, vars);
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteInValue(item, vars));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, substituteInValue(item, vars)]),
    );
  }
  return value;
}

/** 数值占位符名单：参数 ↔ 占位符对账（模板 / 入参两边）都按这份口径点名。 */
const NUMERIC_PLACEHOLDERS = ["duration", "fps", "frames", "height", "seed", "width"] as const;
export type NumericPlaceholder = (typeof NUMERIC_PLACEHOLDERS)[number];

/** 扫模板字符串值里出现过的 {{token}} 名（参数 ↔ 占位符对账用；JSON 串模板先解析）。 */
export function collectPlaceholderTokens(template: unknown): Set<string> {
  const tokens = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      for (const hit of value.matchAll(/\{\{(?<token>\w+)\}\}/g)) {
        const token = hit.groups?.["token"];
        if (token !== undefined) {
          tokens.add(token);
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (typeof value === "object" && value !== null) {
      Object.values(value).forEach(walk);
    }
  };
  if (typeof template === "string") {
    try {
      walk(JSON.parse(template));
      return tokens;
    } catch {
      /* catch-ignore: 不是 JSON 串就按原文扫——替换阶段另有「非法 JSON」的明确报错 */
    }
  }
  walk(template);
  return tokens;
}

/** 数值参数与模板占位符的**对账读数**（可见即可诊断）：
 *  给了参数但模板没占位符 ⇒ 该参数不生效；模板有占位符但没给参数 ⇒ 走模板默认。 */
export function numericParamNotes(
  tokens: Set<string>,
  values: Partial<Record<NumericPlaceholder, number | undefined>>,
): Array<string> {
  const notes: Array<string> = [];
  for (const key of NUMERIC_PLACEHOLDERS) {
    const given = values[key] !== undefined;
    const inTemplate = tokens.has(key);
    if (given && !inTemplate) {
      notes.push(`模板没有 {{${key}}} 占位符：${key} 入参不生效（要生效请在模板里补占位）`);
    } else if (!given && inTemplate) {
      notes.push(`模板有 {{${key}}} 但本次未传 ${key}：按模板自身默认值走`);
    }
  }
  return notes;
}
