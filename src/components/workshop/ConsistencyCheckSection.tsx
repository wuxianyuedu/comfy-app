"use client";

// 一致性门禁容器：取当前项目的真实读数并交给纯展示面板（§17 四层分离：
// 取数在 hooks/，本容器只做组合，判据与展示都不在这里重写）。
import { ConsistencyPanel } from "./ConsistencyPanel";
import { useConsistencyCheck } from "./hooks/use-consistency-check";

export const ConsistencyCheckSection = ({ projectId }: { projectId: string }) => {
  const { rows } = useConsistencyCheck(projectId);
  if (rows.length === 0) {
    return null;
  }
  return <ConsistencyPanel rows={rows} />;
};
