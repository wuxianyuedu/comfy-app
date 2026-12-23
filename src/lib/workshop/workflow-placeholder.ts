/**
 * 工作流模板的占位替换与参数 ↔ 占位符对账（纯函数层，无 IO / 无 server-only）。
 *
 * 与 `api-channel-core.ts` 同层的原因：工坊 MCP 的 comfyui 通道（`~/server/workshop/comfyui`）
 * 与成片管线的口型任务（`~/server/film/lip-sync-task`）都要同一份替换语义，而它不碰网络
 * 也不碰磁盘，纯 Node / 浏览器两侧都可加载。
 */

/** 工作流模板的可注入值：文本四件套 + 数值档（时长 / 帧率 / 帧数 / 宽高 / 种子）。 */
export type WorkflowVars = {
  audio?: string;
  duration?: number;
  fps?: number;
  frames?: number;
  height?: number;
  image?: string;
  negative?: string;
  prompt: string;
  seed?: number;
  width?: number;
};

/** 数值占位符名单：模板里写 `{{duration}}` 等即被注入（按值替成字符串，
 *  ComfyUI 的 INT/FLOAT 控件按既有口径自行解析）。 */
const NUMERIC_PLACEHOLDERS = ["duration", "fps", "frames", "height", "seed", "width"] as const;
export type NumericPlaceholder = (typeof NUMERIC_PLACEHOLDERS)[number];

/** 把模板里的 {{prompt}}/{{negative}}/{{image}}（及 {{duration}}/{{frames}}/{{fps}}/{{width}}/{{height}}/{{seed}}）替换为实际值。
 *
 *  先解析成结构、再对**字符串值**做替换：此前在 JSON.stringify 的文本上
 *  做裸字符串手术——prompt / negative 里带 `"`、`\` 或换行（图像提示词里极常见）
 *  时，替换结果是非法 JSON，JSON.parse 抛 SyntaxError，整次生成失败。占位符
 *  位于 ComfyUI API 图节点的字符串字段内，按值遍历替换与原口径同范围（整树），
 *  但值本身不再需要是合法 JSON 片段。 */
export function substitutePlaceholders(template: unknown, vars: WorkflowVars): unknown {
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

/** 深度遍历：字符串值做占位替换，数组 / 对象递归，其余原样返回。 */
function substituteInValue(value: unknown, vars: WorkflowVars): unknown {
  if (typeof value === "string") {
    let out = value.split("{{prompt}}").join(vars.prompt);
    out = out.split("{{negative}}").join(vars.negative ?? "");
    out = out.split("{{image}}").join(vars.image ?? "");
    out = out.split("{{audio}}").join(vars.audio ?? "");
    /* 数值档只替**给了值**的：缺省时把 {{seed}} 替成空串会当场打断 ComfyUI 的
     * INT/FLOAT 控件解析，保留原样反而让模板自身的默认值继续生效（缺没缺由
     * numericParamNotes 如实回包，不静默）。 */
    for (const key of NUMERIC_PLACEHOLDERS) {
      const n = vars[key];
      if (n !== undefined) {
        out = out.split(`{{${key}}}`).join(String(n));
      }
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

/** 扫模板字符串值里出现过的 {{token}} 名（参数 ↔ 占位符对账用；JSON 串模板先解析）。 */
export function collectPlaceholderTokens(template: unknown): Set<string> {
  const tokens = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      for (const hit of value.matchAll(/\{\{(?<token>\w+)\}\}/g)) {
        const token = hit.groups?.token;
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
      /* 不是 JSON 串就按原文扫 —— 替换阶段另有「非法 JSON」的明确报错。 */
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
