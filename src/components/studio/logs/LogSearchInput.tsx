"use client";

/** 执行日志筛选栏共用的搜索框：关键词过滤输入 + 清空按钮。 */
import { Search } from "lucide-react";

import { textHandler } from "~/lib/form-props";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

export type LogSearchInputProps = {
  onChange: (value: string) => void;
  placeholder?: string;
  value: string;
};

export const LogSearchInput = ({
  onChange,
  placeholder = "搜索日志...",
  value,
}: LogSearchInputProps) => {
  return (
    <div className="relative flex w-52 min-w-28 shrink items-center">
      <Search
        aria-hidden
        className="text-ink-fainter pointer-events-none absolute left-2.5"
        size={14}
      />
      <Input
        aria-label="搜索日志"
        className="bg-canvas-deep text-ink-field placeholder:text-ink-fainter focus-visible:border-primary-500/40 h-8 rounded-lg border-transparent pr-7 pl-8 text-sm"
        onChange={textHandler(onChange)}
        placeholder={placeholder}
        type="text"
        value={value}
      />
      {value !== "" && (
        <Button
          aria-label="清空搜索"
          className="text-ink-muted hover:text-ink absolute right-2"
          onClick={() => {
            onChange("");
          }}
          size="icon-xs"
          variant="ghost"
        >
          ×
        </Button>
      )}
    </div>
  );
};
