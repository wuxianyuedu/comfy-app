"use client";

// ── 「新增模式」就地表单：模式码 + 中文展示名 + 类别 ─────────────────────
// 提交后走 controller.addMode（与草稿自动保存共用串行链），成功后左栏即刻出现
// 该模式并选中；模式码保持稳定，界面上展示的是可改的中文名。

import { useState, type FormEvent } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import type { WorkflowCategory } from "~/lib/workflow/workflow-types";

import type { NewModeArgs } from "../hooks/use-mode-contract-modes";

const CATEGORY_OPTIONS: ReadonlyArray<{ label: string; value: WorkflowCategory }> = [
  { label: "图像", value: "image" },
  { label: "视频", value: "video" },
  { label: "音频", value: "audio" },
];

export const ModeContractCreateForm = ({
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (args: NewModeArgs) => Promise<boolean>;
}) => {
  const [mode, setMode] = useState("");
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState<WorkflowCategory>("image");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void onSubmit({ category, label, mode }).then((ok) => {
      if (ok) {
        setMode("");
        setLabel("");
        setCategory("image");
      }
    });
  };

  return (
    <form
      aria-label="新增模式"
      className="border-border-subtle bg-surface-1 mb-3 flex flex-col gap-2 rounded-lg border p-2.5"
      onSubmit={submit}
    >
      <div className="flex flex-col gap-1.5">
        <Input
          aria-label="新模式码"
          onChange={(event) => {
            setMode(event.target.value);
          }}
          placeholder="模式码（如 X2I）"
          value={mode}
        />
        <Input
          aria-label="新模式名称"
          onChange={(event) => {
            setLabel(event.target.value);
          }}
          placeholder="中文展示名（如 自定义生图）"
          value={label}
        />
        <NativeSelect
          aria-label="新模式类别"
          className="w-full"
          onChange={(event) => {
            const picked = CATEGORY_OPTIONS.find((option) => option.value === event.target.value);
            if (picked) {
              setCategory(picked.value);
            }
          }}
          size="sm"
          value={category}
        >
          {CATEGORY_OPTIONS.map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {error !== null && (
        <p aria-live="assertive" className="text-danger-strong text-xs" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button aria-label="确认新增模式" disabled={busy} size="sm" type="submit">
          {busy ? "保存中…" : "确认新增"}
        </Button>
        <Button
          aria-label="取消新增模式"
          onClick={onCancel}
          size="sm"
          type="button"
          variant="outline"
        >
          取消
        </Button>
      </div>
    </form>
  );
};
