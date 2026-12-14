"use client";

/** 「代码成片」工作台控制器（P4-C）：列表 / 合同草稿 / 逐镜渲染 / 采用 / 合成。
 *
 * 规范 17 §17.2 第②层：视图不直接摸 IO —— 取数走 `useTRPC` 的 queryOptions，
 * 动作走 `~/lib/codefilm/codefilm-client` 的封装，进度走渲染流 hook。
 *
 * 草稿用「编辑态 + 派生」而不是 effect 里 setState：未编辑时直接由当前片的
 * `contract/version` 派生（保存后 version+1 ⇒ 键变了 ⇒ 自动回到新合同）；
 * 编辑过就认这份编辑态。这样没有「同步 setState 触发级联渲染」的 effect。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import {
  adoptCodeFilmRender,
  cancelCodeFilmRender,
  composeCodeFilm,
  renderCodeFilmShot,
  renderCodeVideo,
  saveCodeFilm,
  validateContract,
} from "~/lib/codefilm/codefilm-client";
import { patchContractDraft, type DraftPatch } from "~/lib/codefilm/draft-edit";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { errorMessage } from "~/lib/error-message";
import { useTRPC, type RouterOutputs } from "~/trpc/react";
import { useCodeFilmRenderStreams } from "./use-codefilm-render-streams";

export type CodeFilmDetail = RouterOutputs["codeFilm"]["getFilm"];
export type CodeFilmRow = RouterOutputs["codeFilm"]["listFilms"][number];
export type CodeFilmRenderRow = CodeFilmDetail["renders"][number];

export type ComposeResult = { durationSec: number; outputUrl: string; path: string };

export type CodeFilmWorkspaceController = {
  adopt: (renderId: string) => Promise<void>;
  applyPatch: (patch: DraftPatch) => void;
  busy: boolean;
  cancel: (renderId: string) => Promise<void>;
  compose: () => Promise<void>;
  composed: ComposeResult | null;
  createFilm: () => Promise<void>;
  detail: CodeFilmDetail | undefined;
  detailLoading: boolean;
  draft: string;
  films: Array<CodeFilmRow> | undefined;
  filmsLoading: boolean;
  issues: Array<{ message: string; path: string }>;
  notice: string | null;
  /** three 后端首帧预览（不需要 Blender）。 */
  preview: string | null;
  quickPreview: () => Promise<void>;
  renderShot: (shotId: string) => Promise<void>;
  saveDraft: () => Promise<void>;
  select: (id: string) => void;
  selectedId: string | null;
  setDraft: (text: string) => void;
  setTitle: (title: string) => void;
  streamFrames: ReturnType<typeof useCodeFilmRenderStreams>["frames"];
  title: string;
  validateDraft: () => Promise<void>;
};

/** 一次草稿解析的结果：失败时调用方已收到提示，只需 return。 */
type ParsedDraft = { ok: false } | { ok: true; value: unknown };

type EditState = { key: string; text: string; title: string };

export function useCodeFilmWorkspace(): CodeFilmWorkspaceController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [issues, setIssues] = useState<Array<{ message: string; path: string }>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [composed, setComposed] = useState<ComposeResult | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const streams = useCodeFilmRenderStreams();

  const filmsQ = useQuery(trpc.codeFilm.listFilms.queryOptions());
  /* 没有显式选中时落在列表第一部（派生，不写回 state）。 */
  const selectedId = selected ?? filmsQ.data?.[0]?.id ?? null;
  const detailQ = useQuery({
    ...trpc.codeFilm.getFilm.queryOptions({ id: selectedId ?? "" }),
    enabled: selectedId !== null,
  });
  const detail = detailQ.data;
  const film = detail?.film;
  const editKey = film === undefined ? "" : `${film.id}:${film.version}`;
  const activeEdit = edit?.key === editKey ? edit : null;
  const draft =
    activeEdit?.text ?? (film === undefined ? "" : JSON.stringify(film.contract, null, 2));
  const title = activeEdit?.title ?? film?.title ?? "";

  const refresh = useCallback(
    async (filmId: string) => {
      await Promise.all([
        queryClient.invalidateQueries(trpc.codeFilm.listFilms.queryFilter()),
        queryClient.invalidateQueries(trpc.codeFilm.getFilm.queryFilter({ id: filmId })),
        queryClient.invalidateQueries(trpc.codeFilm.renders.queryFilter({ filmId })),
      ]);
    },
    [queryClient, trpc],
  );

  const parseDraft = useCallback((): ParsedDraft => {
    try {
      const value: unknown = JSON.parse(draft);
      return { ok: true, value };
    } catch {
      setNotice("合同不是合法 JSON：先修好语法再操作");
      return { ok: false };
    }
  }, [draft]);

  const createFilm = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const row = await saveCodeFilm({
        contract: starterCodeFilmContractRaw(),
        title: "未命名代码成片",
      });
      setSelected(row.id);
      await refresh(row.id);
    } catch (error) {
      setNotice(errorMessage(error, "新建代码成片失败"));
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const saveDraft = useCallback(async () => {
    if (selectedId === null) {
      return;
    }
    const parsed = parseDraft();
    if (!parsed.ok) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await saveCodeFilm({
        contract: parsed.value,
        id: selectedId,
        title: title.trim() || "未命名代码成片",
      });
      await refresh(selectedId);
    } catch (error) {
      setNotice(errorMessage(error, "保存失败"));
    } finally {
      setBusy(false);
    }
  }, [parseDraft, refresh, selectedId, title]);

  const validateDraft = useCallback(async () => {
    const parsed = parseDraft();
    if (!parsed.ok) {
      return;
    }
    try {
      const report = await validateContract(parsed.value);
      setIssues(report.issues);
      setNotice(report.ok ? "合同通过静态校验" : null);
    } catch (error) {
      setNotice(errorMessage(error, "校验失败"));
    }
  }, [parseDraft]);

  const renderShot = useCallback(
    async (shotId: string) => {
      if (selectedId === null) {
        return;
      }
      setNotice(null);
      try {
        const row = await renderCodeFilmShot({ filmId: selectedId, shotId });
        streams.watch(row.id);
        await refresh(selectedId);
      } catch (error) {
        setNotice(errorMessage(error, "渲染没有启动"));
      }
    },
    [refresh, selectedId, streams],
  );

  const cancel = useCallback(
    async (renderId: string) => {
      try {
        await cancelCodeFilmRender(renderId);
        if (selectedId !== null) {
          await refresh(selectedId);
        }
      } catch (error) {
        setNotice(errorMessage(error, "取消失败"));
      }
    },
    [refresh, selectedId],
  );

  const adopt = useCallback(
    async (renderId: string) => {
      try {
        await adoptCodeFilmRender(renderId);
        if (selectedId !== null) {
          await refresh(selectedId);
        }
      } catch (error) {
        setNotice(errorMessage(error, "采用失败"));
      }
    },
    [refresh, selectedId],
  );

  const compose = useCallback(async () => {
    if (selectedId === null) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await composeCodeFilm(selectedId);
      setComposed(result);
      await refresh(selectedId);
    } catch (error) {
      setNotice(errorMessage(error, "合成失败"));
    } finally {
      setBusy(false);
    }
  }, [refresh, selectedId]);

  const quickPreview = useCallback(async () => {
    if (selectedId === null) {
      return;
    }
    const parsed = parseDraft();
    if (!parsed.ok) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await renderCodeVideo({
        backend: "three",
        contract: parsed.value,
        frameStep: 12,
        renderId: `${selectedId}-preview`,
      });
      setPreview(result.clipUrl);
    } catch (error) {
      setNotice(errorMessage(error, "快速预览失败"));
    } finally {
      setBusy(false);
    }
  }, [parseDraft, selectedId]);

  const setDraft = useCallback(
    (text: string) => {
      setEdit({ key: editKey, text, title });
    },
    [editKey, title],
  );

  const setTitle = useCallback(
    (nextTitle: string) => {
      setEdit({ key: editKey, text: draft, title: nextTitle });
    },
    [draft, editKey],
  );

  const applyPatch = useCallback(
    (patch: DraftPatch) => {
      const result = patchContractDraft(draft, patch);
      setNotice(result.error);
      if (result.error === null) {
        setEdit({ key: editKey, text: result.text, title });
      }
    },
    [draft, editKey, title],
  );

  return {
    adopt,
    applyPatch,
    busy,
    cancel,
    compose,
    composed,
    createFilm,
    preview,
    quickPreview,
    detail,
    detailLoading: detailQ.isLoading,
    draft,
    films: filmsQ.data,
    filmsLoading: filmsQ.isLoading,
    issues,
    notice,
    renderShot,
    saveDraft,
    select: setSelected,
    selectedId,
    setDraft,
    setTitle,
    streamFrames: streams.frames,
    title,
    validateDraft,
  };
}
