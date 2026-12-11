"use client";

import { formatClock } from "~/lib/time-format";
import React from "react";
import { ModelCascadeSelect, type ModelSelection } from "~/components/workshop/ModelCascadeSelect";
import { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Disclosure } from "~/components/ui/disclosure";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import type { ExtractLogEntry } from "~/lib/workshop/extraction-log";
import { fetchGenerationLogs } from "~/lib/workshop/generation-log-client";
import type { GenerationLogStage } from "~/lib/workshop/generation-log";
import type { PersistableGenerationLog } from "~/lib/workshop/generation-log-client";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { channelOptionValue, parseChannelOption } from "~/lib/workshop/channel-options";

/** 提取执行日志的展示样式（按日志类型区分色块，不随组件卸载清空）。
 *  状态色全走语义 token（§4.11.1 / P71）：init→primary（品牌）、
 *  request→info（信息/进行中）、output/result→success（有产物）、
 *  skipped→warning（跳过 = 待办）、error→destructive（失败）。 */
function logBadge(kind: ExtractLogEntry["kind"]): string {
  switch (kind) {
    case "init": {
      return "bg-primary-soft text-primary-strong";
    }
    case "request": {
      return "bg-info/15 text-info-strong";
    }
    case "output": {
      return "bg-success/15 text-success-strong";
    }
    case "result": {
      return "bg-success/15 text-success-strong";
    }
    case "skipped": {
      return "bg-warning/15 text-warning-strong";
    }
    case "error": {
      return "bg-destructive/15 text-destructive";
    }
    default: {
      /* `ExtractLogEntry["kind"]` 是闭集合：新增种类漏接时当场抛，别让它在界面上
       * 静默显示成「没有样式」。 */
      throw new Error(`未知的提取日志类型：${String(kind)}`);
    }
  }
}

function logBadgeLabel(kind: ExtractLogEntry["kind"]): string {
  switch (kind) {
    case "init": {
      return "开始";
    }
    case "request": {
      return "模型输入";
    }
    case "output": {
      return "模型输出";
    }
    case "result": {
      return "完成";
    }
    case "skipped": {
      return "跳过";
    }
    case "error": {
      return "错误";
    }
    default: {
      throw new Error(`未知的提取日志类型：${String(kind)}`);
    }
  }
}

type ExtractToolbarProps = {
  busy: boolean;
  /** 完整下拉选项值（local::<model> | remote::<model>） */
  channelValue: string;
  /** 标题下的一句适用场景（#5950）：说明什么时候该走提取、什么时候该用一句话生成。 */
  description?: string;
  /** 提取按钮是否作为本屏主操作。默认真（分镜等单入口场景）；角色阶段按是否有剧本切换。 */
  emphasize?: boolean;
  errorText?: string;
  /** 本次提取的结构化执行日志（模型输入/输出/结果/错误），跑完仍展示 */
  executionLog?: Array<ExtractLogEntry>;
  /** 无剧本文本等情况下禁用提取(导入仍可用) */
  extractDisabled?: boolean;
  extractDisabledReason?: string;
  importAccept?: string;
  /** 传了环节名（character / storyboard）就提供「历史」入口：按需拉取
   * log/workshop/ 里落盘的历史日志（跨刷新 / 重启可回看）。 */
  logStage?: GenerationLogStage;
  /** 无文本模型候选时提示的详略（窄栏用 short）。 */
  modelEmptyHint?: "full" | "short";
  onChannelValueChange: (value: string) => void;
  onExtract: () => void;
  /** 外部导入文件回调(.md/.txt/.json) */
  onImportFile: (file: File) => void;
  /** 实时提取过程（本地/远端通道时流式回传的模型输出） */
  progressText?: string;
  /** 成功/结果提示 */
  statusText?: string;
  /** 区块标题，如「从剧本提取角色」 */
  title: string;
};

/** 剧本提取区块：分组模型下拉（工具/本地/远端）+ 提取按钮 + 外部导入。
 * 选完模型点「提取」即开始；模型通道的提取过程实时展示在下方。 */
export function ExtractToolbar({
  title,
  description,
  emphasize = true,
  channelValue,
  onChannelValueChange,
  onExtract,
  onImportFile,
  importAccept = ".md,.txt,.json",
  busy,
  progressText,
  statusText,
  errorText,
  executionLog,
  logStage,
  extractDisabled = false,
  extractDisabledReason,
  modelEmptyHint,
}: ExtractToolbarProps) {
  /* 外部导入选择器：隐藏 input + 选完复位收进`ui/file-picker`。 */
  const importPicker = useFilePicker({
    accept: importAccept,
    onPick: onImportFile,
  });

  /* 文本模型级联（#4834 统一级联）：候选与测试模型页同一份（useModelCatalog）。
   * 存储格式仍是通道值（`local::<m>` | `remote::<m>`，streamChat 的
   * provider/model 口径不变），这里做 candidateValue ⇄ 通道值的换算。 */
  const chatCatalog = useModelCatalog("chat", "");
  const parsedChannel = parseChannelOption(channelValue);
  const modelSelection: ModelSelection = { mode: "", model: parsedChannel.model };

  /* 执行日志历史（跨刷新 / 重启可回看）：点「历史」按需拉取，不做实时轮询。 */
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [history, setHistory] = React.useState<Array<PersistableGenerationLog> | null>(null);
  const [historyFailed, setHistoryFailed] = React.useState(false);
  const loadHistory = () => {
    if (!logStage) {
      return;
    }
    setHistoryOpen(true);
    if (history) {
      return;
    }
    /* 失败与空态分开说（#4242）：失败时把 history 复位成 null，重开「历史」可重试。 */
    void fetchGenerationLogs(logStage, 100).then((res) => {
      setHistory(res.entries);
      setHistoryFailed(!res.ok);
      if (!res.ok) {
        setHistory(null);
      }
    });
  };

  /* 日志/历史逐行时刻在行数据里派生一次（#5317 / #5290 口径）：执行日志随任务跑
   * 持续追加、历史异步加载后重渲，逐行 formatClock 会在每次父渲染重复构造 Date + Intl。 */
  const executionLogRows = React.useMemo(
    () => (executionLog ?? []).map((entry) => ({ entry, clock: formatClock(entry.ts) })),
    [executionLog],
  );
  const historyRows = React.useMemo(
    () => (history ?? []).map((entry) => ({ entry, clock: formatClock(entry.ts) })),
    [history],
  );

  return (
    <div className="border-border bg-surface rounded-xl border p-3">
      <div className="mb-2">
        <span className="text-primary-strong flex items-center text-xs font-medium">{title}</span>
        {description !== undefined && description !== "" && (
          <p className="text-muted-foreground text-2xs mt-1 leading-relaxed">{description}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ModelCascadeSelect
          emptyHint={modelEmptyHint}
          kind="chat"
          onSelectionChange={(next) => {
            const candidate = chatCatalog.resolveCandidate(next.model);
            onChannelValueChange(
              channelOptionValue(candidate?.local === false ? "remote" : "local", next.model),
            );
          }}
          selection={modelSelection}
        />
        <Hint label={extractDisabled ? extractDisabledReason : undefined} wrap>
          <Button
            className="h-auto rounded-lg px-3 py-1.5"
            disabled={busy || extractDisabled}
            onClick={onExtract}
            size="xs"
            variant={emphasize ? "primary-solid" : "outline"}
          >
            {busy ? "提取中…" : "提取"}
          </Button>
        </Hint>
        <Button
          className="border-border text-primary-strong hover:bg-subtle h-auto rounded-lg px-3 py-1.5"
          disabled={busy}
          onClick={importPicker.open}
          size="xs"
          variant="outline"
        >
          外部导入
        </Button>
        <FilePicker {...importPicker.inputProps} />
      </div>
      {busy && (
        <p className="text-primary-strong text-2xs mt-2">
          {progressText !== undefined && progressText !== ""
            ? "正在提取角色…"
            : "正在调用模型提取角色…"}
        </p>
      )}
      {/* 实时流式输出（提取中单独展示，便于跟随 token 累积） */}
      {busy && progressText !== undefined && progressText !== "" && (
        <Disclosure
          className="text-primary-strong bg-bg/60 text-2xs mt-2 rounded-lg px-3 py-2"
          defaultOpen
          marker="caret"
          trigger="提取过程"
        >
          <pre className="text-muted-foreground text-2xs mt-1 max-h-40 overflow-y-auto leading-relaxed break-all whitespace-pre-wrap">
            {progressText}
          </pre>
        </Disclosure>
      )}
      {statusText !== undefined &&
        statusText !== "" &&
        (errorText === undefined || errorText === "") && (
          <p className="text-primary-strong mt-2 text-xs">{statusText}</p>
        )}
      {errorText !== undefined && errorText !== "" && (
        <p className="bg-destructive/10 text-destructive mt-2 rounded-lg px-3 py-2 text-xs">
          {errorText}
        </p>
      )}
      {extractDisabled && !busy && (errorText === undefined || errorText === "") && (
        <p className="text-muted-foreground text-2xs mt-2">
          {extractDisabledReason ?? "从剧本提取暂不可用"}
        </p>
      )}

      {/* 结构化执行日志：完整记录一次提取从发起→输入→输出→结果的每一步，
 无论是否还在 busy 都保留展示，方便追溯模型到底做了什么（黑盒透明化）。 */}
      {executionLog && executionLog.length > 0 && (
        /* 「历史」是并列动作而非折叠开关 —— 见`Disclosure` 文件头：
         * 基元 trigger 已是`<button>`，嵌套按钮非法（旧写法靠
         *`stopPropagation` 掩盖），故「开关 + 并列动作」一行排布。 */
        <div className="border-border bg-bg/40 mt-2 rounded-lg border px-3 py-2">
          <div className="text-primary-strong text-2xs flex items-center gap-2 font-medium">
            <Disclosure
              marker="caret"
              open={busy ? true : undefined}
              panelClassName="text-2xs"
              trigger={`执行日志（${executionLog.length} 条）`}
            >
              <ul className="mt-2 flex flex-col gap-2">
                {executionLogRows.map(({ entry, clock }, i) => (
                  <li className="bg-surface rounded-lg px-2.5 py-2" key={`${entry.ts}-${i}`}>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-3xs rounded px-1.5 py-0.5 font-medium ${logBadge(entry.kind)}`}
                      >
                        {logBadgeLabel(entry.kind)}
                      </span>
                      <TruncatedText className="text-muted-foreground text-2xs min-w-0 flex-1 truncate leading-relaxed">
                        {entry.summary}
                      </TruncatedText>
                      <span className="text-muted-foreground/60 text-3xs shrink-0">{clock}</span>
                    </div>
                    {entry.detail !== undefined && entry.detail !== "" && (
                      <pre className="bg-bg/70 text-ink-subtle text-2xs mt-1.5 max-h-32 overflow-y-auto rounded px-2 py-1.5 leading-relaxed break-all whitespace-pre-wrap">
                        {entry.detail}
                      </pre>
                    )}
                  </li>
                ))}
              </ul>
            </Disclosure>
            {logStage && (
              <Button
                className="text-muted-foreground hover:text-primary-strong text-2xs shrink-0 px-1 font-normal"
                onClick={() => {
                  loadHistory();
                }}
                size="xs"
                variant="link"
              >
                历史
              </Button>
            )}
          </div>
          {logStage && historyOpen && (
            <div className="border-border/60 mt-2 border-t pt-2">
              <p className="text-muted-foreground text-3xs">
                历史日志（含此前会话，保存在 log/workshop/）
              </p>
              {historyFailed ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-destructive text-2xs">历史日志拉取失败：请稍后重试。</p>
                  <Button
                    onClick={() => {
                      loadHistory();
                    }}
                    size="xs"
                    variant="outline"
                  >
                    重试
                  </Button>
                </div>
              ) : history === null ? (
                <p className="text-muted-foreground text-2xs flex items-center gap-1.5">
                  <Spinner className="size-3" />
                  历史日志加载中…
                </p>
              ) : history.length === 0 ? (
                <p className="text-muted-foreground text-2xs">还没有落盘的历史日志。</p>
              ) : (
                <ul className="mt-1.5 flex max-h-48 flex-col gap-1.5 overflow-y-auto">
                  {historyRows.map(({ entry, clock }, i) => (
                    <li className="bg-surface rounded-lg px-2.5 py-2" key={`${entry.ts}-${i}`}>
                      <div className="flex items-center gap-2">
                        <span className="bg-primary-soft text-primary-strong text-3xs rounded px-1.5 py-0.5 font-medium">
                          {entry.kind}
                        </span>
                        <TruncatedText className="text-muted-foreground text-2xs min-w-0 flex-1 truncate leading-relaxed">
                          {entry.summary}
                        </TruncatedText>
                        <span className="text-muted-foreground/60 text-3xs shrink-0">{clock}</span>
                      </div>
                      {entry.detail !== undefined && entry.detail !== "" && (
                        <pre className="bg-bg/70 text-ink-subtle text-2xs mt-1.5 max-h-32 overflow-y-auto rounded px-2 py-1.5 leading-relaxed break-all whitespace-pre-wrap">
                          {entry.detail}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
