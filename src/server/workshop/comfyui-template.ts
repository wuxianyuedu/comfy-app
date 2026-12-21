import "server-only";

/** 把模板里的占位符替换为实际值。
 *
 *  先解析成结构、再对**字符串值**做替换：此前在 JSON.stringify 的文本上做裸字符串手术，
 *  prompt / negative 里带引号、反斜杠或换行时会产出非法 JSON。占位符位于 ComfyUI API
 *  图节点的字符串字段内，按值遍历替换与原口径同范围（整树）。 */
export function substitutePlaceholders(
  template: unknown,
  vars: {
    audio?: string;
    height?: number;
    image?: string;
    images?: Array<string>;
    negative?: string;
    prompt: string;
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
  height?: number;
  image?: string;
  images?: Array<string>;
  negative?: string;
  prompt: string;
  width?: number;
};
/** 深度遍历：字符串值做占位替换，数组 / 对象递归，其余原样返回。 */
function substituteInValue(value: unknown, vars: SubVars): unknown {
  if (typeof value === "string") {
    let out = value
      .split("{{prompt}}")
      .join(vars.prompt)
      .split("{{negative}}")
      .join(vars.negative ?? "");
    out = out
      .split("{{image}}")
      .join(vars.image ?? vars.images?.[0] ?? "")
      .split("{{audio}}")
      .join(vars.audio ?? "");
    out = out.split("{{width}}").join(vars.width === undefined ? "" : String(vars.width));
    out = out.split("{{height}}").join(vars.height === undefined ? "" : String(vars.height));
    for (let i = 0; i < (vars.images?.length ?? 0); i++) {
      out = out.split(`{{image${i + 1}}}`).join(vars.images?.[i] ?? "");
    }
    return out;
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
