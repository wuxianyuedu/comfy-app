"use client";

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";
import type { NewStyleDraft } from "./hooks/use-style-library";
import {
  STYLE_DIRECTION_OPTIONS,
  STYLE_PROMPT_PLACEHOLDER,
  STYLE_PURPOSE_OPTIONS,
  styleTagDefaults,
} from "./style-draft";

export const NewStyleForm = ({
  createError,
  creating,
  draft,
  onCancel,
  onChange,
  onSubmit,
}: {
  createError: string;
  creating: boolean;
  draft: NewStyleDraft;
  onCancel: () => void;
  onChange: (patch: Partial<NewStyleDraft>) => void;
  onSubmit: () => void;
}) => {
  /* 两步（相关记录）：第一步只问用途与风格方向；标识由系统派生，用户不再手填。 */
  const [step, setStep] = useState<"meta" | "detail">("meta");
  const metaStep = step === "meta";
  return (
    <div className="border-border bg-subtle/40 mt-3 flex flex-col gap-2 rounded-xl border p-3">
      <p className="text-sm font-medium">新建画风（写进画风库，所有页面共享）</p>
      {metaStep ? (
        <>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">这个画风用在哪儿</p>
            <div aria-label="画风用途" className="flex flex-wrap gap-1.5" role="radiogroup">
              {STYLE_PURPOSE_OPTIONS.map((option) => (
                <SelectChip
                  key={option.value}
                  onClick={() => {
                    onChange({ purpose: option.value });
                  }}
                  selected={draft.purpose === option.value}
                  shape="pill"
                >
                  <span>{option.label}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">风格方向</p>
            <div aria-label="风格方向" className="flex flex-wrap gap-1.5" role="radiogroup">
              {STYLE_DIRECTION_OPTIONS.map((option) => (
                <SelectChip
                  key={option.value}
                  onClick={() => {
                    onChange({ direction: option.value });
                  }}
                  selected={draft.direction === option.value}
                  shape="pill"
                >
                  <span>{option.label}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                /* 进入第二步时把元信息落到标签默认值（用户可改）。 */
                if (draft.tags.trim() === "") {
                  onChange({ tags: styleTagDefaults(draft.purpose, draft.direction) });
                }
                setStep("detail");
              }}
              size="sm"
            >
              下一步：填写细节
            </Button>
            <Button onClick={onCancel} size="sm" variant="outline">
              取消
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button
            className="text-ink-fainter self-start"
            onClick={() => {
              setStep("meta");
            }}
            size="xs"
            variant="ghost"
          >
            ← 上一步
          </Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label="画风名字">
              {(a11y) => (
                <Input
                  {...a11y}
                  onChange={(event) => {
                    onChange({ name: event.target.value });
                  }}
                  placeholder="如：水彩童书风"
                  value={draft.name}
                />
              )}
            </FormField>
            <FormField label="画风说明">
              {(a11y) => (
                <Input
                  {...a11y}
                  onChange={(event) => {
                    onChange({ description: event.target.value });
                  }}
                  placeholder="一句话说明这种画风"
                  value={draft.description}
                />
              )}
            </FormField>
          </div>
          <FormField label="画风提示词描述">
            {(a11y) => (
              <Textarea
                {...a11y}
                onChange={(event) => {
                  onChange({ promptTemplate: event.target.value });
                }}
                placeholder={STYLE_PROMPT_PLACEHOLDER[draft.direction]}
                rows={3}
                value={draft.promptTemplate}
              />
            )}
          </FormField>
          <FormField label="画风负向词">
            {(a11y) => (
              <Input
                {...a11y}
                onChange={(event) => {
                  onChange({ negativePrompt: event.target.value });
                }}
                placeholder="选填：这种画风要排除的词"
                value={draft.negativePrompt}
              />
            )}
          </FormField>
          <FormField label="画风标签">
            {(a11y) => (
              <Input
                {...a11y}
                onChange={(event) => {
                  onChange({ tags: event.target.value });
                }}
                placeholder="选填：逗号分隔，便于搜索"
                value={draft.tags}
              />
            )}
          </FormField>
          <p className="text-ink-fainter text-2xs">
            画风标识由「用途 + 名字」自动生成，可在画风列表里按名字搜索。
          </p>
          {createError !== "" && <p className="text-destructive text-xs">{createError}</p>}
          <div className="flex gap-2">
            <Button
              disabled={creating}
              onClick={() => {
                onSubmit();
              }}
              size="sm"
            >
              保存画风
            </Button>
            <Button
              onClick={() => {
                onCancel();
              }}
              size="sm"
              variant="outline"
            >
              取消
            </Button>
          </div>
        </>
      )}
    </div>
  );
};
