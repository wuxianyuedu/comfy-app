"use client";

/**
 * 设置页的界面态部分（`use-settings-page` 的拆分件）：分区游标与跳转载荷、主题、
 * 提示条与保存指示器。全部是本地 UI 状态，不碰查询与落库。
 */
import { useCallback, useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { useFlashLatch } from "~/components/ui/use-flash-state";

import type { FlashMessage, Section } from "./use-settings-page-types";
import { SETTINGS_SECTIONS } from "./use-settings-page-types";

/** 提示条停留时长。 */
const FLASH_MS = 3500;

/* 「没有提示」的空载荷：模块级常量，身份稳定（`useFlashLatch` 的依赖）。 */
const NO_FLASH: FlashMessage | null = null;

/** 目标分区（来自跳转载荷）的合法性收敛：不在白名单里就当作没给。 */
function readInitialSection(raw: string | null | undefined): Section | null {
  const match = SETTINGS_SECTIONS.find((item) => item.id === raw);
  return match ? match.id : null;
}

/** 独立路由的 URL 直达：把 location.hash 收敛成合法分区 id。
 *
 *  认两种形状：`#settings-<分区 id>`（与分区节 DOM 锚点同形，见
 *  SettingsShell 的 `sectionAnchorId`，分享 / 收藏用）与裸分区 id
 *  （`#comfyui`）。不在白名单里（含空 hash）返回 null —— 走默认分区，
 *  与应用内跳转载荷同一条收敛路径（`readInitialSection`）。
 *
 * @param {string | null | undefined} hash location.hash 原值（含 #）
 * @returns {string | null} 合法分区 id；给不出就是 null
 */
export function sectionFromLocationHash(hash: string | null | undefined): string | null {
  /* 先 trim 再剥 # 再 trim：外部链接里的 hash 可能是 " #settings-x "（# 前带空格），
   * 只在开头剥一次会漏掉这种。 */
  const raw = (hash ?? "").trim().replace(/^#/, "").trim();
  if (raw === "") {
    return null;
  }
  const candidate = raw.startsWith("settings-") ? raw.slice("settings-".length) : raw;
  return readInitialSection(candidate);
}

type SettingsPageUiStateInput = {
  /** 跳转要求直接停驻的分区 id（一次性载荷，来自 `workspace:navigate`）。 */
  initialSection?: string | null | undefined;
  /** 目标分区落定后的回调：容器据此清空一次性载荷，避免下次进设置还落在它上面。 */
  onConsumeInitialSection?: (() => void) | undefined;
};

export function useSettingsPageUiState(input: SettingsPageUiStateInput = {}) {
  const { initialSection, onConsumeInitialSection } = input;
  const [section, setSection] = useState<Section>(
    () => readInitialSection(initialSection) ?? "llmLocal",
  );
  /* 尚未落定的跳转目标，与 `section`（导航高亮）分开：落点要等外壳真的滚过去才算
   * 完成（加载/失败壳没有分区节，滚不动）。刻意不在挂载时消费载荷——首帧还在 loading
   * 时清掉会丢目标——留到外壳命中锚点后调 `ackJumpSection` 为止。 */
  const [pendingJump, setPendingJump] = useState<Section | null>(() =>
    readInitialSection(initialSection),
  );
  useEffect(() => {
    const requested = readInitialSection(initialSection);
    if (!requested) {
      return;
    }
    /* 设置是**瞬时页签**（切走即退场），通常挂载时的初值就够。这一条 effect 只
     * 覆盖「设置已挂载时又跳进来一次」：登记待落定的目标，仍不在这里消费。 */
    // oxlint-disable-next-line react/set-state-in-effect -- 该处同步回写状态是受控派生的刻意写法，不送入渲染循环（规范 §8 边界）
    setPendingJump(requested);
    setSection(requested);
  }, [initialSection]);
  /** 外壳把跳转目标真的滚过去之后调它：清空待落定目标 + 回调容器清载荷。 */
  const ackJumpSection = useCallback(() => {
    setPendingJump(null);
    onConsumeInitialSection?.();
  }, [onConsumeInitialSection]);
  const { theme, setTheme } = useTheme();
  const themeMode: "light" | "dark" = theme === "light" ? "light" : "dark";
  const [saving, setSaving] = useState(false);
  /* 设置页的整页提示条：亮起 3.5s 自动收起。定时器管理（连点清旧、
   * 卸载清掉）由 `useFlashLatch` 收口 —— 此前这里是手写的 `flashTimerRef`，
   * 与全库另一处（`logs/SaveExportButton`）逐行同款、各写一份。 */
  const flashLatch = useFlashLatch(FLASH_MS, NO_FLASH);
  const showFlash = useCallback(
    (kind: "ok" | "err", text: string) => {
      flashLatch.flash({ kind, text });
    },
    [flashLatch],
  );

  return {
    ackJumpSection,
    dismissFlash: flashLatch.reset,
    flash: flashLatch.value,
    pendingJump,
    saving,
    section,
    setSaving,
    setSection,
    setTheme: (value: "light" | "dark") => {
      setTheme(value);
    },
    showFlash,
    theme: themeMode,
  };
}
