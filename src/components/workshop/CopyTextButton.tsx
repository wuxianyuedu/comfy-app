"use client";

import { Check, Copy, TriangleAlert } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { useFlashLatch } from "~/components/ui/use-flash-state";

/** 复用统一剪贴板出口 + 成功 / 失败反馈，不另写 IO。 */
export const CopyTextButton = ({ label, text }: { label: string; text: string }) => {
  const feedback = useFlashLatch<"idle" | "done" | "failed">(1500, "idle");
  const copy = useCopyFeedback({
    onFailure: () => {
      feedback.flash("failed");
    },
    onSuccess: () => {
      feedback.flash("done");
    },
  });
  return (
    <Hint label={feedback.value === "failed" ? copyFailureText() : label}>
      <Button
        aria-label={label}
        className="h-auto px-2 py-1"
        onClick={() => {
          copy(text);
        }}
        size="sm"
        variant="ghost"
      >
        {feedback.value === "done" ? (
          <Check className="size-3.5" data-icon="inline-start" />
        ) : feedback.value === "failed" ? (
          <TriangleAlert className="size-3.5" data-icon="inline-start" />
        ) : (
          <Copy className="size-3.5" data-icon="inline-start" />
        )}
        {feedback.value === "done" ? "已复制" : feedback.value === "failed" ? "复制失败" : label}
      </Button>
    </Hint>
  );
};
