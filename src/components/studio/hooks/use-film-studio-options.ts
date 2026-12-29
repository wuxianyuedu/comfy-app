"use client";
// ── 成片工作室：表单选项与元信息（从 use-film-studio 拆出）
// 持有一段成片参数状态、工作流/技能列表状态与挂载时的元信息拉取。
import { useCallback, useEffect, useState } from "react";
import { isRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import { fetchBgmLibrary } from "~/lib/film/bgm-client";
import {
  DEFAULT_BGM_SETTINGS,
  MAX_BGM_FADE_SEC,
  MAX_BGM_VOLUME,
  PRESET_TRACKS,
  type BgmTrackInfo,
} from "~/lib/film/bgm-library";
import { clamp } from "~/lib/clamp";
import { beginStaleRun } from "~/lib/stale-run";
import { vanillaApi } from "~/trpc/vanilla";
import {
  DEFAULT_SCRIPT,
  FILM_FPS,
  FILM_FRAMES_PER_SHOT,
  FILM_SIZE,
  FILM_TITLE,
  FILM_TYPE,
} from "../film/film-studio-config";

type WorkflowOption = { id: string; name: string };
type SkillOption = { name: string; slug: string };

function workflowRowsOf(data: unknown): Array<unknown> {
  if (Array.isArray(data)) {
    return data;
  }
  const rec = isRecord(data) ? data : null;
  return rec && Array.isArray(rec["workflows"]) ? rec["workflows"] : [];
}

function pickWorkflows(rows: Array<unknown>, category: "video" | "image"): Array<WorkflowOption> {
  const picked: Array<WorkflowOption> = [];
  for (const raw of rows) {
    if (!isRecord(raw)) {
      continue;
    }
    const wf = raw;
    if (
      typeof wf["id"] === "string" &&
      typeof wf["name"] === "string" &&
      wf["typeCategory"] === category
    ) {
      picked.push({ id: wf["id"], name: wf["name"] });
    }
  }
  return picked;
}

async function readBgmLibrarySafe(): Promise<Array<BgmTrackInfo>> {
  try {
    return await fetchBgmLibrary();
  } catch {
    /* catch-ignore: 曲库读取失败不影响成片生成，元信息降级为空列表 */
    return [];
  }
}

function pickLipSyncWorkflows(data: unknown): Array<WorkflowOption> {
  const rows = workflowRowsOf(data);
  const picked: Array<WorkflowOption> = [];
  for (const raw of rows) {
    if (isRecord(raw) && typeof raw["id"] === "string" && typeof raw["name"] === "string") {
      picked.push({ id: raw["id"], name: raw["name"] });
    }
  }
  return picked;
}

async function readLipSyncWorkflowsSafe(): Promise<Array<WorkflowOption>> {
  try {
    return pickLipSyncWorkflows(await vanillaApi.film.lipSyncWorkflows.query());
  } catch {
    /* catch-ignore: 口型工作流候选读取失败不影响成片生成，降级为空列表 */
    return [];
  }
}

function toSkillList(rows: Array<unknown>): Array<SkillOption> {
  const skills: Array<SkillOption> = [];
  for (const raw of rows) {
    if (!isRecord(raw)) {
      continue;
    }
    const { name, slug } = raw;
    if (typeof slug === "string" && typeof name === "string") {
      skills.push({ slug, name });
    }
  }
  return skills;
}

export function useFilmStudioOptions() {
  const [title] = useState(FILM_TITLE);
  const [type] = useState(FILM_TYPE);
  const [styleSlug] = useState("");
  const [size] = useState<SizeSpec>(FILM_SIZE);
  const [fps] = useState(FILM_FPS);
  const [frames] = useState(FILM_FRAMES_PER_SHOT);

  const [script, setScript] = useState(DEFAULT_SCRIPT);
  const [videoWorkflows, setVideoWorkflows] = useState<Array<{ id: string; name: string }>>([]);
  const [videoWorkflowId, setVideoWorkflowId] = useState("");
  const [imageWorkflows, setImageWorkflows] = useState<Array<{ id: string; name: string }>>([]);
  const [imageWorkflowId, setImageWorkflowId] = useState("");
  const [lipSyncWorkflows, setLipSyncWorkflows] = useState<Array<{ id: string; name: string }>>([]);
  const [lipSyncWorkflowId, setLipSyncWorkflowId] = useState("");
  const [subtitleOn, setSubtitleOn] = useState(true);
  const [bgmName, setBgmName] = useState<string | null>(null);
  const [bgmTracks, setBgmLibrary] = useState<Array<BgmTrackInfo>>([...PRESET_TRACKS]);
  const [bgmVolume, setBgmVolumeRaw] = useState(DEFAULT_BGM_SETTINGS.volume);
  const [bgmFadeIn, setBgmFadeInRaw] = useState(DEFAULT_BGM_SETTINGS.fadeInSec);
  const [bgmFadeOut, setBgmFadeOutRaw] = useState(DEFAULT_BGM_SETTINGS.fadeOutSec);
  const [bgmLoop, setBgmLoop] = useState(DEFAULT_BGM_SETTINGS.loop);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(true);

  /** 未消费的技能列表：先取回来用于后续开放风格选择，暂不渲染。 */
  const [, setSkills] = useState<Array<{ name: string; slug: string }>>([]);
  const [, setRecent] = useState<Array<{ id: string; status: string; title: string }>>([]);

  /* 挂载时拉一次技能与近期成片（defer 出 effect body，React 19 规则） */
  useEffect(() => {
    /* 这一轮的作废守卫（规范 16 §16.2.4.34）：卸载时旧轮次的元信息结论
     * 一律不落地。 */
    const guard = beginStaleRun();
    const loadMeta = async () => {
      try {
        const [sData, fData, wData, bgmData, lipSyncData] = await Promise.all([
          vanillaApi.skill.list.query(),
          vanillaApi.film.list.query(),
          vanillaApi.workflow.list.query({}),
          readBgmLibrarySafe(),
          readLipSyncWorkflowsSafe(),
        ]);
        /* 工作流库列表：按内容类别分栏，逐镜生成只能选视频工作流、
         * 合成首帧只能选图类工作流（内置模板已移除）。 */
        const wfRows = workflowRowsOf(wData);
        // skill.list 返回 `{...record, tags}` 行（router 的 spread 丢了索引签名），
        // 故按 record 视图读 slug/name；畸形负载直接跳过。
        const rawList: unknown = sData.skills;
        const list: Array<unknown> = Array.isArray(rawList) ? rawList : [];
        guard.commit(() => {
          setVideoWorkflows(pickWorkflows(wfRows, "video"));
          setImageWorkflows(pickWorkflows(wfRows, "image"));
          setLipSyncWorkflows(lipSyncData);
          setSkills(toSkillList(list));
          setFfmpegAvailable(!!fData.ffmpegAvailable);
          setRecent(fData.films);
          if (bgmData.length > 0) {
            setBgmLibrary(bgmData);
          }
        });
      } catch {
        /* catch-ignore: 元信息拉取失败不影响成片生成，静默忽略 */
      }
    };
    const t = setTimeout(() => {
      void loadMeta();
    }, 0);
    return () => {
      guard.dispose();
      clearTimeout(t);
    };
  }, []);

  const refreshBgmLibrary = useCallback(async () => {
    const tracks = await readBgmLibrarySafe();
    if (tracks.length > 0) {
      setBgmLibrary(tracks);
    }
  }, []);
  const setBgmVolume = useCallback((value: number) => {
    setBgmVolumeRaw(clamp(value, 0, MAX_BGM_VOLUME));
  }, []);
  const setBgmFadeIn = useCallback((value: number) => {
    setBgmFadeInRaw(clamp(value, 0, MAX_BGM_FADE_SEC));
  }, []);
  const setBgmFadeOut = useCallback((value: number) => {
    setBgmFadeOutRaw(clamp(value, 0, MAX_BGM_FADE_SEC));
  }, []);

  return {
    title,
    type,
    styleSlug,
    size,
    fps,
    frames,
    script,
    setScript,
    videoWorkflows,
    videoWorkflowId,
    setVideoWorkflowId,
    imageWorkflows,
    imageWorkflowId,
    setImageWorkflowId,
    lipSyncWorkflows,
    lipSyncWorkflowId,
    setLipSyncWorkflowId,
    subtitleOn,
    setSubtitleOn,
    bgmName,
    setBgmName,
    bgmTracks,
    refreshBgmLibrary,
    bgmVolume,
    setBgmVolume,
    bgmFadeIn,
    setBgmFadeIn,
    bgmFadeOut,
    setBgmFadeOut,
    bgmLoop,
    setBgmLoop,
    ffmpegAvailable,
  };
}
