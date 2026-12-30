// ── updatedAt 版本读数的统一换算 ─────────────────────────────────
// production / workshopSession 的 updatedAt 在不同宿主可能是 Date、毫秒数
// 或 ISO 文本；对外一律给 ISO 串（与 project.list 同形）。写回时保证严格
// 单调递增，避免同一毫秒内连续写入拿到同一个版本号。
export function updatedAtIso(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

export function nextUpdatedAt(previous: unknown): Date {
  const previousMs = updatedAtIso(previous) === null ? 0 : Date.parse(updatedAtIso(previous) ?? "");
  return new Date(Math.max(Date.now(), previousMs + 1));
}
