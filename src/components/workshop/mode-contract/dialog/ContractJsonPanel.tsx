"use client";

// ── JSON 视图 / 导入导出（ISSUE #5749）───────────────────────────────
// 导出走 `~/lib/browser-io` 的唯一出口；导入先解析并展示逐条诊断与结构 diff，
// 确认后才经 controller 写盘（不绕过现有 parse / 差集链路）。

import { useDeferredValue, useMemo, useState } from "react";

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

/** 解析一份候选 JSON；不合法 / 空文本各自给读数（诊断面板与「确认导入」共用同一条）。 */
function parseCandidate(text: string) {
  if (text.trim() === "") {
    return null;
  }
  try {
    return parseContractsWithDiagnostics(JSON.parse(text));
  } catch {
    return { contracts: [], rejected: [{ index: -1, reason: "不是合法 JSON" }] };
  }
}

export const ContractJsonPanel = ({ controller }: { controller: ModeContractEditorController }) => {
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
  /* 诊断与 diff 走**滞后档**：textarea 的值必须逐键即时（那是作者正在编辑的东西），
   * 而 `JSON.parse` + 全量 diff 只是派生读数。逐键重算时，粘贴或连打一大段 JSON 会把
   * 主线程压出掉帧（与工作流库 IO 预览那处同源的手感问题，只是这里没有网络）。
   * `useDeferredValue` 把重算退到过渡帧，输入手感不受影响。 */
  const deferredRaw = useDeferredValue(raw);
  /* 读数落后于输入框的那一刻：明说，别让「diff 还是上一版的」被读成「我的改动没生效」。 */
  const diagnosticsStale = deferredRaw !== raw;
  const parsed = useMemo(() => parseCandidate(deferredRaw), [deferredRaw]);
  const diff = useMemo(
    () => (parsed ? diffContracts(controller.stored, parsed.contracts) : null),
    [controller.stored, parsed],
  );

  return (
    <div className="flex flex-col gap-2">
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
            <p className="text-ink-soft">
              diff：新增模式 {diff.addedModes.length} · 删除模式 {diff.removedModes.length} · 新增口{" "}
              {diff.addedInputs.length} · 删除口 {diff.removedInputs.length}
              {diagnosticsStale ? "（读数落后于输入框当前内容）" : ""}
            </p>
          )}
          <Button
            disabled={parsed.contracts.length === 0}
            onClick={() => {
              /* ⚠️ 这里**不吃滞后档**：上面那些读数是过渡帧里的旧文本算出来的，
               * 拿它去导入会把「上一帧的内容」当成作者刚打完的那一份。点击那一刻
               * 按当前文本同步重算 —— 慢只慢这一下，而这是唯一必须准的一刻。 */
              const fresh = parseCandidate(raw);
              if (fresh === null || fresh.contracts.length === 0) {
                return;
              }
              void controller.importContracts(fresh.contracts);
            }}
            size="sm"
          >
            确认导入
          </Button>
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
