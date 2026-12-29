"use client";
// ── 「模式契约」编辑器的输入口编辑动作 ────────────────────────────────────
// 从 useModeContractEditor 拆出：对草稿的 inputs / 自定义口 / 必备口做增删改。
import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";
import { sizeSourceAvailableIn } from "~/lib/workflow/workflow-size-source";
import {
  isContractInputLabelTaken,
  moveContractInput,
  moveContractInputTo,
  nextCustomInputId,
  nextReferenceImageId,
  requiredInputsFor,
  setContractInputsRequired,
  type ModeContract,
  type ModeContractCustomConfig,
  type ModeContractCustomKind,
  type ModeContractInputId,
} from "~/lib/workshop/model-mode-contract";

/** 尺寸来源指着的那张图被删掉时同步清掉声明（不留悬空引用）；没删就不带这一格。 */
function clearedSizeSourcePatch(
  inputs: ReadonlyArray<string>,
  sizeSource: ModeContract["sizeSource"],
): { sizeSource?: ModeContract["sizeSource"] } {
  return sizeSource !== undefined && !sizeSourceAvailableIn(inputs, sizeSource)
    ? { sizeSource: undefined }
    : {};
}

export function useModeContractDraftInputs(args: {
  draft: ModeContract | null;
  setDraft: Dispatch<SetStateAction<ModeContract | null>>;
  setSaved: Dispatch<SetStateAction<boolean>>;
}) {
  const { draft, setDraft, setSaved } = args;

  const appendInput = useCallback(
    (id: ModeContractInputId) => {
      setDraft((prev) =>
        prev && !prev.inputs.includes(id) ? { ...prev, inputs: [...prev.inputs, id] } : prev,
      );
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  const removeInput = useCallback(
    (id: ModeContractInputId) => {
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        /* 至少保留一个输入口：服务端 schema 对 `inputs` 有 min(1)，
         * 删到空会进一个怎么都存不下来的死状态 —— 在源头拦住。 */
        if (prev.inputs.length <= 1) {
          return prev;
        }
        const inputs = prev.inputs.filter((x) => x !== id);
        return {
          ...prev,
          inputs,
          /* 自定义口没删定义会留下一个不在清单里的幽灵口（没有入口能再加回来）。 */
          ...(prev.customInputs
            ? { customInputs: prev.customInputs.filter((def) => def.id !== id) }
            : {}),
          /* 口都没了，它的「必备」也跟着消失 —— 否则判据永远为真。 */
          required: requiredInputsFor({ inputs, required: prev.required }),
          ...clearedSizeSourcePatch(inputs, prev.sizeSource),
        };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  /* 调序只动 `inputs` 的顺序（数组下标即界面序号）；越界时纯函数返回原数组。 */
  const moveInput = useCallback(
    (id: ModeContractInputId, delta: number) => {
      setDraft((prev) =>
        prev ? { ...prev, inputs: moveContractInput(prev.inputs, id, delta) } : prev,
      );
      setSaved(false);
    },
    [setDraft, setSaved],
  );
  const moveInputTo = useCallback(
    (id: ModeContractInputId, targetIndex: number) => {
      setDraft((prev) =>
        prev ? { ...prev, inputs: moveContractInputTo(prev.inputs, id, targetIndex) } : prev,
      );
      setSaved(false);
    },
    [setDraft, setSaved],
  );
  const removeInputs = useCallback(
    (ids: ReadonlyArray<ModeContractInputId>) => {
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        const selected = new Set(ids);
        const inputs = prev.inputs.filter((id) => !selected.has(id));
        if (inputs.length === 0) {
          return prev;
        }
        return {
          ...prev,
          inputs,
          ...(prev.customInputs
            ? { customInputs: prev.customInputs.filter((def) => !selected.has(def.id)) }
            : {}),
          required: requiredInputsFor({ inputs, required: prev.required }),
          ...clearedSizeSourcePatch(inputs, prev.sizeSource),
        };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );
  const setInputsRequired = useCallback(
    (ids: ReadonlyArray<ModeContractInputId>, required: boolean) => {
      setDraft((prev) => (prev ? setContractInputsRequired(prev, ids, required) : prev));
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  /* 自定义口：id 由系统生成，名字单独存在 `customInputs` 里，其余一律按 id 走。 */
  const addCustomInput = useCallback(
    (label: string, kind: ModeContractCustomKind, config?: ModeContractCustomConfig) => {
      const trimmed = label.trim();
      if (!trimmed) {
        return;
      }
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        if (isContractInputLabelTaken(trimmed, prev.inputs, prev.customInputs ?? [])) {
          return prev;
        }
        const id = nextCustomInputId(prev.inputs, kind);
        return {
          ...prev,
          inputs: [...prev.inputs, id],
          customInputs: [...(prev.customInputs ?? []), { config, id, label: trimmed, kind }],
        };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  const renameCustomInput = useCallback(
    (id: ModeContractInputId, label: string) => {
      const trimmed = label.trim();
      if (!trimmed) {
        return;
      }
      setDraft((prev) => {
        if (!prev?.customInputs) {
          return prev;
        }
        if (isContractInputLabelTaken(trimmed, prev.inputs, prev.customInputs, id)) {
          return prev;
        }
        return {
          ...prev,
          customInputs: prev.customInputs.map((def) =>
            def.id === id ? { ...def, label: trimmed } : def,
          ),
        };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  /** 该模式下生效的必备口（配过用配过的，没配过回落内置默认）。 */
  const effectiveRequired = useMemo(
    () => (draft ? requiredInputsFor({ inputs: draft.inputs, required: draft.required }) : []),
    [draft],
  );

  const isRequired = useCallback(
    (id: ModeContractInputId) => effectiveRequired.includes(id),
    [effectiveRequired],
  );
  const toggleRequired = useCallback(
    (id: ModeContractInputId) => {
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        /* 第一次改动先把生效值固化成实数组，否则默认值会把「取消勾选」立刻复活。 */
        const current = requiredInputsFor({
          inputs: prev.inputs,
          required: prev.required,
        });
        const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
        const nextIds = new Set<string>(next);
        return {
          ...prev,
          required: prev.inputs.filter((x) => nextIds.has(x)),
        };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );

  return {
    addCustomInput,
    appendInput,
    hasAnyRequired: effectiveRequired.length > 0,
    isRequired,
    moveInput,
    moveInputTo,
    nextReferenceImageId: draft ? nextReferenceImageId(draft.inputs) : null,
    removeInput,
    removeInputs,
    renameCustomInput,
    setInputsRequired,
    toggleRequired,
  };
}
