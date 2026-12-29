"use client";

// ── 「模式契约」编辑器的尺寸来源设置（从 use-mode-contract-editor 拆出）────────
// 单独成 hook 有两个理由：① 与输入口清单的编辑动作分居（那是 `-draft-inputs` 的事）；
// ② 让 `useModeContractDraftInputs` 的函数长度留在视图热点上限之内（≤200 行）。
import { useCallback, type Dispatch, type SetStateAction } from "react";

import { sizeSourceAvailableIn, type SizeSource } from "~/lib/workflow/workflow-size-source";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";

export function useModeContractSizeSource(args: {
  setDraft: Dispatch<SetStateAction<ModeContract | null>>;
  setSaved: Dispatch<SetStateAction<boolean>>;
}): { setSizeSource: (source: SizeSource | null) => void } {
  const { setDraft, setSaved } = args;
  /* 尺寸来源（模式级默认）：null = 清掉声明（尺寸口由外部传入）。只接受本契约里
   *  实际存在的图片口 —— 选项清单与写入判据同一份（`sizeSourceAvailableIn`）。 */
  const setSizeSource = useCallback(
    (source: SizeSource | null) => {
      setDraft((prev) => {
        if (!prev) {
          return prev;
        }
        if (source === null || !sizeSourceAvailableIn(prev.inputs, source)) {
          return { ...prev, sizeSource: undefined };
        }
        return { ...prev, sizeSource: source };
      });
      setSaved(false);
    },
    [setDraft, setSaved],
  );
  return { setSizeSource };
}
