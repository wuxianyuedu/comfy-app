"use client";

import { WorkshopPipeline } from "~/components/workshop/WorkshopPipeline";

const WorkshopPage = () => {
  /* 同 /settings：独立路由没有 `main[data-slot=sidebar-inset]`，用 data-view
     给渲染态审计标出「内容区即这一屏」（#6204）；`contents` 不改布局。
     `main` 给整屏一个顶层主地标（ISSUE #6371 的 landmark-one-main / region 候选）——
     `display: contents` 只去掉盒子，不丢无障碍角色。 */
  return (
    <main className="contents" data-view="workshop">
      <WorkshopPipeline />
    </main>
  );
};
export default WorkshopPage;
