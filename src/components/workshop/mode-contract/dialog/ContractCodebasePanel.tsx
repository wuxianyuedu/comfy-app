"use client";

// ── 开发检出专用：把当前契约「交回代码库」──────────────────────────────
// 基线文件跟代码走。此前这里只有「复制全文 / 下载」由人贴回 ——「进程不写 src/**」
// 那条纪律针对的是「顺手就写」；显式的写回按钮护栏与「官方预制写回」同一条
//（写回编排见 hooks/use-contract-defaults-write-back）：仅开发检出生效、内容相同
// 就跳过、原子写 —— 写回后改动只在本机检出生效，随一次 commit 回代码库。
// 正式包没有源码可写，这一块整块不渲染。

import { useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { SectionLabel } from "~/components/ui/section-label";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadJson } from "~/lib/browser-io";
import {
  changedAgainstDefaults,
  projectDefaultsJsonFile,
} from "~/lib/workshop/mode-contract-export";
import { MODE_CONTRACT_DEFAULTS_REL_PATH } from "~/lib/workshop/mode-contract-write-path";

import { useContractDefaultsWriteBack } from "../hooks/use-contract-defaults-write-back";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

export const ContractCodebasePanel = ({
  controller,
}: {
  controller: ModeContractEditorController;
}) => {
  const [copied, setCopied] = useState(false);
  const copy = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
    },
    onSuccess: () => {
      setCopied(true);
    },
  });
  /* 数的是「生效值 vs 代码里的基线」，不是 `controller.dirty`（那是「草稿 vs 生效值」）：
   *  这一块要回答的是「本机攒了几条该带回去的改动」，草稿有没有未落盘是另一件事。 */
  const changed = useMemo(() => changedAgainstDefaults(controller.stored), [controller.stored]);
  const fileName =
    MODE_CONTRACT_DEFAULTS_REL_PATH.split("/").at(-1) ?? "mode-contract-defaults.json";
  const writeBack = useContractDefaultsWriteBack(controller.stored);

  return (
    <div className="flex flex-col gap-2">
      <SectionLabel hint={MODE_CONTRACT_DEFAULTS_REL_PATH}>保存到代码库</SectionLabel>
      <p className={writeBack.written ? "text-success-strong text-xs" : "text-ink-soft text-xs"}>
        {writeBack.written
          ? "已写回本机检出，记得提交。"
          : changed.length === 0
            ? "当前与代码库基线一致。"
            : `有 ${changed.length} 条模式待写回：${changed.map((c) => c.mode).join("、")}。`}
      </p>
      {writeBack.error !== null && <p className="text-danger-strong text-xs">{writeBack.error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label="保存到代码库"
          onClick={() => {
            writeBack.write();
          }}
          size="sm"
        >
          {writeBack.pending ? "保存中…" : "保存到代码库"}
        </Button>
        <Button
          aria-label="复制基线文件全文"
          onClick={() => {
            copy(projectDefaultsJsonFile(controller.stored));
          }}
          size="sm"
          variant="outline"
        >
          {copied ? "已复制" : "复制全文"}
        </Button>
        <Button
          aria-label={`下载 ${fileName}`}
          onClick={() => {
            downloadJson(JSON.parse(projectDefaultsJsonFile(controller.stored)), fileName);
          }}
          size="sm"
          variant="outline"
        >
          下载 {fileName}
        </Button>
      </div>
    </div>
  );
};
