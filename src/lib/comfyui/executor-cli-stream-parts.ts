import { isRecord } from "~/lib/is-record";

/** comfy-cli 1.20.0 在 UI→API 转换后对照 server `object_info` 校验产生的
 *  `workflow_unknown_nodes` 错误（本仓库不产生，见 `extractEnvelopeValidationErrors`
 *  只认 `node_errors`）。错误形状是 `error.details.errors[]`，每条带
 *  `node_id` / `field` / `code` / `message` / `hint`。这里特判它，把英文原始
 *  envelope 翻成中文可操作提示，而不是把裸错误丢给用户（用户实测：节点
 *  `459:452` 的 autogrow 输入 `images` 零连线 → `autogrow_no_slots`）。
 *
 *  返回 `null` 表示不是这种错误（交给下方兜底逻辑按原样落盘）。 */
export function translateWorkflowUnknownNodesError(env: unknown): string | null {
  if (!isRecord(env)) {
    return null;
  }
  const err = env["error"];
  if (!isRecord(err)) {
    return null;
  }
  if (err["code"] !== "workflow_unknown_nodes") {
    return null;
  }
  const details = err["details"];
  const rawList: unknown = isRecord(details) ? details["errors"] : undefined;
  if (Array.isArray(rawList) && rawList.length > 0) {
    const list: Array<unknown> = rawList;
    const lines = list.slice(0, 12).map((raw) => {
      const e: Record<string, unknown> = isRecord(raw) ? raw : {};
      const node = typeof e["node_id"] === "string" ? `节点 ${e["node_id"]}` : "某节点";
      const field = typeof e["field"] === "string" ? ` 的「${e["field"]}」输入` : "";
      const hint = [e["hint"], e["message"]].find((x) => typeof x === "string") ?? "";
      const codeStr = typeof e["code"] === "string" ? e["code"] : "";
      const tail =
        /autogrow/i.test(codeStr) || /autogrow/i.test(hint)
          ? "（autogrow 类型需逐根连线：images.image_1、images.image_2……）"
          : "";
      return `  · ${node}${field}：${hint}${tail}`;
    });
    const more = list.length > 12 ? `\n  …还有 ${list.length - 12} 处` : "";
    return `工作流校验未通过（comfy-cli 对照服务端校验），请修正后重新执行：\n${lines.join("\n")}${more}`;
  }
  const message = typeof err["message"] === "string" ? err["message"] : "未知校验错误";
  return `工作流校验未通过（comfy-cli 对照服务端校验）：${message}`;
}
