"use client";

import { X } from "lucide-react";
import { Hint } from "~/components/ui/hint";
import { Spinner } from "~/components/ui/spinner";
import { Button } from "~/components/ui/button";
import { Progress } from "~/components/ui/progress";
import { Alert } from "~/components/ui/alert";
import { Disclosure } from "~/components/ui/disclosure";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import type {
  PortraitSession,
  PortraitSessionActions,
} from "~/components/workshop/hooks/use-character-portrait";
import type { useModelCatalog } from "~/components/workshop/hooks/use-model-catalog";
import { candidateLabel } from "~/components/workshop/model-test-config";
import type { usePortraitHistory } from "~/components/workshop/hooks/use-portrait-history";
import { PORTRAIT_SOURCE_LABELS } from "~/lib/workshop/character-portrait";
import type { portraitCandidates } from "~/lib/workshop/character-portrait";
import type { Character } from "~/lib/workshop/types";
import { resolvePromptDialect } from "~/lib/workshop/prompt-dialect";
import { resolveWorkflowOptionDialect } from "~/lib/workshop/generation-client-workflows";

type ResolvedCandidate = ReturnType<ReturnType<typeof useModelCatalog>["resolveCandidate"]>;

export function resolvePortraitFocus(session: PortraitSession, characterId: string) {
  const focused = session.focusCharacterId === characterId;
  return {
    busy: session.busy && focused,
    focused,
    importing: session.importing && focused,
  };
}

export function portraitPositivePrompt(character: Character): string {
  return typeof character.positivePrompt === "string" ? character.positivePrompt : "";
}

export function canGeneratePortrait(
  hasPrompt: boolean,
  session: PortraitSession,
  selectedCandidate: ResolvedCandidate,
): boolean {
  return hasPrompt && !session.busy && !session.importing && selectedCandidate !== null;
}

export function portraitGenerateLabel(busy: boolean, candidateCount: number): string {
  if (busy) {
    return "生成中…";
  }
  return candidateCount > 0 ? "再生成一张" : "生成定妆照";
}

export function portraitGenerateTarget(selectedCandidate: ResolvedCandidate) {
  if (selectedCandidate === null) {
    return undefined;
  }
  if (selectedCandidate.workflow === undefined) {
    return {
      remoteModel: selectedCandidate.name,
      promptDialect: resolvePromptDialect(undefined, { modelName: selectedCandidate.name }).dialect,
    };
  }
  return {
    localWorkflowId: selectedCandidate.workflow.id,
    localLabel: candidateLabel(selectedCandidate),
    promptDialect: resolveWorkflowOptionDialect(selectedCandidate.workflow).dialect,
  };
}

export function isPortraitBusy(session: PortraitSession): boolean {
  return session.busy || session.importing;
}

export function portraitImportLabel(importing: boolean): string {
  return importing ? "导入中…" : "导入图片";
}

function logEntryClass(level: string): string {
  if (level === "error") {
    return "text-destructive";
  }
  if (level === "success") {
    return "text-success-strong";
  }
  return "text-ink-muted";
}

export const PortraitGateHints = ({
  hasPrompt,
  onOpenModelAdapters,
  selectedCandidate,
}: {
  hasPrompt: boolean;
  onOpenModelAdapters: () => void;
  selectedCandidate: ResolvedCandidate;
}) => (
  <>
    {/* 门禁提示：说清缺什么、去哪里补，不让按钮无声失效 */}
    {selectedCandidate === null && (
      <p className="text-ink-soft text-2xs">
        请先在上方选择图片模型 —— 本地工作流需在工作流库配好对外参数；远端模型在
        <span className="font-medium">设置 → 模型</span> 里添加，或到
        <Button
          className="text-2xs h-auto p-0 underline underline-offset-2"
          onClick={onOpenModelAdapters}
          variant="link"
        >
          模型适配
        </Button>
        配置该模式的字段映射。
      </p>
    )}
    {!hasPrompt && (
      <p className="text-ink-soft text-2xs">
        该角色还没有生成提示词：先在下方补全外貌 / 服装等信息，提示词会自动合成。
      </p>
    )}
  </>
);

const PortraitHistorySection = ({
  busy,
  history,
  historyFailed,
  historyOpen,
  historyRows,
  loadHistory,
  session,
  sessionLogRows,
}: {
  busy: boolean;
  history: ReturnType<typeof usePortraitHistory>["history"];
  historyFailed: boolean;
  historyOpen: boolean;
  historyRows: ReturnType<typeof usePortraitHistory>["historyRows"];
  loadHistory: () => void;
  session: PortraitSession;
  sessionLogRows: ReturnType<typeof usePortraitHistory>["sessionLogRows"];
}) => (
  <div className="bg-bg/60 rounded-md px-2 py-1">
    <div className="text-primary-strong text-3xs flex items-center gap-2">
      <Disclosure
        className="min-w-0 items-center gap-2"
        marker="caret"
        {...(busy ? { open: true } : {})}
        panelClassName="text-3xs"
        trigger={`生成过程${session.log.length > 0 ? `（${session.log.length} 条）` : ""}`}
      >
        <ul className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto">
          {sessionLogRows.map(({ entry, clock }) => (
            <li
              className={`text-2xs leading-relaxed ${logEntryClass(entry.level)}`}
              key={`${entry.ts}-${entry.text}`}
            >
              <span className="text-faint mr-1">{clock}</span>
              {entry.text}
            </li>
          ))}
        </ul>
      </Disclosure>
      <Button
        className="text-ink-muted hover:text-primary-strong text-2xs h-auto shrink-0 p-0 underline underline-offset-2"
        onClick={() => {
          loadHistory();
        }}
        variant="link"
      >
        历史
      </Button>
    </div>
    {historyOpen && (
      <div className="border-border/60 mt-1 border-t pt-1">
        <p className="text-ink-muted text-3xs">历史日志（含此前会话，保存在 log/workshop/）</p>
        {historyFailed ? (
          <p className="text-destructive text-2xs">历史日志拉取失败：请稍后重试。</p>
        ) : history === null ? (
          <p className="text-ink-muted text-2xs flex items-center gap-1.5">
            <Spinner className="size-3" />
            历史日志加载中…
          </p>
        ) : history.length === 0 ? (
          <p className="text-ink-muted text-2xs">还没有落盘的历史日志。</p>
        ) : (
          <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
            {historyRows.map(({ entry, clock }, i) => (
              <li
                className={`text-2xs leading-relaxed ${logEntryClass(entry.kind)}`}
                key={`${entry.ts}-${i}`}
              >
                <span className="text-faint mr-1">{clock}</span>
                {entry.summary}
              </li>
            ))}
          </ul>
        )}
      </div>
    )}
  </div>
);

export const PortraitSessionPanel = ({
  busy,
  focused,
  history,
  historyFailed,
  historyOpen,
  historyRows,
  loadHistory,
  session,
  sessionLogRows,
}: {
  busy: boolean;
  focused: boolean;
  history: ReturnType<typeof usePortraitHistory>["history"];
  historyFailed: boolean;
  historyOpen: boolean;
  historyRows: ReturnType<typeof usePortraitHistory>["historyRows"];
  loadHistory: () => void;
  session: PortraitSession;
  sessionLogRows: ReturnType<typeof usePortraitHistory>["sessionLogRows"];
}) => {
  if (!focused) {
    return null;
  }
  return (
    <div className="mt-2 flex flex-col gap-1">
      {busy && (
        <>
          <p className="text-primary-strong text-2xs">
            正在用 {session.modelLabel || "当前通道"} 生成定妆照…
          </p>
          <Progress
            className="bg-elevated h-1 gap-0"
            /* 通道不提供进度（远端一次性请求）传 null：base-ui 渲染成不确定
 进度条（脉动），不拿 0 装成 4% 的确定性进度。 */
            value={session.progress}
          />
        </>
      )}
      {session.status && !session.error && (
        <p className="text-primary-strong text-2xs" role="status">
          {session.status}
        </p>
      )}
      {session.error && (
        <Alert
          /* 行内错误行：保持原有的紧凑尺寸与「无可见边框」观感 ——
 基元只接管「危险色怎么取」（此前写死 bg-red-100 + 深色档
 文字，浅底在深色主题下会与文字糊在一起）。 */
          className="text-2xs block rounded-md border-transparent px-2 py-1"
          variant="danger"
        >
          {session.error}
        </Alert>
      )}
      {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据 */}
      {(session.log.length > 0 || focused) && (
        /* 触发行右侧的「历史」是**另一个动作**（打开历史日志），不是折叠
         * 开关 —— 它不能放进`Disclosure` 的 trigger 里：
         * 基元的 trigger 是`<button>`，再嵌一个`<button>` 在 HTML 里非法
         * （旧写法靠`stopPropagation` 掩盖了这一点，React 会报水合错误）。
         * 故改为「触发开关 + 并列动作」一行排布。 */
        <PortraitHistorySection
          busy={busy}
          history={history}
          historyFailed={historyFailed}
          historyOpen={historyOpen}
          historyRows={historyRows}
          loadHistory={loadHistory}
          session={session}
          sessionLogRows={sessionLogRows}
        />
      )}
    </div>
  );
};

export const PortraitCandidates = ({
  actions,
  candidates,
  character,
  session,
}: {
  actions: PortraitSessionActions;
  candidates: ReturnType<typeof portraitCandidates>;
  character: Character;
  session: PortraitSession;
}) => {
  if (candidates.length === 0) {
    return (
      <p className="text-ink-soft text-2xs mt-2">
        还没有定妆照 —— 生成或导入后可在这里挑一张定为定妆照，后续分镜图会以它作参考图。
      </p>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {candidates.map((candidate) => {
        const selected = character.portraitUrl === candidate.url;
        return (
          <div className="relative" key={candidate.url}>
            <Hint label={selected ? "已定为定妆照" : "设为定妆照"}>
              <Button
                aria-label={
                  selected
                    ? "当前定妆照"
                    : `把这张（${PORTRAIT_SOURCE_LABELS[candidate.source]}）设为定妆照`
                }
                className={`block overflow-hidden rounded-lg border-2 transition-colors ${
                  selected ? "border-primary" : "border-border hover:border-primary/60"
                }`}
                onClick={() => {
                  actions.select(character.id, candidate.url);
                }}
                variant="ghost"
              >
                <MediaThumbnail
                  alt={`定妆照候选（${PORTRAIT_SOURCE_LABELS[candidate.source]}）`}
                  className="size-24 object-cover"
                  src={candidate.url}
                />
              </Button>
            </Hint>
            <span className="text-4xs pointer-events-none absolute top-1 left-1 rounded bg-black/60 px-1 text-white">
              {PORTRAIT_SOURCE_LABELS[candidate.source]}
            </span>
            {selected && (
              <span className="bg-primary text-4xs pointer-events-none absolute right-1 bottom-1 rounded px-1 text-white">
                定妆照
              </span>
            )}
            <Button
              aria-label="删除这张定妆照候选"
              className="text-ink-muted hover:text-danger-strong absolute -top-1.5 -right-1.5 rounded-full bg-black/70"
              disabled={isPortraitBusy(session)}
              onClick={() => {
                actions.remove(character.id, candidate.url);
              }}
              size="icon-xs"
              variant="ghost"
            >
              <X aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
          </div>
        );
      })}
    </div>
  );
};
