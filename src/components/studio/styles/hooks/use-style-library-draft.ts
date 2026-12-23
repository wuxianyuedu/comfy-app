"use client";

// 风格库 · 新建画风（`useStyleLibrary` 的拆件）：
// 表单草稿、校验与提交；成功后清空草稿、关闭弹窗、清搜索并勾选新画风。

import { useCallback, useState } from "react";

import { vanillaApi } from "~/trpc/vanilla";

import { deriveStyleSlug } from "../style-draft";
import type { NewStyleDraft } from "./use-style-library-parts";
import { EMPTY_DRAFT } from "./use-style-library-parts";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useStyleLibraryDraft({
  addSelection,
  setSearch,
}: {
  addSelection: (slug: string) => void;
  setSearch: (value: string) => void;
}) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState<NewStyleDraft>(EMPTY_DRAFT);
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  const createStyle = useCallback(async (): Promise<boolean> => {
    const name = draft.name.trim();
    const promptTemplate = draft.promptTemplate.trim();
    if (name === "" || promptTemplate === "") {
      setCreateError("名字与画风提示词描述都要填");
      return false;
    }
    /* 标识是系统的内部键：由用途与名称派生，用户不再手填；
     * 正则校验仍留在系统侧，派生器保证形状但这里不信任调用方。 */
    const slug = deriveStyleSlug(draft.purpose, name);
    if (!/^[a-z0-9-]+$/.test(slug)) {
      setCreateError("标识只允许小写字母、数字与连字符");
      return false;
    }
    setCreating(true);
    setCreateError("");
    try {
      await vanillaApi.skill.create.mutate({
        category: "style",
        description: draft.description.trim() || name,
        icon: "sparkles",
        name,
        negativePrompt: draft.negativePrompt.trim() || undefined,
        promptTemplate,
        slug,
        tags: draft.tags
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter((tag) => tag !== ""),
      });
      setDraft(EMPTY_DRAFT);
      setDraftOpen(false);
      setSearch("");
      addSelection(slug);
      return true;
    } catch (error) {
      setCreateError(errorMessage(error));
      return false;
    } finally {
      setCreating(false);
    }
  }, [addSelection, draft, setSearch]);

  return { createError, createStyle, creating, draft, draftOpen, setDraft, setDraftOpen };
}
