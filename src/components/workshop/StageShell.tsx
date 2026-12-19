"use client";

// ── 工坊阶段区的承重外壳（ISSUE #6139）───────────────────────────────
// 六个 stage 的容器形态此前有三套写法：剧本无包裹、角色 / 分镜 / 生图
// `<div className="mt-4 min-w-0">`（无卡）、视频 / 成片
// `<section … rounded-2xl border p-5>`（有卡）。切 stage 时画面跳变，
// 「要不要包卡」「标题谁写」变成逐阶段的个人判断 —— 生图 stage 的注释
// 把规矩写了下来（外层不再包卡、不再写第二份计数），但视频 / 成片没照做，
// 约定只活在注释里。
//
// 本件把那句话变成承重代码：**容器形态在这里一处决定**（`card`，缺省不包卡），
// 标题位与计数位由插槽给出。六个 stage 全部经它渲染，切段不再跳。

import type { ReactNode } from "react";

export type StageShellProps = {
  /** 是否包卡。工位各段的约定是**不包**（角色 / 分镜 / 生图自身就是主从双栏，
   *  外层再包一层只会形成双边框）；缺省 `false`，要包卡的段显式给 `true`。 */
  card?: boolean;
  children: ReactNode;
  /** 计数位：标题行右端的读数（段内与主操作同区的计数口径不在这层重复）。
   *  不传不渲染。 */
  count?: ReactNode;
  /** 标题位：阶段工具区的段级标题（`u-title` 档）。不传不渲染标题行 ——
   *  标题在段内组件里自带的（角色设计 / 分镜规划）就不在壳上重复。 */
  title?: ReactNode;
};

export const StageShell = ({ card = false, children, count, title }: StageShellProps) => {
  const hasHeading = title !== undefined || count !== undefined;
  const heading = hasHeading ? (
    <div className="mb-3 flex items-center justify-between">
      {title === undefined ? null : <h3 className="text-ink u-title">{title}</h3>}
      {count}
    </div>
  ) : null;
  /* 两条分支都吃满父级剩余高度（`flex-1` + `min-h-0`，与 `StageFrame` 同一个
   * 高度链）：段内「贴到窗口底部」的区块需要一份确定的高度，退成内容高度时
   * 它的 `flex-1` 只能按内容撑开（ISSUE #6218）。 */
  if (card) {
    return (
      <section className="border-border bg-surface mt-4 min-h-0 flex-1 rounded-2xl border p-5">
        {heading}
        {children}
      </section>
    );
  }
  return (
    <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col">
      {heading}
      {children}
    </div>
  );
};
