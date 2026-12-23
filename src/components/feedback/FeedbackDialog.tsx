"use client";

/* ── 「运行反馈」弹窗（规范 17 第③层视图）──────────────────────────────
 * 纯展示 + 组合 ui 基元：一切状态与动作从 useFeedbackDialog 的 controller 取，
 * 组件自身不发请求、不写业务规则。两步内容区与底部操作区拆在独立文件。
 */

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import type { FeedbackController } from "./hooks/use-feedback-dialog";
import { FeedbackDetailStep, FeedbackMetaStep } from "./FeedbackDialogSteps";
import { FeedbackDialogFooter } from "./FeedbackDialogFooter";

type FeedbackDialogProps = {
  controller: FeedbackController;
  onClose: () => void;
  open: boolean;
};

export const FeedbackDialog = ({ controller: c, onClose, open }: FeedbackDialogProps) => {
  /* 两步：先定位问题（元信息），再写自由文本 + 截图。关闭时回到第一步，
   * 下次打开重新从「先问元信息」开始（不在关闭后残留上次的步骤）。 */
  const [step, setStep] = useState<"meta" | "detail">("meta");
  const metaReady = c.meta.area !== "";

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          setStep("meta");
          c.close();
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="w-xl">
        <DialogHeader>
          <DialogTitle>反馈应用运行问题</DialogTitle>
          <DialogDescription>
            {step === "meta"
              ? "先选清楚问题出在哪儿、哪一类、多严重、能不能复现；下一步再写细节。"
              : "填清遇到的问题，附上截图与运行日志；应用会收成一份本机反馈包并生成 Issue 正文。若运行环境装有已登录的 cnb cli，可一键提交到仓库；否则复制正文到新建页提交。"}
          </DialogDescription>
        </DialogHeader>

        {step === "meta" ? (
          <FeedbackMetaStep controller={c} />
        ) : (
          <FeedbackDetailStep controller={c} />
        )}

        <DialogFooter>
          <FeedbackDialogFooter
            controller={c}
            metaReady={metaReady}
            onBack={() => {
              setStep("meta");
            }}
            onClose={onClose}
            onNext={() => {
              setStep("detail");
            }}
            step={step}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
