"use client";

// ── 测试模型 · JSON 输入模式的解析与应用（ISSUE #4769 / #5710）──────────────
// 历史页「复制去重投」复制的载荷（{ mode, inputs }）在这里解析并写回当前格
// 表单值；错误文案走 errorMessage 的 fallback 档（动作名作兜底，不手拼前缀）。
// #5710：解析不再只判「有没有可用键」——被丢掉的键逐条给出原因（未知 / 当前
// 模式不支持 / 类型不符 / 空值）；只丢一部分时默认**不应用**，由视图让用户
// 确认后再按已识别参数继续，不静默拿不完整参数生成。
// 从 useModelTest 拆出（§12.13：主 hook 越过函数长度硬闸）。

import { useCallback, useMemo } from "react";

import { isRecord } from "~/lib/is-record";
import { errorMessage } from "~/lib/error-message";
import { isWorkshopInputType } from "~/lib/workshop/remote-model-adapter";

import {
  defaultSizeValues,
  pickWorkshopInputValues,
  type ModelTestInputRow,
  type ModelTestValues,
} from "../model-test-config";

/** applyJsonValues 对会话的写入面（只碰表单值与错误反馈位）。 */
type JsonApplyPatch = {
  error?: string | null;
  values?: ModelTestValues;
};

/** 被忽略的键及原因（#5710）：视图逐条列出，点一下聚焦回 JSON 文本里那一行。 */
export type JsonApplyIssue = {
  key: string;
  reason: "empty" | "invalid-type" | "unknown" | "unsupported";
};

/**
 * 解析结果（#5710）：
 *  - ok:true = 应用成功（完全有效或已确认部分丢弃）；
 *  - `error` = 完全不可用（语法 / 形状 / 一个可用键都没有）；
 *  - 带 `values` 且 ok:false = 只丢了一部分：值已折好但**没有写回**，
 *    视图据此显示被忽略的键，用户确认后才按 `values` 继续。
 */
export type JsonApplyResult =
  | { ok: true; values: ModelTestValues }
  | { error: string; issues: Array<JsonApplyIssue>; ok: false }
  | { issues: Array<JsonApplyIssue>; ok: false; values: ModelTestValues };

/** 逐键分类：先按「认得这个类型吗」判未知，再按「当前模式有这个口吗」判不支持。 */
function collectJsonIssues(
  raw: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
): Array<JsonApplyIssue> {
  const issues: Array<JsonApplyIssue> = [];
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      issues.push({ key, reason: "invalid-type" });
    } else if (value.trim() === "") {
      issues.push({ key, reason: "empty" });
    } else if (!isWorkshopInputType(key)) {
      issues.push({ key, reason: "unknown" });
    } else if (!allowedKeys.has(key)) {
      issues.push({ key, reason: "unsupported" });
    }
  }
  return issues;
}

export function useApplyJsonValues(args: {
  /** 当前格的键（ref 转发，保持回调身份稳定）。 */
  activeKeyRef: { current: string };
  /** 当前格的统一输入行（allowedKeys 的判据：只收通道承接且本模式有的口）。 */
  inputRows: Array<ModelTestInputRow>;
  /** 当前模式（尺寸族默认键随模式不同）。 */
  mode: string;
  /** 解析成功后的回调（#4841）：贴 JSON 是一次用户接管，历史「重试」的
   *  预填层在这里一并退场。 */
  onApplied?: () => void;
  patchSession: (key: string, patch: JsonApplyPatch) => void;
  /** 当前格的表单值（合并基底）。 */
  values: ModelTestValues;
}): {
  applyJsonValues: (json: string, options?: { allowPartial?: boolean }) => JsonApplyResult;
} {
  const { values, activeKeyRef, inputRows, mode, patchSession, onApplied } = args;
  /* 当前模式真正承接的键：契约口（去掉未承接 / 复合尺寸行）+ 尺寸族。
   * 尺寸行的值散在四个键上（valueKey=null），所以补 `defaultSizeValues` 的键。 */
  const allowedKeys = useMemo(() => {
    const keys = new Set<string>(Object.keys(defaultSizeValues(mode)));
    for (const row of inputRows) {
      if (!row.disabled && row.valueKey !== null) {
        keys.add(row.valueKey);
      }
    }
    return keys;
  }, [inputRows, mode]);

  const applyJsonValues = useCallback(
    (json: string, options?: { allowPartial?: boolean }): JsonApplyResult => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(json) as unknown;
      } catch (error) {
        const text = errorMessage(error, "JSON 解析失败");
        patchSession(activeKeyRef.current, { error: text });
        return { error: text, issues: [], ok: false };
      }
      if (!isRecord(parsed)) {
        const text = "JSON 需要是对象（历史「复制去重投」的载荷形状是 { mode, inputs }）";
        patchSession(activeKeyRef.current, { error: text });
        return { error: text, issues: [], ok: false };
      }
      const rawInputs: unknown = parsed.inputs;
      if (!isRecord(rawInputs)) {
        const text = "JSON 缺少 inputs 对象（历史「复制去重投」的载荷形状是 { mode, inputs }）";
        patchSession(activeKeyRef.current, { error: text });
        return { error: text, issues: [], ok: false };
      }
      /* 白名单过滤（测试页承接的输入类型 + 非空字符串）收在
       * `pickWorkshopInputValues`（#4841）：历史「重试」的预填走同一条判据。
       * 这里再按当前模式的 allowedKeys 收一次 —— 认得类型但本模式没有这个口
       * 的键（如在视频模式贴 `megapixels`）同样算被丢掉。 */
      const patch = pickWorkshopInputValues(rawInputs);
      for (const [key] of Object.entries(patch)) {
        if (isWorkshopInputType(key) && !allowedKeys.has(key)) {
          Reflect.deleteProperty(patch, key);
        }
      }
      const issues = collectJsonIssues(rawInputs, allowedKeys);
      if (Object.keys(patch).length === 0) {
        const ignored = issues.map((issue) => `「${issue.key}」`).join("、");
        const text =
          issues.length === 0
            ? "JSON 的 inputs 里没有测试页认得的参数键"
            : `JSON 的 inputs 里没有当前模式可用的参数键（${ignored} 被忽略）`;
        patchSession(activeKeyRef.current, { error: text });
        return { error: text, issues, ok: false };
      }
      const nextValues: ModelTestValues = { ...values, ...patch };
      /* 只丢了一部分且用户还没确认：把折好的值与逐键原因交回视图，
       * 不写会话 —— 默认阻止按不完整参数生成（#5710 的验收）。 */
      if (issues.length > 0 && options?.allowPartial !== true) {
        return { issues, ok: false, values: nextValues };
      }
      patchSession(activeKeyRef.current, { values: nextValues, error: null });
      onApplied?.();
      return { ok: true, values: nextValues };
    },
    [activeKeyRef, allowedKeys, onApplied, patchSession, values],
  );
  return { applyJsonValues };
}
