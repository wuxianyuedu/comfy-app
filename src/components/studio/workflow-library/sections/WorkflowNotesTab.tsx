"use client";

// 工作流「说明」页签：列出 note 节点的正文，显示/翻译中文译文。
// 翻译网络与持久化在 hook，这里只渲染与切换。

import { FolderOpen, Languages, RotateCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { extractNoteTitle } from "~/components/studio/workflow/workflow-utils";
import type { WorkflowNote } from "~/components/studio/workflow/workflow-types";
import type { WorkflowNoteTranslations } from "~/lib/workflow/workflow-note-translations";
import {
  useWorkflowNoteTranslation,
  type LlmModelInfo,
  type NoteTranslationViewState,
} from "../hooks/use-workflow-note-translation";

type WorkflowNotesTabProps = {
  notes: ReadonlyArray<WorkflowNote>;
  noteTranslations: WorkflowNoteTranslations;
  workflowId: string;
};

type NoteLang = "original" | "zh";

const TabEmpty = () => (
  <div className="text-ink-fainter flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
    <div className="border-border bg-subtle flex size-16 items-center justify-center rounded-2xl border">
      <FolderOpen className="size-7 opacity-40" />
    </div>
    <p className="text-sm">这条工作流没有说明（note）节点</p>
    <p className="text-ink-muted/70 text-2xs">
      在工作流编辑器里加 note 节点写说明，这里就能查看并翻译成中文
    </p>
  </div>
);

function providerLabel(provider: "local" | "remote" | undefined): string {
  return provider === "remote" ? "远程" : "本地";
}

function modelLabel(model: string | undefined, provider: "local" | "remote" | undefined): string {
  if (!model) {
    return "";
  }
  return `${model}（${providerLabel(provider)}）`;
}

const NoteLangToggle = (props: { activeLang: NoteLang; onChange: (lang: NoteLang) => void }) => {
  const btn = (lang: NoteLang, text: string) => (
    <Button
      className={`text-2xs h-auto rounded px-2 py-1 ${props.activeLang === lang ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
      onClick={() => {
        props.onChange(lang);
      }}
      type="button"
      variant="ghost"
    >
      {text}
    </Button>
  );
  return (
    <div className="border-border/70 bg-canvas-deep inline-flex rounded-md border p-2">
      {btn("original", "原文")}
      {btn("zh", "中文")}
    </div>
  );
};

const NoteBody = (props: {
  activeLang: NoteLang;
  hasSaved: boolean;
  note: WorkflowNote;
  saved: NoteTranslationViewState["saved"];
  showingZh: boolean;
}) => {
  if (props.showingZh) {
    return (
      <div className="mt-3">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <p className="text-ink-soft text-2xs">中文译文</p>
          <p className="text-ink-muted text-2xs">
            {props.saved?.model
              ? `由 ${modelLabel(props.saved.model, props.saved.provider)} 翻译`
              : "已保存译文"}
            {props.saved?.translatedAt ? ` · ${props.saved.translatedAt.slice(0, 10)}` : ""}
          </p>
        </div>
        <pre className="text-ink-soft text-2xs border-primary/30 bg-primary/5 overflow-x-auto rounded-md border p-3 leading-relaxed whitespace-pre-wrap">
          {props.saved?.text}
        </pre>
      </div>
    );
  }
  return (
    <div className="mt-3">
      <p className="text-ink-soft text-2xs mb-1">原文</p>
      <pre className="text-ink-soft text-2xs bg-canvas-deep overflow-x-auto rounded-md p-3 leading-relaxed whitespace-pre-wrap">
        {props.note.text || "（空说明）"}
      </pre>
      {props.activeLang === "zh" && !props.hasSaved ? (
        <p className="text-ink-muted text-2xs mt-2">还没有中文译文，点「翻译成中文」生成并保存。</p>
      ) : null}
    </div>
  );
};

const NoteCard = (props: {
  effectiveModel: LlmModelInfo;
  note: WorkflowNote;
  onTranslate: () => Promise<void>;
  state: NoteTranslationViewState;
}) => {
  const { note, state, effectiveModel } = props;
  const [activeLang, setActiveLang] = useState<NoteLang>(state.saved ? "zh" : "original");
  const hasSaved = state.saved !== null;
  const showingZh = hasSaved && activeLang === "zh";
  const title = extractNoteTitle(note.text, note.title) || "说明";
  const actionLabel = state.loading ? "翻译中…" : hasSaved ? "重新翻译" : "翻译成中文";
  const actionIcon = state.loading ? (
    <Spinner className="size-3" data-icon="inline-start" />
  ) : hasSaved ? (
    <RotateCw className="size-3" data-icon="inline-start" />
  ) : (
    <Languages className="size-3" data-icon="inline-start" />
  );

  return (
    <li className="border-border/60 bg-surface rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: note.color || "var(--color-primary)" }}
          />
          <h3 className="text-ink text-sm font-medium">{title}</h3>
        </div>
        <div className="flex items-center gap-2">
          <NoteLangToggle activeLang={activeLang} onChange={setActiveLang} />
          <Button
            className="text-2xs h-auto shrink-0"
            disabled={state.loading}
            onClick={() => {
              props.onTranslate().then(
                () => {
                  setActiveLang("zh");
                },
                () => undefined,
              );
            }}
            variant="outline"
          >
            {actionIcon}
            {actionLabel}
          </Button>
        </div>
      </div>

      {!effectiveModel.configured && !hasSaved ? (
        <p className="text-ink-muted text-2xs mt-2">
          翻译前请先在「设置 → 本地模型/远程模型」中选择或填写要使用的模型名。
        </p>
      ) : null}

      <NoteBody
        activeLang={activeLang}
        hasSaved={hasSaved}
        note={note}
        saved={state.saved}
        showingZh={showingZh}
      />

      {state.error ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="text-danger text-2xs">
            翻译失败
            {effectiveModel.configured
              ? `（模型：${modelLabel(effectiveModel.model, effectiveModel.provider)}）`
              : ""}
            ：{state.error}
          </p>
          <Button className="text-2xs h-auto" onClick={props.onTranslate} variant="ghost">
            <RotateCw className="size-3" data-icon="inline-start" />
            重试
          </Button>
        </div>
      ) : null}
    </li>
  );
};

export const WorkflowNotesTab = ({
  notes,
  noteTranslations,
  workflowId,
}: WorkflowNotesTabProps) => {
  const { stateFor, translate, effectiveModel } = useWorkflowNoteTranslation({
    workflowId,
    noteTranslations,
  });

  if (notes.length === 0) {
    return <TabEmpty />;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-ink-soft text-2xs">
          工作流内 note 节点的说明正文（共 {notes.length} 条）。译文会随工作流保存，可直接切换查看。
        </p>
        {effectiveModel.configured ? (
          <p className="text-ink-muted text-2xs">
            翻译模型：{modelLabel(effectiveModel.model, effectiveModel.provider)}
          </p>
        ) : (
          <p className="text-ink-muted text-2xs">
            未配置翻译模型 ·{" "}
            <Link className="text-primary underline-offset-2 hover:underline" href="/settings">
              去设置
            </Link>
          </p>
        )}
      </div>
      <ul className="flex flex-col gap-3">
        {notes.map((note) => (
          <NoteCard
            effectiveModel={effectiveModel}
            key={note.id}
            note={note}
            onTranslate={() => {
              void translate(note.id, note.text);
            }}
            state={stateFor(note.id, note.text)}
          />
        ))}
      </ul>
    </div>
  );
};
