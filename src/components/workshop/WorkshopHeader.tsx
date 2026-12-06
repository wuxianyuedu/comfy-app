"use client";

// 工坊顶栏：项目标识（只读，项目身份由首页决定）、六段流程的健康度分段条。
// 纯展示，数据由 controller 下发。项目的新建/切换/删除统一在首页（canvas-store）。
// 这里**不挂**「模型适配 / 模式契约」：它们读写全局注册表（与当前项目无关），
// 入口在侧栏（`studio/NavItems.tsx` 的 `OVERLAY_NAV_ITEMS`）。

import { useMemo, useSyncExternalStore } from "react";
import { ProgressBar } from "~/components/ui/progress-bar";
import { Hint } from "~/components/ui/hint";
import { toPct } from "~/lib/progress";
import { cn } from "~/lib/utils";
import { DEFAULT_META } from "~/lib/workshop/draft-store";
import { countPendingStages } from "~/components/workshop/stage-config";
import type { HealthRow } from "~/components/workshop/stage-config";

type WorkshopHeaderProps = {
  health: Array<HealthRow>;
  progressPct: number;
  title: string;
};

/* 挂载哨兵：SSR / hydration 首帧走 serverSnapshot（false = 用默认名），
   hydration 完成后走 clientSnapshot（true = 用真实名）。React 官方的 hydration 安全出口，
   不用 effect + setState（会被 react/set-state-in-effect 拦下）。 */
const subscribeNoop = () => () => undefined;
const clientMounted = () => true;
const serverMounted = () => false;

export function WorkshopHeader({ title, progressPct, health }: WorkshopHeaderProps) {
  /* 项目名来自 localStorage 草稿：服务端预渲染时读不到，首帧一律用默认名；
     挂载后再切到真实名。否则 SSR「未命名项目」与 CSR 真名不一致触发 hydration mismatch
     （ISSUE #5348）。只影响这一处文本，不全局 suppressHydrationWarning。 */
  const mounted = useSyncExternalStore(subscribeNoop, clientMounted, serverMounted);
  const shownTitle = mounted ? title : DEFAULT_META.title;

  /* 唯一一份进度账在 health 里：段数与「差哪几段」都由它派生，头部不再自己数一遍。 */
  const pendingRows = useMemo(() => health.filter((row) => row.pending), [health]);
  const pendingCount = countPendingStages(health);
  const pendingLabels = useMemo(
    () => pendingRows.map((row) => row.label).join("、"),
    [pendingRows],
  );

  return (
    <header className="border-border flex h-16 items-center gap-3 border-b px-6">
      <div className="flex flex-1 items-center gap-3">
        <div className="bg-primary grid size-9 place-items-center rounded-xl text-base font-bold text-white">
          工
        </div>
        {/* 图标块已经说明「这是工坊」（`NAV_ITEMS` 里 `workshop` 的图标就是它），
            此前下面还压一行「工坊 · 全链路项目管线」—— 与侧栏 / 页签那一项是同一件事
            的第二个名字，还把 h1 挤成两行（ISSUE #1423）。留项目名一行。 */}
        <Hint label={shownTitle}>
          <h1 className="u-title-page min-w-0 truncate">{shownTitle}</h1>
        </Hint>
      </div>

      {/* 各段流程的健康度：一段一根细条，条长 = 该段完成度，颜色 = 收没收尾。
          它**取代**了原先这里那根「项目总进度」条：顶栏同时挂总条与分段条，就是把
          同一件事说两遍，两处口径不一致时用户先撞上的是矛盾。总数没丢 —— 折成左边
          一个数字；「还差哪几段」仍是右侧胶囊的文字表述（色觉之外还有一条路径）。 */}
      <div className="hidden min-w-0 flex-1 items-center gap-3 lg:flex">
        <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
          总进度 {progressPct}%
        </span>
        <div
          aria-label="工坊流程健康度"
          className="flex min-w-0 flex-1 items-center gap-2"
          role="group"
        >
          {health.map((row) => (
            <ProgressBar
              ariaLabel={row.label}
              className="min-w-0 flex-1"
              fillClassName={row.ratio >= 1 ? "bg-success" : undefined}
              key={row.id}
              /* 可见段名走两字缩略：这一格只有几十像素宽，全名会被截成「场景分…」。
                 可访问名仍是全名 —— 读屏不受宽度约束，没必要跟着缩。 */
              label={row.shortLabel}
              /* 段宽只有几十像素，2% 画不出可辨识的一格，会和「还没开始」看着
                 一样。`minVisible` 就是这条差异的既有出口（0 仍然恒为 0）。 */
              minVisible={10}
              showValue={false}
              trackClassName="bg-elevated h-1.5"
              value={toPct(row.ratio, 1)}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-1 items-center justify-end gap-3">
        {/* 过去这里独立数一遍 ratio，与左边的进度表述各说一次同一件事，两处一旦口径
            不同就是自相矛盾。现在胶囊只呈现「差哪几段」这段文字：条负责每段到哪，
            胶囊负责差的是哪几段，段数与名字同源于 health 快照。 */}
        <span
          className={cn(
            "rounded-full px-3 py-1.5 text-xs font-medium",
            pendingCount > 0
              ? "bg-amber/15 text-warning-strong"
              : "bg-success/15 text-success-strong",
          )}
        >
          {pendingCount > 0 ? `还差 ${pendingCount} 段：${pendingLabels}` : "六段流程已完成"}
        </span>
      </div>
    </header>
  );
}
