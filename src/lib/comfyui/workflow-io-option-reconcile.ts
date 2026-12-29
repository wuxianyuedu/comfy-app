/** ComfyUI 候选值对齐的纯函数（从 workflow-detail-io 拆出，缓冲文件行数棘轮）。 */

/** 从 "16:9 (Widescreen)" / "16:9" 抽宽高比；抽不出返回 null。 */
function optionRatio(label: string): number | null {
  const m = /(?<width>\d+(?:\.\d+)?)\s*[:x×]\s*(?<height>\d+(?:\.\d+)?)/.exec(label);
  if (!m) {
    return null;
  }
  const w = Number(m.groups?.["width"]);
  const h = Number(m.groups?.["height"]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || h === 0) {
    return null;
  }
  return w / h;
}

/**
 * 把存量模式默认值对齐到服务器候选表：值合法原样返回；非法则按宽高比数值
 * （"16:9" → "16:9 (Widescreen)"）→ 前缀包含就近纠正；仍匹配不上返回
 * undefined（调用方摘掉该覆盖，回退合法 defaultValue）。候选表缺失
 * （ComfyUI 离线）时不动——此时无从判定合法性，交由表单原样编辑。
 */
export function reconcileOptionValue(value: unknown, options: Array<string> | undefined): unknown {
  if (!options || options.length === 0) {
    return value;
  }
  if (typeof value !== "string" || value === "" || options.includes(value)) {
    return value;
  }
  const ratio = optionRatio(value);
  if (ratio !== null) {
    const byRatio = options.find((option) => {
      const candidate = optionRatio(option);
      return candidate !== null && Math.abs(candidate - ratio) < 1e-6;
    });
    if (byRatio !== undefined) {
      return byRatio;
    }
  }
  const norm = (s: string) => s.replaceAll(/\s+/g, " ").trim().toLowerCase();
  const target = norm(value);
  return options.find(
    (option) => norm(option).startsWith(target) || target.startsWith(norm(option)),
  );
}
