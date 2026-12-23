"use client";

/* 运行反馈弹窗的底部操作区：元信息步骤的「下一步」与细节步骤的提交 / 复制 / 生成。 */
import { Clipboard, CloudUpload, ExternalLink } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Spinner } from "~/components/ui/spinner";
import type { FeedbackController } from "./hooks/use-feedback-dialog";

type FeedbackDialogFooterProps = {
  controller: FeedbackController;
  metaReady: boolean;
  onBack: () => void;
  onClose: () => void;
  onNext: () => void;
  step: "meta" | "detail";
};

type DetailActionState = {
  canCopy: boolean;
  canGenerate: boolean;
  canPublish: boolean;
  cliAvailable: boolean;
  copyVariant: "outline" | "primary-solid";
  genLabel: string;
  genVariant: "outline" | "primary-solid";
  publishVariant: "outline" | "primary-solid";
};

/** 详情步骤的按钮开关 / 实心归属 / 文案（三段互斥且穷尽，见规范 §3.16.2）。 */
function detailActionState(c: FeedbackController): DetailActionState {
  const submitted = c.result?.ok === true;
  const cliAvailable = c.cli?.available === true;
  const busy = c.submitting;
  const publishing = c.publishing;
  const genLabel = busy ? "正在打包…" : submitted ? "重新生成" : "生成反馈包";
  const canPublish = submitted && !busy && !publishing && cliAvailable;
  const canCopy = submitted && !busy;
  const canGenerate = !busy && c.description.trim() !== "";
  return {
    canCopy,
    canGenerate,
    canPublish,
    cliAvailable,
    copyVariant: submitted && !cliAvailable ? "primary-solid" : "outline",
    genLabel,
    genVariant: submitted ? "outline" : "primary-solid",
    publishVariant: canPublish ? "primary-solid" : "outline",
  };
}

export const FeedbackDialogFooter = ({
  controller: c,
  metaReady,
  onBack,
  onClose,
  onNext,
  step,
}: FeedbackDialogFooterProps) => {
  if (step === "meta") {
    return (
      <>
        <Button onClick={onClose} variant="outline">
          取消
        </Button>
        <Button disabled={!metaReady} onClick={onNext}>
          下一步：填写描述
        </Button>
      </>
    );
  }

  const action = detailActionState(c);
  return (
    <>
      <Button onClick={onBack} variant="outline">
        上一步
      </Button>
      <Hint
        label={
          action.cliAvailable
            ? "调用运行环境中已登录的 cnb cli 建单并上传附件"
            : "运行环境没有可用的 cnb cli，请用下面两个按钮手动提交"
        }
        wrap
      >
        <Button disabled={!action.canPublish} onClick={c.publish} variant={action.publishVariant}>
          {c.publishing && <Spinner data-icon="inline-start" />}
          <CloudUpload data-icon="inline-end" size={14} />
          {c.publishing ? "正在提交…" : "提交到仓库"}
        </Button>
      </Hint>
      <Button disabled={!action.canCopy} onClick={c.copyIssueBody} variant={action.copyVariant}>
        <Clipboard data-icon="inline-start" size={14} />
        复制 Issue 正文
      </Button>
      <Button disabled={!action.canCopy} onClick={c.openIssuePage} variant="outline">
        <ExternalLink data-icon="inline-start" size={14} />
        打开新建 Issue 页
      </Button>
      <Button disabled={!action.canGenerate} onClick={c.submit} variant={action.genVariant}>
        {c.submitting && <Spinner data-icon="inline-start" />}
        {action.genLabel}
      </Button>
    </>
  );
};
