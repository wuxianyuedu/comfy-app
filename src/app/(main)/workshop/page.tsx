"use client";

import { WorkshopPipeline } from "~/components/workshop/WorkshopPipeline";

export default function WorkshopPage() {
  /* 同 /settings：独立路由没有 `main[data-slot=sidebar-inset]`，用 data-view
     给渲染态审计标出「内容区即这一屏」（#6204）；`contents` 不改布局。 */
  return (
    <div className="contents" data-view="workshop">
      <WorkshopPipeline />
    </div>
  );
}
