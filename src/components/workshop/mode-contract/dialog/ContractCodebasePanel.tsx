"use client";

// ── 开发检出专用：把当前契约「交回代码库」（ISSUE #5879）──────────────────
// 入库的 `mode-contract-defaults.json` 运行期只读（ISSUE #5001）—— 那条纪律不改，
// 这里也**不写文件**：只把「基线文件该有的全文」摆出来，由人复制 / 下载，随一次
// 提交回库。正式包里没有源码可写，这一块整块不渲染。
//
// 为什么不是一颗「保存」按钮：让进程去写 `src/**` 是 #5001 亲手撤掉的那条路
// （工作树会挂上与 master 不一致的基线）。生成全文 + 一句怎么提交，是同一件事
// 不做那个副作用的版本。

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

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

export function ContractCodebasePanel({
  controller,
}: {
  controller: ModeContractEditorController;
}) {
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

  return (
    <div className="flex flex-col gap-2">
      <SectionLabel hint={`落点 ${MODE_CONTRACT_DEFAULTS_REL_PATH}（跟代码走，运行期只读）`}>
        交回代码库
      </SectionLabel>
      <p className="text-muted-foreground text-xs">
        {changed.length === 0
          ? "本机生效值与本机代码里的基线一致 —— 没有要带回去的改动。"
          : `本机有 ${changed.length} 条模式与代码里的基线不同：${changed
              .map((c) => c.mode)
              .join("、")}。`}
      </p>
      <p className="text-muted-foreground text-2xs">
        下面这份是基线文件该有的全文（完整基线，不是差集）。贴回{" "}
        <code className="font-mono">{MODE_CONTRACT_DEFAULTS_REL_PATH}</code>{" "}
        覆盖原文件，随一次提交回到代码库 —— 在此之前，改动只在这台机器上生效。
      </p>
      <div className="flex flex-wrap items-center gap-2">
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
}
