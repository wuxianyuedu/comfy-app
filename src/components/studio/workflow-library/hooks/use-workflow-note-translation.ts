"use client";

// 工作流 note 说明的翻译：网络调用与持久化只住在这层，组件保持纯展示（规范 17）。
// 译文按原文 hash 随工作流行持久化（服务端真源），刷新/换设备可直接切换查看；
// 原文变了（hash 不匹配）就不展示旧译文，回到“翻译成中文”。

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";

import { completeChatWithMeta } from "~/lib/llm/browser";
import { buildWorkflowNoteTranslateMessages } from "~/lib/llm/prompts";
import {
  getWorkflowNoteTranslation,
  hashWorkflowNoteText,
  type WorkflowNoteTranslationEntry,
  type WorkflowNoteTranslations,
} from "~/lib/workflow/workflow-note-translations";
import { useTRPC } from "~/trpc/react";

export type NoteTranslationViewState = {
  /** 失败原因（可读），成功或空闲时为空串。 */
  error: string;
  /** 正在翻译中。 */
  loading: boolean;
  /** 已有可展示的译文（来自持久化或本次刚翻译成功）。 */
  saved: WorkflowNoteTranslationEntry | null;
};

function noteKey(noteId: string, text: string): string {
  return `${noteId}::${hashWorkflowNoteText(text)}`;
}

export type LlmModelInfo = {
  configured: boolean;
  model: string;
  provider: "local" | "remote";
};

export function useWorkflowNoteTranslation(opts: {
  noteTranslations: WorkflowNoteTranslations;
  workflowId: string;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const configQuery = useQuery(trpc.llm.configGet.queryOptions());
  const saveMutation = useMutation(trpc.workflow.setNoteTranslation.mutationOptions());

  // 瞬态状态（loading / error）+ 本次会话刚保存的译文覆盖层（props 刷新前可见）。
  const transientRef = useRef<Map<string, { error: string; loading: boolean }>>(new Map());
  const localSavedRef = useRef<Map<string, WorkflowNoteTranslationEntry>>(new Map());
  const inflightRef = useRef<Set<string>>(new Set());
  const [, forceRender] = useState(0);

  const effectiveModel = useMemo((): LlmModelInfo => {
    const cfg = configQuery.data?.config;
    const model = typeof cfg?.model === "string" ? cfg.model.trim() : "";
    const provider = cfg?.provider === "remote" ? "remote" : "local";
    return { model, provider, configured: model !== "" };
  }, [configQuery.data]);

  const translate = useCallback(
    async (noteId: string, text: string): Promise<void> => {
      const key = noteKey(noteId, text);
      if (inflightRef.current.has(key)) {
        return;
      }
      inflightRef.current.add(key);
      transientRef.current.set(key, { loading: true, error: "" });
      forceRender((n) => n + 1);
      try {
        const result = await completeChatWithMeta({
          messages: buildWorkflowNoteTranslateMessages(text),
          opts: { taskType: "chat" },
        });
        const trimmed = result.content.trim();
        const translatedText = trimmed === "" ? "（译文为空）" : trimmed;
        const saved = await saveMutation.mutateAsync({
          id: opts.workflowId,
          sourceText: text,
          translatedText,
          ...(result.model ? { model: result.model } : {}),
          ...(result.provider ? { provider: result.provider } : {}),
        });
        const sourceHash = hashWorkflowNoteText(text);
        const entry =
          getWorkflowNoteTranslation(saved.noteTranslations, text) ??
          ({
            sourceHash,
            lang: "zh-CN" as const,
            text: translatedText,
            ...(result.model ? { model: result.model } : {}),
            ...(result.provider ? { provider: result.provider } : {}),
            translatedAt: new Date().toISOString(),
          } satisfies WorkflowNoteTranslationEntry);
        localSavedRef.current.set(sourceHash, entry);
        transientRef.current.set(key, { loading: false, error: "" });
        // 刷新详情缓存，让 noteTranslations 真源更新（也会同步到其他视图）。
        await queryClient.invalidateQueries(
          trpc.workflow.detailFull.queryFilter({ id: opts.workflowId }),
        );
      } catch (error) {
        /* catch-ignore: 翻译失败要回显到说明页签，错误文案已写入状态供 UI 展示 */
        const message = error instanceof Error ? error.message : "翻译失败";
        transientRef.current.set(key, { loading: false, error: message });
      } finally {
        inflightRef.current.delete(key);
        forceRender((n) => n + 1);
      }
    },
    [opts.workflowId, queryClient, saveMutation, trpc.workflow.detailFull],
  );

  const stateFor = useCallback(
    (noteId: string, text: string): NoteTranslationViewState => {
      const hash = hashWorkflowNoteText(text);
      const saved =
        getWorkflowNoteTranslation(opts.noteTranslations, text) ??
        localSavedRef.current.get(hash) ??
        null;
      const transient = transientRef.current.get(noteKey(noteId, text));
      return {
        saved,
        loading: transient?.loading ?? false,
        error: transient?.error ?? "",
      };
    },
    [opts.noteTranslations],
  );

  return useMemo(
    () => ({ stateFor, translate, effectiveModel, configLoading: configQuery.isLoading }),
    [stateFor, translate, effectiveModel, configQuery.isLoading],
  );
}
