"use client";

// 行内改名输入：受控草稿，失焦提交；空名不提交并恢复原值，失败回滚并给出字段错误。

import { useEffect, useRef, useState } from "react";

import { errorText } from "~/lib/error-message";

export const InlineRenameInput = ({
  ariaLabel,
  className,
  onRename,
  value,
}: {
  ariaLabel: string;
  className: string;
  onRename: (next: string) => Promise<void> | void;
  value: string;
}) => {
  const [draft, setDraft] = useState(value);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) {
      setDraft(value);
    }
  }, [value]);

  const commit = async () => {
    const next = draft.trim();
    if (next === "") {
      setFieldError("名称不能为空");
      setDraft(value);
      return;
    }
    if (next === value.trim()) {
      setDraft(value);
      setFieldError(null);
      return;
    }
    setSaving(true);
    setFieldError(null);
    try {
      await onRename(next);
      setDraft(next);
    } catch (error) {
      /* catch-ignore: 失败原因展示在字段错误并回滚到服务端值 */
      setDraft(value);
      setFieldError(errorText(error, "重命名失败"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <input
        aria-invalid={fieldError === null ? undefined : true}
        aria-label={ariaLabel}
        className={className}
        disabled={saving}
        onBlur={() => {
          focused.current = false;
          void commit();
        }}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onFocus={() => {
          focused.current = true;
        }}
        value={draft}
      />
      {fieldError === null ? null : (
        <span className="text-destructive text-xs" role="alert">
          {fieldError}
        </span>
      )}
    </span>
  );
};
