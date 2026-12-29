/**
 * 剧本质量确定性分析的共享文本工具（纯函数）：归一化、可见字数与台词行识别。
 */
export const VISIBLE_TEXT_RE = /[\p{L}\p{N}]/u;

const DIALOGUE_LINE_RE =
  /^\*{0,2}(?:[Vv]\s*\d{1,3}\s*[:：.]?|[\p{L}\p{N}（）()·-]{1,12}\s*[:：])\s*\S/u;
const DIALOGUE_CONTENT_RE =
  /^(?:\*{0,2}[Vv]\s*\d{1,3}\s*[:：.]?\s*|\*{0,2}[\p{L}\p{N}（）()·-]{1,12}\s*[:：]\s*)(?<content>.+?)\*{0,2}$/u;

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/\s+/g, "")
    .replaceAll(/[\p{P}\p{S}]/gu, "");
}

export function visibleLength(value: string): number {
  return value.replaceAll(/\s+/g, "").length;
}

export function isDialogueLine(line: string): boolean {
  return DIALOGUE_LINE_RE.test(line.trim());
}

export function dialogueContentOf(line: string): string {
  const content = DIALOGUE_CONTENT_RE.exec(line.trim())?.groups?.["content"];
  return (content ?? line).trim();
}
