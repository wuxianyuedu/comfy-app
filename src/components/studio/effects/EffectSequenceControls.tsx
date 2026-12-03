"use client";

/** 特效库的序列帧参数控件（规范 17 §17.2 第③层：只渲染 + 上抛）。 */
import { FormField } from "~/components/ui/form-field";
import { SelectMenu } from "~/components/ui/select-menu";
import { Toggle } from "~/components/ui/toggle";

import {
  EFFECT_COLUMN_OPTIONS,
  EFFECT_FPS_OPTIONS,
  EFFECT_FRAME_OPTIONS,
  effectSequenceLabel,
  normalizeEffectSequence,
  type EffectSequenceParams,
} from "./effect-sequence";

export function EffectSequenceControls({
  onChange,
  params,
}: {
  onChange: (next: EffectSequenceParams) => void;
  params: Readonly<Record<string, string>>;
}) {
  const current = normalizeEffectSequence(params);
  const update = (patch: Partial<EffectSequenceParams>) => {
    onChange(normalizeEffectSequence({ ...current, ...patch }));
  };
  const labels = (options: ReadonlyArray<string>) => Object.fromEntries(options.map((v) => [v, v]));

  return (
    <div className="border-border bg-canvas/40 rounded-xl border p-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <FormField label="帧数">
          {(a11y) => (
            <SelectMenu
              {...a11y}
              fullWidth
              labels={labels(EFFECT_FRAME_OPTIONS)}
              onChange={(value) => {
                update({ frames: value });
              }}
              options={[...EFFECT_FRAME_OPTIONS]}
              value={current.frames}
            />
          )}
        </FormField>
        <FormField label="列数">
          {(a11y) => (
            <SelectMenu
              {...a11y}
              fullWidth
              labels={labels(EFFECT_COLUMN_OPTIONS)}
              onChange={(value) => {
                update({ columns: value });
              }}
              options={[...EFFECT_COLUMN_OPTIONS]}
              value={current.columns}
            />
          )}
        </FormField>
        <FormField label="FPS">
          {(a11y) => (
            <SelectMenu
              {...a11y}
              fullWidth
              labels={labels(EFFECT_FPS_OPTIONS)}
              onChange={(value) => {
                update({ fps: value });
              }}
              options={[...EFFECT_FPS_OPTIONS]}
              value={current.fps}
            />
          )}
        </FormField>
        <FormField label="循环">
          {(a11y) => (
            <Toggle
              {...a11y}
              onPressedChange={(pressed) => {
                update({ loop: String(pressed) });
              }}
              pressed={current.loop === "true"}
              variant="outline"
            >
              循环播放
            </Toggle>
          )}
        </FormField>
      </div>
      <p className="text-muted-foreground mt-2 text-xs" role="status">
        {effectSequenceLabel(current)}；帧数需整除列数，非法组合自动回退 4 列。
      </p>
    </div>
  );
}
