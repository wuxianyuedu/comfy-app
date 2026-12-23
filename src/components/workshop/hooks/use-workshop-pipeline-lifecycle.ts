"use client";

/**
 * 工坊主管线的挂载 / 卸载生命周期（`use-workshop-pipeline` 的拆分件）：
 * 自动保存防抖、卸载兜底保存、草稿镜像对账回填、progress 恢复与阶段游标恢复。
 */
import React from "react";

import { fetchProductionProgress } from "~/lib/production/production-client";
import { beginStaleRun } from "~/lib/stale-run";
import { writeWorkshopDraft as writeDraft, type WorkshopDraft } from "~/lib/workshop/draft-store";
import type { ProductionStage } from "~/lib/production/progress";
import type { Tab } from "~/components/workshop/stage-config";
import { useWorkshopDraftRestore } from "./use-workshop-pipeline-effects";

type WorkshopPipelineLifecycleInput = {
  activeProjectId: string;
  applyDraft: (draft: WorkshopDraft) => void;
  controlledTabRef: React.RefObject<Tab | undefined>;
  currentDraft: () => WorkshopDraft;
  invalidateDraftCache: () => void;
  latestDraftRef: React.RefObject<WorkshopDraft>;
  persistLatest: () => void;
  persistNow: (draft: WorkshopDraft) => void;
  rendered: boolean;
  restoreSettledRef: React.RefObject<boolean>;
  setDraftCache: (draft: WorkshopDraft | null) => void;
  setRendered: (value: boolean) => void;
  setTabRef: React.RefObject<(next: Tab) => void>;
  settleRestore: () => void;
  tab: Tab;
  tabRef: React.RefObject<ProductionStage>;
};

export function useWorkshopPipelineLifecycle(input: WorkshopPipelineLifecycleInput) {
  const {
    activeProjectId,
    applyDraft,
    controlledTabRef,
    currentDraft,
    invalidateDraftCache,
    latestDraftRef,
    persistLatest,
    persistNow,
    rendered,
    restoreSettledRef,
    setDraftCache,
    setRendered,
    setTabRef,
    settleRestore,
    tab,
    tabRef,
  } = input;

  /* 项目 id 的 ref 镜像（progress 恢复与草稿镜像对账都要读它）。 */
  const activeProjectRef = React.useRef(activeProjectId);
  React.useEffect(() => {
    activeProjectRef.current = activeProjectId;
  });

  /* 自动保存只写当前项目的键；因此这里不需要动 React state，也就不会自触发形成回环。 */
  React.useEffect(() => {
    /* 对账未落定不放行：先等服务端比完「谁新」，再开始写穿。 */
    if (!restoreSettledRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      persistNow(currentDraft());
    }, 600);
    return () => {
      clearTimeout(timer);
    };
  }, [activeProjectId, currentDraft, tab, rendered, persistNow, restoreSettledRef]);

  /* 卸载兜底保存：只靠 600ms 防抖，编辑后立刻切页签时定时器被 clear 来不及落盘；
   * 且模块级草稿缓存只在首次挂载读一次，重挂载会读到旧缓存 —— 两处叠加正是
   *「切页签后剧本内容丢失」的根因。卸载时立即落盘 + 让缓存失效；cleanup 经 ref
   * 取最新值，避免闭包捕获旧草稿。服务端写穿在对账未落定时不发。 */
  React.useEffect(() => {
    return () => {
      persistLatest();
      invalidateDraftCache();
    };
    // 仅在卸载时执行一次
  }, [invalidateDraftCache, persistLatest]);

  /* 挂载回填的对账沉在 `./use-workshop-pipeline-effects` 的
   * `useWorkshopDraftRestore`：本地为空、或服务端镜像比本地**新**（版本对账）时
   * 采用服务端内容；对账落定前不放行自动保存 / 卸载兜底的服务端写穿。 */
  useWorkshopDraftRestore({
    activeProjectRef,
    latestDraftRef,
    onAdopt: (draft) => {
      writeDraft(activeProjectRef.current, draft);
      applyDraft(draft);
      // 让模块级草稿缓存也指向恢复后的内容，避免再次重挂载读到旧空草稿。
      setDraftCache(draft);
    },
    onSettled: settleRestore,
  });

  /* Phase 4（设计 §7）：完成状态以 production 表的 progress 为单一持久来源。
   * 挂载时从持久化 progress 恢复 rendered —— 修「rendered 只在 React state、刷新即丢」；
   * 并在用户尚未导航（tab 仍是默认 script）时一并恢复阶段游标。服务端 progress 是本组件
   * 自己 push 上去的权威值，恢复不会覆盖进内容编辑；作废守卫用 beginStaleRun（规范 16 §16.2.4.34），
   * 卸载即 dispose、结论不落地。 */
  React.useEffect(() => {
    const activeId = activeProjectRef.current;
    if (!activeId) {
      return;
    }
    const guard = beginStaleRun();
    void (async () => {
      const progress = await fetchProductionProgress(activeId);
      if (!progress) {
        return;
      }
      guard.commit(() => {
        setRendered(progress.rendered);
        /* 游标恢复只属于自治模式：受控模式（项目页左列表）里用户点的是哪段
         * 就停在哪段，不由持久化进度把界面拽去别处。 */
        if (controlledTabRef.current === undefined && tabRef.current === "script") {
          setTabRef.current(progress.stage);
        }
      });
    })();
    return () => {
      guard.dispose();
    };
    /* 两个 ref 恒稳（镜像在 useWorkshopStageCursor 里逐帧更新），列进来只为
     * 过 exhaustive-deps：effect 仍只在挂载时跑一次。 */
  }, [controlledTabRef, setRendered, setTabRef, tabRef]);
}
