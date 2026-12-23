import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import type { ModelTestInputMode } from "./model-test-config";
import type { useModelTest } from "./hooks/use-model-test";
import type { JsonApplyIssue } from "./hooks/use-model-test-json";

type ModelTestController = ReturnType<typeof useModelTest>;

type JsonActionContext = {
  action: "apply" | "generate";
  c: ModelTestController;
  dismissJsonIssues: () => void;
  jsonText: string;
  setInputMode: (mode: ModelTestInputMode) => void;
  setJsonIssues: (issues: Array<JsonApplyIssue> | null) => void;
  setJsonPendingAction: (action: "apply" | "generate" | null) => void;
};

export function runJsonActionImpl({
  action,
  c,
  dismissJsonIssues,
  jsonText,
  setInputMode,
  setJsonIssues,
  setJsonPendingAction,
}: JsonActionContext): void {
  const parsed = c.applyJsonValues(jsonText);
  if (parsed.ok) {
    dismissJsonIssues();
    setInputMode("unified");
    if (action === "generate") {
      void c.generate(undefined, parsed.values);
    }
    return;
  }
  /* 有候选值 = 只丢了一部分：摆出逐键原因，等确认；没有候选值 = 完全不可用
   * （会话反馈位已由解析层写好），同样把逐键原因摆出来方便修正。 */
  if ("values" in parsed) {
    setJsonIssues(parsed.issues);
    setJsonPendingAction(action);
  } else if (parsed.issues.length > 0) {
    setJsonIssues(parsed.issues);
    setJsonPendingAction(null);
  }
}

export function confirmJsonPartialImpl({
  c,
  dismissJsonIssues,
  jsonPendingAction,
  jsonText,
  setInputMode,
}: {
  c: ModelTestController;
  dismissJsonIssues: () => void;
  jsonPendingAction: "apply" | "generate" | null;
  jsonText: string;
  setInputMode: (mode: ModelTestInputMode) => void;
}): void {
  const parsed = c.applyJsonValues(jsonText, { allowPartial: true });
  if (!parsed.ok) {
    dismissJsonIssues();
    return;
  }
  const action = jsonPendingAction;
  dismissJsonIssues();
  setInputMode("unified");
  if (action === "generate") {
    void c.generate(undefined, parsed.values);
  }
}

export function filterUnmappedRows(
  rows: ModelTestController["inputRows"],
  selectedAdapter: ModelTestController["adapters"][number] | null,
  mappedTypes: Set<WorkshopInputType>,
): ModelTestController["inputRows"] {
  return rows.filter(
    (row) =>
      !row.disabled &&
      row.valueKey !== null &&
      selectedAdapter !== null &&
      !mappedTypes.has(row.valueKey),
  );
}

export function jsonConfirmLabel(
  action: "apply" | "generate" | null,
  kind: ModelTestController["kind"],
) {
  if (action === "generate") {
    return `仍按已识别参数${kind === "chat" ? "发送" : "生成"}`;
  }
  return action === "apply" ? "仍按已识别参数应用" : undefined;
}

export function generateHint(c: ModelTestController): string {
  if (c.kind === "chat") {
    return "真实调用被测模型 —— 本地模型走设置里配置的本地服务，远端模型按名直连。";
  }
  if (c.selectedWorkflow === null) {
    return "真实调用，按上游计费 —— 与工坊生成走同一条通道。";
  }
  return "真实运行本地工作流 —— 与工坊生成走同一条本地通道（ComfyUI）。";
}

export function submitLabel(c: ModelTestController): string {
  const verb = c.kind === "chat" ? "发送" : "生成";
  return c.generating ? `${verb}中…` : verb;
}

export function cancelLabel(c: ModelTestController): string {
  return c.kind === "chat" ? "取消发送" : "取消生成";
}

export function cancelledAriaLive(cancelled: boolean) {
  return cancelled ? "polite" : "assertive";
}

export function cancelledRole(cancelled: boolean) {
  return cancelled ? "status" : "alert";
}

export function errorNoticeClass(cancelled: boolean) {
  return cancelled ? "bg-warning/10 text-warning-strong" : "bg-destructive/10 text-destructive";
}

export function noticeAriaLive(kind: "ok" | "err") {
  return kind === "ok" ? "polite" : "assertive";
}

export function noticeRole(kind: "ok" | "err") {
  return kind === "ok" ? "status" : "alert";
}

export function noticeClass(kind: "ok" | "err") {
  return kind === "ok" ? "bg-subtle text-ink-muted" : "bg-destructive/10 text-destructive";
}
