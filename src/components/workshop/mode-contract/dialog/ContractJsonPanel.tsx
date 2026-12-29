"use client";

// ── 当前模式的 JSON 视图 / 导入导出 ────────────────────────────────
// 这一块挂在具体模式下面，只处理当前选中模式自己的内容：复制 / 下载 /
// 只读视图读当前模式，导入只覆盖当前模式（模式码固定为当前模式）。
// 全局「导出全部」已挪到页头全局操作区，不再混在单模式区块里。

import { useDeferredValue, useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { FilePickerButton } from "~/components/ui/file-picker";
import { SectionLabel } from "~/components/ui/section-label";
import { Textarea } from "~/components/ui/textarea";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadJson } from "~/lib/browser-io";
import { readFileAsText } from "~/lib/file-io";
import { diffContracts, parseModeImportWithDiagnostics } from "~/lib/workshop/mode-contract-io";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

/** 解析一份候选 JSON（只取当前模式要覆盖的那一份）；不合法 / 空文本各自给读数。 */
function parseCandidate(text: string, mode: string) {
  if (text.trim() === "") {
    return null;
  }
  try {
    return parseModeImportWithDiagnostics(JSON.parse(text), mode);
  } catch {
    return { contract: null, rejected: [{ index: -1, reason: "不是合法 JSON" }] };
  }
}

function currentContractOf(controller: ModeContractEditorController): ModeContract | null {
  if (controller.draft) {
    return controller.draft;
  }
  const mode = controller.mode;
  if (!mode) {
    return null;
  }
  return controller.stored.find((contract) => contract.mode === mode) ?? null;
}

export const ContractJsonPanel = ({ controller }: { controller: ModeContractEditorController }) => {
  const [copied, setCopied] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);
  const copy = useCopyFeedback({
    onFailure: () => {
      setCopied(false);
    },
    onSuccess: () => {
      setCopied(true);
    },
  });
  const [raw, setRaw] = useState("");
  const mode = controller.mode ?? controller.draft?.mode ?? "";
  const current = currentContractOf(controller);
  const json = useMemo(() => JSON.stringify(current, null, 2), [current]);
  /* 诊断与 diff 走**滞后档**：textarea 的值必须逐键即时，而 `JSON.parse` +
   * diff 只是派生读数；确认导入时不走滞后档（见点击处）。 */
  const deferredRaw = useDeferredValue(raw);
  const diagnosticsStale = deferredRaw !== raw;
  const parsed = useMemo(() => parseCandidate(deferredRaw, mode), [deferredRaw, mode]);
  const diff = useMemo(
    () => (parsed?.contract ? diffContracts(current ? [current] : [], [parsed.contract]) : null),
    [current, parsed],
  );

  return (
    <div className="flex flex-col gap-2">
      <SectionLabel hint={mode ? `当前模式：${mode}` : undefined}>JSON / 导入导出</SectionLabel>
      <div aria-label="契约导出" className="flex flex-wrap gap-2" role="group">
        <Button
          disabled={current === null}
          onClick={() => {
            const ok = downloadJson(current, `mode-contract-${mode}.json`);
            setDownloadStatus(
              ok ? `已下载当前模式 ${mode} 的 JSON。` : "下载未触发：当前环境不支持文件下载。",
            );
          }}
          size="sm"
          variant="outline"
        >
          下载当前模式 JSON
        </Button>
        <Button
          disabled={current === null}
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
      {downloadStatus !== null && (
        <p aria-live="polite" className="text-ink-muted text-2xs" role="status">
          {downloadStatus}
        </p>
      )}

      <Textarea
        aria-label="待导入的 JSON"
        onChange={(event) => {
          setRaw(event.target.value);
        }}
        placeholder="粘贴或选择一份契约 JSON（只覆盖当前模式）"
        rows={4}
        value={raw}
      />
      {parsed && (
        <div className="flex flex-col gap-1 text-xs">
          {parsed.rejected.length > 0 && (
            <div
              aria-live="assertive"
              className="text-danger-strong flex flex-col gap-0.5"
              role="alert"
            >
              <span>JSON 校验失败，未导入：</span>
              <ul className="flex flex-col gap-0.5">
                {parsed.rejected.map((item) => (
                  <li key={`${item.index}-${item.reason}`}>
                    第 {item.index + 1} 条：{item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {diff && (
            <p className="text-ink-soft">
              将覆盖当前模式 {mode}：新增口 {diff.addedInputs.length} · 删除口{" "}
              {diff.removedInputs.length}
              {diagnosticsStale ? "（读数落后于输入框当前内容）" : ""}
            </p>
          )}
          {parsed.contract !== null && (
            <Button
              disabled={current === null}
              onClick={() => {
                /* ⚠️ 这里**不吃滞后档**：点击那一刻按当前文本同步重算。 */
                const fresh = parseCandidate(raw, mode);
                if (fresh === null || fresh.contract === null) {
                  return;
                }
                void controller.importContracts([fresh.contract]);
              }}
              size="sm"
            >
              确认导入
            </Button>
          )}
        </div>
      )}

      <Disclosure
        className="text-ink-muted hover:text-ink text-xs"
        marker="chevron"
        panelClassName="mt-2"
        trigger={<>只读 JSON 视图</>}
      >
        <pre className="custom-scrollbar text-2xs max-h-48 overflow-auto">{json}</pre>
      </Disclosure>
    </div>
  );
};
