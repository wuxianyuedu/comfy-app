"use client";

// ── JSON 视图 / 导入导出（ISSUE #5749）───────────────────────────────
// 导出走 `~/lib/browser-io` 的唯一出口；导入先解析并展示逐条诊断与结构 diff，
// 确认后才经 controller 写盘（不绕过现有 parse / 差集链路）。

import { useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { FilePickerButton } from "~/components/ui/file-picker";
import { SectionLabel } from "~/components/ui/section-label";
import { Textarea } from "~/components/ui/textarea";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadJson } from "~/lib/browser-io";
import { readFileAsText } from "~/lib/file-io";
import { diffContracts, parseContractsWithDiagnostics } from "~/lib/workshop/mode-contract-io";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

export function ContractJsonPanel({ controller }: { controller: ModeContractEditorController }) {
  const [copied, setCopied] = useState(false);
  const copy = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
    },
    onSuccess: () => {
      setCopied(true);
    },
  });
  const [raw, setRaw] = useState("");
  const json = useMemo(() => JSON.stringify(controller.stored, null, 2), [controller.stored]);
  const parsed = useMemo(() => {
    if (raw.trim() === "") {
      return null;
    }
    try {
      return parseContractsWithDiagnostics(JSON.parse(raw));
    } catch {
      return { contracts: [], rejected: [{ index: -1, reason: "不是合法 JSON" }] };
    }
  }, [raw]);
  const diff = useMemo(
    () => (parsed ? diffContracts(controller.stored, parsed.contracts) : null),
    [controller.stored, parsed],
  );

  return (
    <div className="border-border bg-surface flex flex-col gap-2 rounded-xl border p-4">
      <SectionLabel>JSON / 导入导出</SectionLabel>
      <div aria-label="契约导出" className="flex flex-wrap gap-2" role="group">
        <Button
          onClick={() => {
            downloadJson(controller.stored, "mode-contracts.json");
          }}
          size="sm"
          variant="outline"
        >
          导出全部
        </Button>
        <Button
          onClick={() => {
            copy(json);
          }}
          size="sm"
          variant="outline"
        >
          {copied ? "已复制" : "复制 JSON"}
        </Button>
        <FilePickerButton
          accept=".json,application/json"
          onPick={(file) => {
            void readFileAsText(file).then((text) => {
              setRaw(text);
            });
          }}
          size="sm"
          variant="outline"
        >
          导入 JSON
        </FilePickerButton>
      </div>

      <Textarea
        aria-label="待导入的 JSON"
        onChange={(event) => {
          setRaw(event.target.value);
        }}
        placeholder="粘贴或选择一份契约 JSON"
        rows={4}
        value={raw}
      />
      {parsed && (
        <div className="flex flex-col gap-1 text-xs">
          {parsed.rejected.length > 0 && (
            <ul className="text-danger-strong flex flex-col gap-0.5">
              {parsed.rejected.map((item) => (
                <li key={`${item.index}-${item.reason}`}>
                  第 {item.index + 1} 条：{item.reason}
                </li>
              ))}
            </ul>
          )}
          {diff && (
            <p className="text-muted-foreground">
              diff：新增模式 {diff.addedModes.length} · 删除模式 {diff.removedModes.length} · 新增口{" "}
              {diff.addedInputs.length} · 删除口 {diff.removedInputs.length}
            </p>
          )}
          <Button
            disabled={parsed.contracts.length === 0}
            onClick={() => {
              void controller.importContracts(parsed.contracts);
            }}
            size="sm"
          >
            确认导入
          </Button>
        </div>
      )}

      <Disclosure
        className="text-muted-foreground hover:text-ink text-xs"
        marker="chevron"
        panelClassName="mt-2"
        trigger={<>只读 JSON 视图</>}
      >
        <pre className="custom-scrollbar text-2xs max-h-48 overflow-auto">{json}</pre>
      </Disclosure>
    </div>
  );
}
