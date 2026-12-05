"use client";

/** 画布空态覆盖层：加载骨架（初始项目水合期间显示）与
 *  「从第一个节点开始」引导卡（画布确实为空时显示）。 */
import { Plus } from "lucide-react";

import { Icon } from "~/components/ui/icon";
import { Skeleton } from "~/components/ui/skeleton";
import { Button } from "~/components/ui/button";

type EmptyCanvasHintProps = {
  /** true → 水合覆盖层；false → 空画布引导。 */
  loading: boolean;
  /** 打开建节点菜单（与工具栏「添加节点」/ 右键菜单同一入口）。 */
  onAddNode: () => void;
};

export function EmptyCanvasHint({ loading, onAddNode }: EmptyCanvasHintProps) {
  if (loading) {
    return (
      <div
        aria-busy="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center p-10"
        role="status"
      >
        <span className="sr-only">正在读取画布…</span>
        {/* 与真实内容同形的节点占位块：不再用居中大卡片 + 转圈替代画布结构。 */}
        <div
          aria-hidden
          className="grid w-full max-w-3xl grid-cols-3 items-center gap-8 opacity-60"
        >
          <Skeleton className="h-36 rounded-2xl" />
          <Skeleton className="mt-16 h-32 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
      <div className="border-border-strong from-subtle to-canvas-deep rounded-3xl border bg-linear-to-br px-12 py-10 shadow-2xl shadow-black/10 dark:shadow-black/40">
        <div className="mb-3 flex justify-center gap-2">
          <span
            className="inline-block size-10 rounded-xl shadow-lg"
            style={{
              background: "linear-gradient(135deg, #B584FF 0%, #FF9DCD 100%)",
              boxShadow: "0 4px 18px rgba(181,132,255,0.45)",
            }}
          />
          <span
            className="inline-block size-10 rounded-xl shadow-lg"
            style={{
              background: "linear-gradient(135deg, #5BC6FF 0%, #6BEBEB 100%)",
              boxShadow: "0 4px 18px rgba(91,198,255,0.45)",
            }}
          />
          <span
            className="inline-block size-10 rounded-xl shadow-lg"
            style={{
              background: "linear-gradient(135deg, #5BE3C4 0%, #67E89D 100%)",
              boxShadow: "0 4px 18px rgba(91,227,196,0.45)",
            }}
          />
          <span
            className="inline-block size-10 rounded-xl shadow-lg"
            style={{
              background: "linear-gradient(135deg, #FFD571 0%, #FF9C5B 100%)",
              boxShadow: "0 4px 18px rgba(255,213,113,0.45)",
            }}
          />
        </div>
        <p className="text-ink-bright mt-4 text-[15px] font-semibold">这是一个还没有节点的画布</p>
        <p className="text-ink-soft mt-2 text-xs leading-relaxed">
          新建项目或清空画布后，画布都会从这一步开始。
        </p>
        <Button
          className="pointer-events-auto mt-4"
          onClick={onAddNode}
          size="sm"
          variant="primary-solid"
        >
          <Plus aria-hidden className="size-4" data-icon="inline-start" />
          添加第一个节点
        </Button>
        <p className="text-ink-muted mt-2 text-xs leading-relaxed">
          也可以右键画布任意位置，或按 Insert / Shift+F10。
        </p>
        <p className="text-ink-soft mt-1 text-xs leading-relaxed">
          支持：生图 · 生视频 · 生成剧本 · Agent 模式 · 自定义工作流
        </p>
        <p className="text-ink-muted mt-1 text-xs leading-relaxed">
          自定义工作流可下拉选用你上传的 ComfyUI 工作流
        </p>
        <p className="text-primary-strong mt-1 text-xs leading-relaxed">
          {/* 全仓**唯一**还留着的「行内图标吃负向 vertical-align」那枚任意值就是下面这一处，
           *  留着是因为父级是普通 `<p>` 的 inline 文本流：
           *  `vertical-align` 只在这种情形生效（真 Chromium 实测：文本流里 16px 图标的行内偏移
           *  从 5px 变 6px，而 `items-center` 的 flex 容器里带不带它偏移都是 4.5px）。
           *  其余 10 处都坐在 `Button` / `flex` 容器里，那两条声明是零效果的抄来的写法，已删。 */}
          <Icon className="mr-1 inline align-[-2px]" name="sparkles" size={16} />
          连线节点可把上游输出自动喂给下游
        </p>
      </div>
    </div>
  );
}
