"use client";

// ── 模式中文展示名就地编辑（模式码保持稳定）───────────────────────────
// 失焦或回车即改名，走 controller.renameMode（当前模式经草稿自动保存，
// 其余模式经整表保存链）；两种保存形式都读同一份 label。

import { useRef, useState, type FormEvent } from "react";

import { Input } from "~/components/ui/input";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";

export const ModeNameField = ({
  label,
  mode,
  onRename,
}: {
  label: string;
  mode: string;
  onRename: (mode: string, label: string) => void;
}) => {
  const [value, setValue] = useState(label);
  /* 中文 IME 组字期间按 Enter 是候选词确认，不是提交（规范 16 §16.2.4.57）。 */
  const composingRef = useRef(false);
  const commit = () => {
    const trimmed = value.trim();
    if (trimmed === "") {
      setValue(label);
      return;
    }
    if (trimmed !== label) {
      onRename(mode, trimmed);
    }
  };

  return (
    <form
      className="flex min-w-0 flex-wrap items-center gap-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!composingRef.current) {
          commit();
        }
      }}
      {...simpleKeyHandler(
        ["Escape"],
        () => {
          setValue(label);
        },
        { preventDefault: false },
      )}
    >
      <Input
        aria-label="模式名称"
        className="h-8 w-44 text-base font-semibold"
        onBlur={commit}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        value={value}
      />
      <span className="text-ink-muted/70 text-2xs font-mono">{mode}</span>
    </form>
  );
};
