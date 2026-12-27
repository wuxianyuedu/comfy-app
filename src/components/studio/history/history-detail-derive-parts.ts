import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

export function findIoEntry(
  io: WorkflowIOMap | null | undefined,
  nodeId: string | undefined,
  name: string,
): { label?: string | undefined } | null {
  if (!io) {
    return null;
  }
  if (nodeId !== undefined && nodeId !== "") {
    const exact = io[`${nodeId}::widget::${name}`] ?? io[`${nodeId}::input::${name}`];
    if (exact) {
      return exact;
    }
  }
  const suffix = `::widget::${name}`;
  for (const [key, entry] of Object.entries(io)) {
    if (key.endsWith(suffix)) {
      return entry;
    }
  }
  return null;
}
