"use client";

/** 代码成片工作台的写动作（新建 / 保存 / 校验 / 渲染 / 取消 / 采用 / 合成 / 快速预览）。
 * 从 `useCodeFilmWorkspace` 拆出以控制 hook 函数行数；只做 IO 调用与状态回写。 */
import { useCallback, useEffect, useRef } from "react";

import {
  adoptCodeFilmRender,
  cancelCodeFilmRender,
  composeCodeFilm,
  renderCodeFilmShot,
  renderCodeVideo,
  saveCodeFilm,
  validateContract,
} from "~/lib/codefilm/codefilm-client";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { errorMessage } from "~/lib/error-message";
import type { CodeFilmRenderStreams } from "./use-codefilm-render-streams";

export type ComposeResult = { durationSec: number; outputUrl: string; path: string };
export type CodeFilmIssues = Array<{ message: string; path: string }>;
type ParsedDraft = { ok: false } | { ok: true; value: unknown };

export type CodeFilmFilmActionOptions = {
  parseDraft: () => ParsedDraft;
  refresh: (filmId: string) => Promise<void>;
  selectedId: string | null;
  setBusy: (busy: boolean) => void;
  setComposed: (result: ComposeResult | null) => void;
  setIssues: (issues: CodeFilmIssues) => void;
  setNotice: (notice: string | null) => void;
  setPreview: (preview: string | null) => void;
  setSelected: (id: string) => void;
  streams: CodeFilmRenderStreams;
  title: string;
};

export type CodeFilmFilmActions = {
  adopt: (renderId: string) => Promise<void>;
  cancel: (renderId: string) => Promise<void>;
  compose: () => Promise<void>;
  createFilm: () => Promise<void>;
  quickPreview: () => Promise<void>;
  renderShot: (shotId: string) => Promise<void>;
  saveDraft: () => Promise<void>;
  validateDraft: () => Promise<void>;
};

export function useCodeFilmFilmActions(options: CodeFilmFilmActionOptions): CodeFilmFilmActions {
  const {
    parseDraft,
    refresh,
    selectedId,
    setBusy,
    setComposed,
    setIssues,
    setNotice,
    setPreview,
    setSelected,
    streams,
    title,
  } = options;

  const watchStops = useRef<Array<() => void>>([]);
  useEffect(
    () => () => {
      for (const stop of watchStops.current) {
        stop();
      }
      watchStops.current = [];
    },
    [],
  );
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
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setNotice(errorMessage(error, "新建代码成片失败"));
    } finally {
      setBusy(false);
    }
  }, [refresh, setBusy, setNotice, setSelected]);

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
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setNotice(errorMessage(error, "保存失败"));
    } finally {
      setBusy(false);
    }
  }, [parseDraft, refresh, selectedId, setBusy, setNotice, title]);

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
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setNotice(errorMessage(error, "校验失败"));
    }
  }, [parseDraft, setIssues, setNotice]);

  const renderShot = useCallback(
    async (shotId: string) => {
      if (selectedId === null) {
        return;
      }
      setNotice(null);
      try {
        const row = await renderCodeFilmShot({ filmId: selectedId, shotId });
        watchStops.current.push(streams.trackRender(row.id));
        await refresh(selectedId);
      } catch (error) {
        /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
        setNotice(errorMessage(error, "渲染没有启动"));
      }
    },
    [refresh, selectedId, setNotice, streams],
  );

  const cancel = useCallback(
    async (renderId: string) => {
      try {
        await cancelCodeFilmRender(renderId);
        if (selectedId !== null) {
          await refresh(selectedId);
        }
      } catch (error) {
        /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
        setNotice(errorMessage(error, "取消失败"));
      }
    },
    [refresh, selectedId, setNotice],
  );

  const adopt = useCallback(
    async (renderId: string) => {
      try {
        await adoptCodeFilmRender(renderId);
        if (selectedId !== null) {
          await refresh(selectedId);
        }
      } catch (error) {
        /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
        setNotice(errorMessage(error, "采用失败"));
      }
    },
    [refresh, selectedId, setNotice],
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
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setNotice(errorMessage(error, "合成失败"));
    } finally {
      setBusy(false);
    }
  }, [refresh, selectedId, setBusy, setComposed, setNotice]);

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
      /* catch-ignore: 失败原因已写入界面 notice，用户可见并给出修正指引 */
      setNotice(errorMessage(error, "快速预览失败"));
    } finally {
      setBusy(false);
    }
  }, [parseDraft, selectedId, setBusy, setNotice, setPreview]);

  return { adopt, cancel, compose, createFilm, quickPreview, renderShot, saveDraft, validateDraft };
}
