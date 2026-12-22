/** 把模板里的占位符替换为实际值。
 *
 *  先解析成结构、再对**字符串值**做替换：此前在 JSON.stringify 的文本上做裸字符串手术，
 *  prompt / negative 里带引号、反斜杠或换行时会产出非法 JSON。占位符位于 ComfyUI API
 *  图节点的字符串字段内，按值遍历替换与原口径同范围（整树）。 */
export function substitutePlaceholders(
  template: unknown,
  vars: {
    audio?: string;
    cfg?: number;
    checkpoint?: string;
    height?: number;
    image?: string;
    images?: Array<string>;
    negative?: string;
    prompt: string;
    samplerName?: string;
    scheduler?: string;
    seed?: number;
    steps?: number;
    width?: number;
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
  audio?: string;
  cfg?: number;
  checkpoint?: string;
  height?: number;
  image?: string;
  images?: Array<string>;
  negative?: string;
  prompt: string;
  samplerName?: string;
  scheduler?: string;
  seed?: number;
  steps?: number;
  width?: number;
};

/** 数字占位符整格命中时保留数字类型（ComfyUI 的 seed/steps/size 等节点字段吃 number）。 */
function exactNumericPlaceholder(value: string, vars: SubVars): number | null {
  if (value === "{{seed}}" && vars.seed !== undefined) {
    return vars.seed;
  }
  if (value === "{{width}}" && vars.width !== undefined) {
    return vars.width;
  }
  if (value === "{{height}}" && vars.height !== undefined) {
    return vars.height;
  }
  if (value === "{{steps}}" && vars.steps !== undefined) {
    return vars.steps;
  }
  if (value === "{{cfg}}" && vars.cfg !== undefined) {
    return vars.cfg;
  }
  return null;
}

/** 可选数字按文本占位：缺省按空串替换。 */
function optionalNumberText(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

const PLACEHOLDER_RESOLVERS: Array<[string, (vars: SubVars) => string]> = [
  ["{{prompt}}", (vars) => vars.prompt],
  ["{{negative}}", (vars) => vars.negative ?? ""],
  ["{{image}}", (vars) => vars.image ?? vars.images?.[0] ?? ""],
  ["{{audio}}", (vars) => vars.audio ?? ""],
  ["{{width}}", (vars) => optionalNumberText(vars.width)],
  ["{{height}}", (vars) => optionalNumberText(vars.height)],
  ["{{seed}}", (vars) => optionalNumberText(vars.seed)],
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
