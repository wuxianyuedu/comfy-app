/**
 * 某个**流水线**块里 `stages:` 的直接子项名字（按出现顺序）：读的是「这一条真的跑哪几格」这个**事实**，与 `registeredGateOrder()` 的声明双向核对。
 * 只读声明时，删了 stage 却留着名字会全绿，而那一格其实没跑（清单完整、执行面为空）。
 * 只在给定流水线名之后找，且不接受注释行 —— 停用条目是 `#` 形态，扫全文会当成在跑。@returns `[]` = 没找到 / 没有 stages
 */
export function pipelineStageNames(text: string, pipelineName: string): Array<string> {
  const lines = text.split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    /* 只认**流水线项**的 `name:`（`- <<: *anchor` 之后那一行），不认 stage 自己的
     * `- name:` —— 两边同名时（定时那条的流水线与它唯一那格就叫同一个名字）挑错了
     * 起点，解析会从「stage 的 name 行」往下走，结论变成「这条流水线一格都没有」。 */
    const m = /^\s+name:[ \t]*(?<name>\S.*?)[ \t]*$/.exec(lines[i] ?? "");
    if (m?.groups?.["name"] === pipelineName && (lines[i - 1] ?? "").includes("<<")) {
      start = i;
      break;
    }
  }
  if (start < 0) {
    return [];
  }
  /* 流水线项的缩进 = 它 `name:` 那一行的缩进；`stages:` 的键在它**下一层**。 */
  const itemIndent = (lines[start] ?? "").length - (lines[start] ?? "").trimStart().length;
  const out: Array<string> = [];
  let stageIndent: number | null = null;
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    if (raw.trim() === "" || raw.trim().startsWith("#")) {
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if (stageIndent === null) {
      /* 还没见到 `stages:`：缩进**比流水线项更浅** ⇒ 这一条结束了。
       * 同级的 `- <<: *anchor` / `name:` 仍在同一条里，不能当成收尾（`push` 那条的
       * `- <<:` 就在这一层）。 */
      if (indent < itemIndent) {
        break;
      }
      /* `stages: *daily_gates` 这种**引用形态**：清单在锚点里，去那儿读。
       * 每日那七格现在是两个触发口共用一份（02:00 定时 + 页面上的手点按钮），写成两份
       * 的那一刻就是它俩开始各漂的那一刻。解析器必须认得引用，否则「手点那条跑的是不是
       * 同一份」这件事根本没有判据能问。 */
      const alias = /^stages:[ \t]*\*(?<anchor>\S+)[ \t]*$/.exec(body);
      const anchorName = alias?.groups?.["anchor"];
      if (anchorName !== undefined) {
        return anchorStageNames(text, anchorName);
      }
      if (body.startsWith("stages:")) {
        stageIndent = indent;
      }
      continue;
    }
    /* 已在 `stages:` 里：更浅或同级的键 ⇒ 这一条流水线结束了。 */
    if (indent <= stageIndent && !body.startsWith("- ")) {
      break;
    }
    const item = /^- name:[ \t]*(?<name>\S.*?)[ \t]*$/.exec(body);
    const itemName = item?.groups?.["name"];
    if (itemName !== undefined) {
      out.push(itemName);
    }
  }
  return out;
}

/**
 * 读一个顶层锚点（`.daily-gates: &daily_gates`）里的 stage 名单。
 * 收尾按**顶格行**判（锚点正文带缩进，遇到下一个 `.keys:` / `master:` 即结束）；注释与空行跳过，块里那些注释正当地解释每一格。
 * @param text 原文 @param anchor `&` 后的名字 @returns `[]` = 锚点不存在（调用方当「没找到」，不是「清单为空」）
 */
export function anchorStageNames(text: string, anchor: string): Array<string> {
  const lines = text.split("\n");
  const escaped = anchor.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const def = new RegExp(`^\\.[^:]*:[ \\t]*&${escaped}[ \\t]*$`);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (def.test(lines[i] ?? "")) {
      start = i;
      break;
    }
  }
  if (start < 0) {
    return [];
  }
  const out: Array<string> = [];
  for (const raw of lines.slice(start + 1)) {
    if (raw.trim() === "" || raw.trim().startsWith("#")) {
      continue;
    }
    if (/^\S/.test(raw)) {
      break;
    }
    const item = /^-\s+name:[ \t]*(?<name>\S.*?)[ \t]*$/.exec(raw.trim());
    const itemName = item?.groups?.["name"];
    if (itemName !== undefined) {
      out.push(itemName);
    }
  }
  return out;
}
