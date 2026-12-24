"use client";

// ── 成片工作室：字幕校对页签的数据与动作 ────────────────────────────────
// 字幕条目只经 vanillaApi 读写（视图层不直接发网络请求）；保存后重烧只触发
// 服务端字幕烧录段，不重跑镜头生成 / 归一化。

import { useCallback, useEffect, useState } from "react";

import { useBusyAction } from "~/components/ui/use-busy-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { DEFAULT_SUBTITLE_STYLE_ID, type SubtitleCue } from "~/lib/film/subtitles";
import { vanillaApi } from "~/trpc/vanilla";

import { useToast } from "../panels/ToastProvider.tsx";

type UseFilmSubtitlesArgs = {
  filmId: string | null;
  refreshFilm: (id: string) => Promise<void>;
};

export function useFilmSubtitles({ filmId, refreshFilm }: UseFilmSubtitlesArgs) {
  const { success, error: toastError, info } = useToast();
  const [items, setItems] = useState<Array<SubtitleCue>>([]);
  const [styleId, setStyleId] = useState(DEFAULT_SUBTITLE_STYLE_ID);
  const [saved, setSaved] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const busy = useBusyAction();

  const report = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? success(detail) : toastError(detail)),
    [success, toastError],
  );
  const reportInfo = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? info(detail) : toastError(detail)),
    [info, toastError],
  );

  const load = useCallback(async (id: string, regenerate = false) => {
    setLoading(true);
    try {
      const data = await vanillaApi.film.subtitles.query({
        id,
        ...(regenerate ? { regenerate: true } : {}),
      });
      setItems(data.items);
      setStyleId(data.styleId);
      setSaved(!regenerate);
      setLoadedFor(id);
    } catch {
      /* catch-ignore: 初始读取失败不弹错，后续保存 / 重烧仍会给出可见反馈 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (filmId === null || filmId === "") {
      return;
    }
    const timer = setTimeout(() => {
      void load(filmId);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [filmId, load]);

  const updateItem = useCallback((index: number, patch: Partial<SubtitleCue>) => {
    setItems((prev) =>
      prev.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
    setSaved(false);
  }, []);

  const addItem = useCallback(() => {
    setItems((prev) => {
      const lastEnd = prev.at(-1)?.end ?? 0;
      return [...prev, { start: lastEnd, end: lastEnd + 2, text: "新字幕" }];
    });
    setSaved(false);
  }, []);

  const removeItem = useCallback((index: number) => {
    setItems((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
    setSaved(false);
  }, []);

  const changeStyle = useCallback((next: string) => {
    setStyleId(next);
    setSaved(false);
  }, []);

  const save = useCallback(async (): Promise<boolean> => {
    if (filmId === null || filmId === "") {
      return false;
    }
    return busy.run(async () => {
      const result = await runAsyncAction(
        () =>
          vanillaApi.film.saveSubtitles.mutate({
            id: filmId,
            items,
            styleId,
          }),
        { failureText: "保存字幕失败", report, successText: "字幕已保存" },
      );
      if (result.ok) {
        setSaved(true);
      }
      return result.ok;
    });
  }, [busy, filmId, items, report, styleId]);

  const recompose = useCallback(async () => {
    if (filmId === null || filmId === "") {
      return;
    }
    await busy.run(async () => {
      const savedResult = await runAsyncAction(
        () => vanillaApi.film.saveSubtitles.mutate({ id: filmId, items, styleId }),
        { failureText: "保存字幕失败", report, successText: "" },
      );
      if (!savedResult.ok) {
        return;
      }
      setSaved(true);
      const composed = await runAsyncAction(
        () => vanillaApi.film.composeSubtitles.mutate({ id: filmId }),
        { failureText: "重新烧录字幕失败", report: reportInfo, successText: "字幕已重新烧录" },
      );
      if (composed.ok) {
        await refreshFilm(filmId);
      }
    });
  }, [busy, filmId, items, refreshFilm, report, reportInfo, styleId]);

  const realign = useCallback(async () => {
    if (filmId === null || filmId === "") {
      return;
    }
    await load(filmId, true);
    setSaved(false);
    info("已按台词与配音重新对齐，保存后重烧生效");
  }, [filmId, info, load]);

  const ready = filmId !== null && filmId !== "" && loadedFor === filmId;
  return {
    addItem,
    changeStyle,
    items: ready ? items : [],
    loading,
    recompose,
    realign,
    removeItem,
    save,
    saved: ready ? saved : true,
    saving: busy.busy,
    styleId: ready ? styleId : DEFAULT_SUBTITLE_STYLE_ID,
    updateItem,
  };
}
