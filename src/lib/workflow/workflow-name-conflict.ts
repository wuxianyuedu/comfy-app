/**
 * 转本地同名冲突的纯判据（ISSUE #5659）：同名比较 + 唯一改名。
 * 本机磁盘工作流以 (user, name) 可重复存在（原全量唯一索引已 partial 化，
 * 本地同名不再被库挡），因此「同名」判定必须在应用层收口、不交给数据库。
 * 纯函数，不碰 IO/DB。
 */

/** 同名比较键：trim + 大小写敏感（ComfyUI 文件名在同一根下大小写不敏感，但
 *  工作流名允许同名不同文件；保守按 trim 后逐字比较，不擅自合并）。 */
export function workflowNameKey(name: unknown): string {
  return typeof name === "string" ? name.trim() : "";
}

/** 是否同名。 */
export function sameWorkflowName(a: unknown, b: unknown): boolean {
  const ka = workflowNameKey(a);
  const kb = workflowNameKey(b);
  return ka !== "" && ka === kb;
}

/** 本地磁盘行（sourcePath 非空）与给定名字是否同名。 */
export function isLocalDiskWorkflowName(
  existing: { name: unknown; sourcePath: unknown },
  name: unknown,
): boolean {
  const hasPath =
    typeof existing.sourcePath === "string"
      ? existing.sourcePath.trim() !== ""
      : existing.sourcePath !== null && existing.sourcePath !== undefined;
  return hasPath && sameWorkflowName(existing.name, name);
}

/**
 * 另存为新名时的唯一改名：在 `base` 基础上追加 ` (n)`（n 从 2 起），
 * 直到不与 `taken`（现有同名/已占用集合，已 trim）冲突。不改原名。
 */
export function uniqueWorkflowName(base: unknown, taken: ReadonlyArray<unknown>): string {
  const baseName = workflowNameKey(base) || "workflow";
  const used = new Set(taken.map((name) => workflowNameKey(name)).filter((name) => name !== ""));
  if (!used.has(baseName)) {
    return baseName;
  }
  let n = 2;
  while (used.has(`${baseName} (${n})`)) {
    n += 1;
  }
  return `${baseName} (${n})`;
}
