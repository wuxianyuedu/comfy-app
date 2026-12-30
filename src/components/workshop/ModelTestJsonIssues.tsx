"use client";

// ── JSON 输入：被忽略键的清单与确认出口（#5710）──────────────────────────
// 解析层只给读数（键 + 原因），这里负责摆出来：逐键点一下定位回文本框对应
// 位置；「返回修正」留在 JSON 模式，「仍按已识别参数继续」是显式确认 ——
// 没有这枚确认，带被丢弃键的载荷不会进入生成。

import { TriangleAlert } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

import type { JsonApplyIssue } from "./hooks/use-model-test-json";

const REASON_LABELS: Record<JsonApplyIssue["reason"], string> = {
  empty: "空值未生效",
  "invalid-type": "类型不符（需要字符串）",
  unknown: "未知参数",
  unsupported: "当前模式不支持",
};

/** JSON 输入框的稳定 id：点被忽略的键时据此聚焦并选中那段文本。 */
const JSON_TEXTAREA_ID = "model-test-json";

export const ModelTestJsonIssues = ({
  confirmLabel,
  issues,
  jsonText,
  onConfirm,
  onDismiss,
}: {
  /** 确认按钮文案（按已识别参数生成 / 应用）；缺省 = 没有可继续的值，只给返回修正。 */
  confirmLabel?: string | undefined;
  issues: Array<JsonApplyIssue>;
  /** 当前 JSON 文本：点击键名时在文本框里定位它。 */
  jsonText: string;
  onConfirm: () => void;
  onDismiss: () => void;
}) => {
  if (issues.length === 0) {
    return null;
  }
  const focusKey = (key: string) => {
    const element = document.getElementById(JSON_TEXTAREA_ID);
    if (!(element instanceof HTMLTextAreaElement)) {
      return;
    }
    element.focus();
    const index = jsonText.indexOf(`"${key}"`);
    if (index !== -1) {
      element.setSelectionRange(index, index + key.length + 2);
    }
  };
  return (
    <div
      className="border-warning/30 bg-warning/10 text-warning-strong rounded-lg border px-3 py-2 text-xs leading-relaxed"
      role="alert"
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <TriangleAlert className="size-3.5 shrink-0" />
        {issues.length} 个键不会生效
      </p>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
        {issues.map((issue) => (
          <li key={`${issue.key}-${issue.reason}`}>
            <Hint label="点击定位到 JSON 里的这个键">
              <Button
                className="h-auto p-0 font-mono underline underline-offset-2"
                onClick={() => {
                  focusKey(issue.key);
                }}
                type="button"
                variant="link"
              >
                {issue.key}
              </Button>
            </Hint>
            <span className="ml-1">· {REASON_LABELS[issue.reason]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5">已知参数已保留在预览里；默认不会按这份不完整参数继续。</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={onDismiss} size="xs" type="button" variant="outline">
          返回修正
        </Button>
        {confirmLabel !== undefined && (
          <Button onClick={onConfirm} size="xs" type="button" variant="primary-solid">
            {confirmLabel}
          </Button>
        )}
      </div>
    </div>
  );
};
