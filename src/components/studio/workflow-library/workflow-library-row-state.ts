import type { WorkflowRow } from "./workflow-library-config";

/** 本地行同步启用状态：id 命中时只改 enabled / usable，其余行原样复用。 */
export function withEnabledState(
  rows: Array<WorkflowRow>,
  id: string,
  enabled: boolean,
): Array<WorkflowRow> {
  return rows.map((row) =>
    row.id === id ? { ...row, enabled, usable: enabled && row.usable } : row,
  );
}
