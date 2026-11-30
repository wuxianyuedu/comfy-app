"use client";

// 工坊阶段页的纯展示外壳（ISSUE #5398）：统一「标题 / 说明 / 段位 / 提示 / 内容」层级，
// 参照 Arc Studio / Final Draft 这类专业创作工具——每个阶段一眼看出「这是哪一步、
// 下一步做什么、主操作在哪」。不认识 controller、不发请求、不写库；只收几何与插槽。

import type { ReactNode } from "react";

export type StageFrameProps = {
  /** 阶段内容；各段自己决定主 CTA 与空态。 */
  children: ReactNode;
  /** 段说明（来自 stage-config 的 STAGE_TITLES[tab].desc）。 */
  description?: string;
  /** 提示区：前置引导 / 执行反馈 / 服务端变更 / 草稿完整性等，按需要传入。 */
  hint?: ReactNode;
  /** 「阶段 n / 6」胶囊；不传不渲染。 */
  step?: ReactNode;
  /** 阶段标题（段级标题档位在此唯一收口）。 */
  title: string;
};

export function StageFrame({ children, description, hint, step, title }: StageFrameProps) {
  return (
    <div className="min-w-0">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="u-title-stage">{title}</h2>
          {description === undefined ? null : (
            <p className="text-muted-foreground mt-1 text-xs">{description}</p>
          )}
        </div>
        {step}
      </div>
      {hint}
      {children}
    </div>
  );
}
