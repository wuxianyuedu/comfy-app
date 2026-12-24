"use client";

// ── 成片工作室：表单选项与元信息（从 use-film-studio 拆出）
// 持有一段成片参数状态、工作流/技能列表状态与挂载时的元信息拉取。

import { useEffect, useState } from "react";

import { isRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import { beginStaleRun } from "~/lib/stale-run";
import { vanillaApi } from "~/trpc/vanilla";

import {
  DEFAULT_SCRIPT,
  FILM_FPS,
  FILM_FRAMES_PER_SHOT,
  FILM_SIZE,
  FILM_TITLE,
  FILM_TYPE,
} from "../film-studio-config";

type WorkflowOption = { id: string; name: string };
type SkillOption = { name: string; slug: string };

function pickWorkflows(rows: Array<unknown>, category: "video" | "image"): Array<WorkflowOption> {
  const picked: Array<WorkflowOption> = [];
  for (const raw of rows) {
    if (!isRecord(raw)) {
      continue;
    }
    const wf = raw;
    if (typeof wf.id === "string" && typeof wf.name === "string" && wf.typeCategory === category) {
      picked.push({ id: wf.id, name: wf.name });
    }
  }
  return picked;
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
  const [subtitleOn, setSubtitleOn] = useState(true);
  const [bgmName, setBgmName] = useState<string | null>(null);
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
        const [sData, fData, wData] = await Promise.all([
          vanillaApi.skill.list.query(),
          vanillaApi.film.list.query(),
          vanillaApi.workflow.list.query({}),
        ]);
        /* 工作流库列表：按内容类别分栏，逐镜生成只能选视频工作流、
         * 合成首帧只能选图类工作流（内置模板已移除）。 */
        const rawWorkflows: unknown = wData;
        const wfRows: Array<unknown> = Array.isArray(rawWorkflows) ? rawWorkflows : [];
        // skill.list 返回 `{...record, tags}` 行（router 的 spread 丢了索引签名），
        // 故按 record 视图读 slug/name；畸形负载直接跳过。
        const rawList: unknown = sData.skills;
        const list: Array<unknown> = Array.isArray(rawList) ? rawList : [];
        guard.commit(() => {
          setVideoWorkflows(pickWorkflows(wfRows, "video"));
          setImageWorkflows(pickWorkflows(wfRows, "image"));
          setSkills(toSkillList(list));
          setFfmpegAvailable(!!fData.ffmpegAvailable);
          setRecent(fData.films);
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
    subtitleOn,
    setSubtitleOn,
    bgmName,
    setBgmName,
    ffmpegAvailable,
  };
}
