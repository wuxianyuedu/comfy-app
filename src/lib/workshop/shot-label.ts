/**
 * 镜号展示的唯一出处（纯函数）：`Shot.index` 从 1 起存储（界面拆镜 / 剧本拆分 / 自主 run 同口径），
 * 所有面向人的输出（界面、评审文本、导出、MCP 回包）一律经本函数取镜号。
 * 历史 0 号脏数据按第 1 镜兜底，避免再出现「镜号 0」。
 */
export function shotLabel(index: number | string): string {
  const value = typeof index === "number" ? index : Number(index);
  if (!Number.isFinite(value)) {
    return String(index).trim() || "1";
  }
  const normalized = Math.trunc(value);
  return String(Math.max(1, normalized));
}

/** 与 shotLabel 同一口径的数值形式（给要求 number 的 DTO 用）。 */
export function shotNumber(index: number | string): number {
  return Number(shotLabel(index));
}
