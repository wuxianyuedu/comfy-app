"use client";

// ── 开发检出专用：把当前模式「保存到项目仓库」────────────────────────
// 这一块挂在具体模式下面，只处理当前模式：待写回提示只统计当前模式的变化，
// 写回时也只把当前模式带进项目基线（其它模式保持原样）。复制 / 下载的内容
// 与文件名都体现当前模式。正式包没有源码可写，这一块整块不渲染。

import { useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { SectionLabel } from "~/components/ui/section-label";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadJson } from "~/lib/browser-io";
import { modeContractSignature, type ModeContract } from "~/lib/workshop/model-mode-contract";
import { contractModeLabel } from "../mode-contract-config";
import { projectDefaultsJsonFile } from "~/lib/workshop/mode-contract-export";
import { MODE_CONTRACT_DEFAULTS_REL_PATH } from "~/lib/workshop/mode-contract-write-path";

import { useContractDefaultsWriteBack } from "../hooks/use-contract-defaults-write-back";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

function currentModeOf(controller: ModeContractEditorController): string {
  return controller.mode ?? controller.draft?.mode ?? "";
}

function currentContractOf(
  controller: ModeContractEditorController,
  mode: string,
): ModeContract | null {
  return controller.stored.find((c) => c.mode === mode) ?? controller.draft ?? null;
}

function isPendingAgainstBaseline(
  current: ModeContract | null,
  baseline: ModeContract | null,
): boolean {
  if (current === null) {
    return false;
  }
  return baseline === null || modeContractSignature(baseline) !== modeContractSignature(current);
}

function statusText(written: boolean, pending: boolean, label: string): string {
  if (written) {
    return `已把当前模式「${label}」写回本机检出，记得提交。`;
  }
  return pending ? `当前模式「${label}」有改动待写回项目基线。` : "当前模式与项目仓库基线一致。";
}

/** 复制 / 下载只读取当前模式这一份，文件名也带模式码。 */
const CodebaseFileButtons = ({ current, mode }: { current: ModeContract | null; mode: string }) => {
  const [copied, setCopied] = useState(false);
  const copy = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
    },
    onSuccess: () => {
      setCopied(true);
    },
  });
  const fileName = `mode-contract-${mode}.json`;
  const singleFile = current === null ? "[]\n" : projectDefaultsJsonFile([current]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        aria-label={`复制当前模式 ${mode} 的 JSON`}
        onClick={() => {
          copy(singleFile);
        }}
        size="sm"
        variant="outline"
      >
        {copied ? "已复制" : "复制全文"}
      </Button>
      <Button
        aria-label={`下载 ${fileName}`}
        onClick={() => {
          downloadJson(JSON.parse(singleFile), fileName);
        }}
        size="sm"
        variant="outline"
      >
        下载 {fileName}
      </Button>
    </div>
  );
};

export const ContractCodebasePanel = ({
  controller,
}: {
  controller: ModeContractEditorController;
}) => {
  const mode = currentModeOf(controller);
  const current = currentContractOf(controller, mode);
  const baseline = controller.configured.find((c) => c.mode === mode) ?? null;
  const pending = isPendingAgainstBaseline(current, baseline);
  const label = contractModeLabel(mode, controller.stored);
  const writtenKey = current === null ? null : modeContractSignature(current);
  const writeBack = useContractDefaultsWriteBack();
  const written = writtenKey !== null && writeBack.writtenKey === writtenKey;
  /* 只把当前模式带进项目基线：其它未写回模式不随这一次写回被动改掉。 */
  const nextBaseline = useMemo(
    () =>
      current === null
        ? controller.configured
        : [...controller.configured.filter((c) => c.mode !== mode), current],
    [controller.configured, current, mode],
  );

  if (!controller.devCheckout) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <SectionLabel hint={MODE_CONTRACT_DEFAULTS_REL_PATH}>保存到项目仓库</SectionLabel>
      <p className={written ? "text-success-strong text-xs" : "text-ink-soft text-xs"}>
        {statusText(written, pending, label)}
      </p>
      {writeBack.error !== null && <p className="text-danger-strong text-xs">{writeBack.error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label="保存到项目仓库"
          disabled={!pending || writeBack.pending}
          onClick={() => {
            writeBack.write(nextBaseline, writtenKey ?? "");
          }}
          size="sm"
        >
          {writeBack.pending ? "保存中…" : "保存到项目仓库"}
        </Button>
        <CodebaseFileButtons current={current} mode={mode} />
      </div>
    </div>
  );
};
