"use client";

// ── 当前模式的 JSON 视图 / 导入导出 ────────────────────────────────
// 这一块挂在具体模式下面，只处理当前选中模式自己的内容：复制 / 下载 /
// 只读视图读当前模式，导入只覆盖当前模式（模式码固定为当前模式）。
// 全局「导出全部」已挪到页头全局操作区，不再混在单模式区块里。

import { useDeferredValue, useMemo, useState } from "react";

import { errorText } from "~/lib/error-message";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { FilePickerButton } from "~/components/ui/file-picker";
import { SectionLabel } from "~/components/ui/section-label";
import { Textarea } from "~/components/ui/textarea";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadJson } from "~/lib/browser-io";
import { readFileAsText } from "~/lib/file-io";
import {
  diffContracts,
  parseModeImportWithDiagnostics,
  type ContractDiff,
} from "~/lib/workshop/mode-contract-io";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";

type Candidate = {
  contract: ModeContract | null;
  invalidJson: boolean;
  rejected: ReturnType<typeof parseModeImportWithDiagnostics>["rejected"];
};

const INVALID_JSON: Candidate = {
  contract: null,
  invalidJson: true,
  rejected: [],
};

/** 解析一份候选 JSON（只取当前模式要覆盖的那一份）；不合法 / 空文本各自给读数。 */
function parseCandidate(text: string, mode: string): Candidate | null {
  if (text.trim() === "") {
    return null;
  }
  try {
    const parsed = parseModeImportWithDiagnostics(JSON.parse(text), mode);
    return { ...parsed, invalidJson: false };
  } catch {
    return INVALID_JSON;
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

const CandidateFeedback = ({
  current,
  diagnosticsStale,
  diff,
  importing,
  mode,
  onConfirm,
  parsed,
}: {
  current: ModeContract | null;
  diagnosticsStale: boolean;
  diff: ContractDiff | null;
  importing: boolean;
  mode: string;
  onConfirm: () => void;
  parsed: Candidate | null;
}) => {
  if (parsed === null) {
    return null;
  }
  if (parsed.invalidJson) {
    return (
      <p className="text-danger-strong text-xs" role="alert">
        不是合法 JSON，请检查整份文本（无法按条目定位）。
      </p>
    );
  }
  return (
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
                {item.index < 0 ? item.reason : `第 ${item.index + 1} 条：${item.reason}`}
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
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={current === null || importing} onClick={onConfirm} size="sm">
            {importing ? "导入中…" : "确认导入"}
          </Button>
        </div>
      )}
    </div>
  );
};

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
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{
    text: string;
    tone: "error" | "ok";
  } | null>(null);
  const mode = controller.mode ?? controller.draft?.mode ?? "";
  const current = currentContractOf(controller);
  const json = useMemo(() => JSON.stringify(current, null, 2), [current]);
  /* 诊断与 diff 走**滞后档**：textarea 的值必须逐键即时（那是作者正在编辑的东西），
   * 而 `JSON.parse` + diff 只是派生读数。逐键重算时，粘贴或连打一大段 JSON 会把
   * 主线程压出掉帧（与工作流库 IO 预览那处同源的手感问题，只是这里没有网络）。
   * `useDeferredValue` 把重算退到过渡帧，输入手感不受影响。 */
  const deferredRaw = useDeferredValue(raw);
  /* 读数落后于输入框的那一刻：明说，别让「diff 还是上一版的」被读成「我的改动没生效」。 */
  const diagnosticsStale = deferredRaw !== raw;
  const parsed = useMemo(() => parseCandidate(deferredRaw, mode), [deferredRaw, mode]);
  const diff = useMemo(
    () => (parsed?.contract ? diffContracts(current ? [current] : [], [parsed.contract]) : null),
    [current, parsed],
  );
  const updateRaw = (next: string) => {
    setRaw(next);
    setImportStatus(null);
  };
  const confirmImport = async () => {
    /* ⚠️ 这里**不吃滞后档**：上面那些读数是过渡帧里的旧文本算出来的，
     * 拿它去导入会把「上一帧的内容」当成作者刚打完的那一份。点击那一刻
     * 按当前文本同步重算 —— 慢只慢这一下，而这是唯一必须准的一刻。 */
    const fresh = parseCandidate(raw, mode);
    if (fresh === null || fresh.invalidJson || fresh.contract === null || importing) {
      return;
    }
    setImporting(true);
    setImportStatus(null);
    try {
      await controller.importContracts([fresh.contract]);
      setImportStatus({
        tone: "ok",
        text: `已导入当前模式 ${mode} 的 JSON。`,
      });
      setRaw("");
    } catch (error) {
      /* catch-ignore: 导入失败转为面板可见错误状态，不再上抛 */
      setImportStatus({
        tone: "error",
        text: errorText(error, "导入失败", "请稍后重试"),
      });
    } finally {
      setImporting(false);
    }
  };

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
              updateRaw(text);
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
          updateRaw(event.target.value);
        }}
        placeholder="粘贴或选择一份契约 JSON（只覆盖当前模式）"
        rows={4}
        value={raw}
      />
      <CandidateFeedback
        current={current}
        diagnosticsStale={diagnosticsStale}
        diff={diff}
        importing={importing}
        mode={mode}
        onConfirm={() => {
          void confirmImport();
        }}
        parsed={parsed}
      />
      {importStatus !== null && (
        <p
          className={
            importStatus.tone === "ok"
              ? "text-success-strong text-xs"
              : "text-danger-strong text-xs"
          }
          role={importStatus.tone === "ok" ? "status" : "alert"}
        >
          {importStatus.text}
        </p>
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
