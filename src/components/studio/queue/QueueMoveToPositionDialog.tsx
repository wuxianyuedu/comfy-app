"use client";

/**
 * 「移到第几位」的输入弹窗（替换 `window.prompt`，ISSUE #6444 清账批）。
 *
 * 为什么不是 `window.prompt`：原生弹窗贴视口左上、忽略主题，且是**阻塞**对话框 ——
 * 内嵌浏览器（IAB）里未处置时整页卡住（同 `use-model-tags` / `ModelTagManager` 换掉
 * `confirm()` 的现场）。这里用 `ui/dialog` 走同一套焦点陷阱 / Esc 语义，输入用 `ui/input`。
 *
 * 只在**要问的时候**挂载（调用方 `? <…/> : null`）：输入值随卸载复位，不必再写
 * 「打开时把 state 置回 1」那种 effect。
 *
 * 校验口径与原来的 prompt 一致：只认 `>= 1` 的整数（「超过队列长度怎么办」留在动作侧 ——
 * 那是「怎么排队」的业务判据，不是这个输入框的事）。
 */
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { enterCommit } from "~/components/ui/use-enter-commit";

export type QueueMoveToPositionDialogProps = {
  onClose: () => void;
  /** 提交合法位置；调用方负责调动作与关窗。 */
  onSubmit: (position: number) => void;
  /** 这一行现在展示的名字（弹窗说明里点名）。 */
  rowLabel: string;
};

export const QueueMoveToPositionDialog = ({
  onClose,
  onSubmit,
  rowLabel,
}: QueueMoveToPositionDialogProps) => {
  const [raw, setRaw] = useState("1");
  const target = Number(raw.trim());
  const valid = Number.isInteger(target) && target >= 1;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>移到第几位？</DialogTitle>
          <DialogDescription>
            「{rowLabel}」将插到队列的第 N 位（1 为队首）。只对排队中的任务生效。
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-invalid={valid ? undefined : true}
          aria-label="目标位次"
          autoFocus
          inputMode="numeric"
          min={1}
          onChange={(event) => {
            setRaw(event.target.value);
          }}
          type="number"
          value={raw}
          {...enterCommit({
            onCommit: () => {
              if (valid) {
                onSubmit(target);
              }
            },
          })}
        />
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            取消
          </Button>
          <Button
            disabled={!valid}
            onClick={() => {
              onSubmit(target);
            }}
            type="button"
          >
            移到第 {valid ? target : "?"} 位
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
