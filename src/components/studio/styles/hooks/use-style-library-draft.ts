"use client";

// 风格库 · 新建画风（`useStyleLibrary` 的拆件）：
// 表单草稿、校验与提交；成功后清空草稿、关闭弹窗、清搜索并勾选新画风。

import { useCallback, useState } from "react";

import { downloadText } from "~/lib/browser-io";
import { errorText } from "~/lib/error-message";
import { readFileAsText } from "~/lib/file-io";
import { vanillaApi } from "~/trpc/vanilla";

import { deriveStyleSlug } from "../style-draft";
import type { NewStyleDraft } from "./use-style-library-parts";
import { EMPTY_DRAFT } from "./use-style-library-parts";

export function useStyleLibraryDraft({
  addSelection,
  reload,
  setSearch,
}: {
  addSelection: (slug: string) => void;
  reload: () => void;
  setSearch: (value: string) => void;
}) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState<NewStyleDraft>(EMPTY_DRAFT);
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const [packageBusy, setPackageBusy] = useState(false);
  const [packageNotice, setPackageNotice] = useState("");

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
      setCreateError(errorText(error, "新建画风失败"));
      return false;
    } finally {
      setCreating(false);
    }
  }, [addSelection, draft, setSearch]);

  /** 导入外部 Agent Skills 技能包（SKILL.md 文本）：落成用户 skill 并刷新列表。 */
  const installPackageFile = useCallback(
    async (file: File): Promise<boolean> => {
      setPackageBusy(true);
      setPackageNotice("");
      try {
        const markdown = await readFileAsText(file);
        const res = await vanillaApi.skill.installPackage.mutate({ markdown });
        setSearch("");
        addSelection(res.skillSlug);
        reload();
        setPackageNotice(`已安装技能包：${res.skill.name}`);
        return true;
      } catch (error) {
        setPackageNotice(errorText(error, "导入失败"));
        return false;
      } finally {
        setPackageBusy(false);
      }
    },
    [addSelection, reload, setSearch],
  );

  /** 导出 skill 为 SKILL.md 并触发浏览器下载。 */
  const exportPackage = useCallback(async (slug: string): Promise<boolean> => {
    setPackageBusy(true);
    setPackageNotice("");
    try {
      const res = await vanillaApi.skill.exportPackage.query({ slug });
      const ok = downloadText(res.markdown, res.filename, "text/markdown;charset=utf-8");
      setPackageNotice(ok ? `已导出 ${res.filename}` : "导出失败：当前环境不支持下载");
      return ok;
    } catch (error) {
      setPackageNotice(errorText(error, "导出失败"));
      return false;
    } finally {
      setPackageBusy(false);
    }
  }, []);

  return {
    createError,
    createStyle,
    creating,
    draft,
    draftOpen,
    exportPackage,
    installPackageFile,
    packageBusy,
    packageNotice,
    setDraft,
    setDraftOpen,
  };
}
