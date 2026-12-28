"use client";

import { useEffect, useMemo, useState } from "react";

import { jsonEquals } from "~/lib/production/json-equals";

/** 按内容稳定引用：服务端重拉 / 父层重建返回「同内容的新对象」时保持上一次的
 *  引用，避免击穿下游 `useMemo` / `React.memo` 造成整棵画布重渲染。
 *
 *  内容判等而非引用判等 —— 连线落库后 detail 重拉带回来的 `workflowIO` /
 *  `paramMap` 常与本地叠加后的生效值等价，引用却每次都换；把「同内容」挡在
 *  画布层之外，连一次线不再让整棵宿主表单反复重建。
 *
 *  缓存按既有「上一版结果缓存」范式落在模块级 WeakMap、按 hook 实例令牌分桶：
 *  渲染期只读、提交之后才写（`react/immutability` / `react(refs)` 不许渲染期
 *  改 useState holder 或 ref.current；本缓存本就不属于渲染状态，与 TanStack
 *  Query 的 structuralSharing 同一性质）。 */
const contentCache = new WeakMap<object, unknown>();

/** 缓存值与本次输入结构等价时即视作同一份内容（守卫把 unknown 收窄回 T）。 */
function isSameContent<T>(cached: unknown, value: T): cached is T {
  return jsonEquals(cached, value);
}

export function useStableByContent<T>(value: T): T {
  /** 实例令牌：只读、不参与渲染，只用来给 WeakMap 分桶。 */
  const [token] = useState(() => ({}));
  const stable = useMemo<T>(() => {
    const cached = contentCache.get(token);
    if (cached !== undefined && isSameContent(cached, value)) {
      return cached;
    }
    return value;
  }, [token, value]);
  useEffect(() => {
    contentCache.set(token, stable);
  }, [token, stable]);
  return stable;
}
