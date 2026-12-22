"use client";

// 「一轮 AI 评审」的共同状态机（规范 §12.12 / 硬规则 20）：角色卡与剧本两份评审 hook
// 此前逐行重合 66.7% —— 同一套「无 projectId 不发请求 → 开守卫 → 忙碌位跑 → 守卫内落
// 结果 / 失败写就地错误」被抄了两遍，改一处漏一处就是两个评审面板对同一件事给出不同
// 读数。本件只收这一轮评审的骨架：IO 与成功 / 失败的落点由调用方注入，守卫
// （`useReviewGuard`）管弹窗关闭后不落地、忙碌位（`useBusyAction`）管按钮禁用态。
import { useCallback, useMemo } from "react";

import { useBusyAction, type BusyAction } from "~/components/ui/use-busy-action";
import { useReviewGuard } from "~/components/ui/use-review-guard";

/** 跑一轮评审要的那几件事：本轮 IO、两个落点、失败文案。 */
export type ReviewRunInput<T> = {
  /** 本轮评审的 IO（调用点给；本件不认识具体端点）。 */
  action: () => Promise<T>;
  /** 成功落点之后接着跑的动作（如「改写成功后立即复评」）；仍在同一忙碌位内。 */
  afterSuccess?: () => Promise<void>;
  /** 失败文案的兜底（错误对象没有 message 时用它）。 */
  failureText: string;
  /** 守卫内落失败结果（如清空上次判定）；缺省只写错误文案。 */
  onFailure?: () => void;
  /** 守卫内落成功结果（守卫已作废则不落）。 */
  onSuccess: (value: T) => void;
  /** 没有它就不发请求（弹窗没选项目 / 刚关掉）。 */
  projectId: string;
};

export type ReviewRun = {
  /** 清空就地错误（`reset` 时调用）。 */
  clearError: () => void;
  /** 就地错误文案（由守卫写）。 */
  error: string;
  /** 这一轮评审的忙碌位（按钮禁用态 / 「评审中…」文案）。 */
  reviewing: boolean;
  /** 跑一轮评审：`projectId` 为空直接返回（不发请求）。 */
  run: <T>(input: ReviewRunInput<T>) => Promise<void>;
  /**
   * 在**另一枚**忙碌位下跑一次带守卫的动作（「定向改写」这类与评审并列的动作：
   * 自己那枚按钮要自己的禁用态，但守卫与错误出口与评审共用一份）。
   */
  runWith: <T>(busy: BusyAction, input: ReviewRunInput<T>) => Promise<void>;
};

/**
 * 一轮评审的公共骨架。返回的句柄身份稳定（`useMemo`），调用点可以放心放进
 * 自己 `useCallback` 的依赖表。
 */
export function useReviewRun(): ReviewRun {
  const busy = useBusyAction();
  const { begin, clearError, error, fail } = useReviewGuard();

  /* 守卫是一次性的：每轮现开一把，成功 / 失败都在 `guard.commit` 里落 —— 弹窗中途
   * 被关或切换目标时，那一轮的结果不落到界面上。`action` 在调用时传入，所以本件
   * 不需要任何依赖表。 */
  const runWith = useCallback(
    async <T>(target: BusyAction, input: ReviewRunInput<T>): Promise<void> => {
      const { action, afterSuccess, failureText, onFailure, onSuccess, projectId } = input;
      if (!projectId) {
        return;
      }
      const guard = begin();
      await target.run(async () => {
        /* 用 `.then` 的两个回调接住成功与失败：这里不写 try/catch —— 失败文案要经
         * `useReviewGuard.fail` 落到界面就地错误，写成 catch 就成了一条没有出口的
         * 吞异常（判据见 `check-swallowed-errors.cjs`）。 */
        const outcome = await action().then(
          (value) => ({ ok: true as const, value }),
          (error_: unknown) => ({ ok: false as const, reason: error_ }),
        );
        if (!outcome.ok) {
          if (onFailure !== undefined) {
            guard.commit(onFailure);
          }
          fail(guard, outcome.reason, failureText);
          return;
        }
        guard.commit(() => {
          onSuccess(outcome.value);
        });
        if (afterSuccess !== undefined) {
          await afterSuccess();
        }
      });
    },
    [begin, fail],
  );

  const run = useCallback(
    async <T>(input: ReviewRunInput<T>): Promise<void> => {
      await runWith(busy, input);
    },
    [busy, runWith],
  );

  return useMemo(
    () => ({ clearError, error, reviewing: busy.busy, run, runWith }),
    [busy, clearError, error, run, runWith],
  );
}
