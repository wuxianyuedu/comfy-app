"use client";

// 跨镜五锚分区内容体（ISSUE #5329）：光照 / 服装 / 时段 / 地理 / 音床逐字复制，
// 相邻镜不一致给只读提示；可从上一镜一键复制。纯展示 + 回调上抛。

import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Field, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import {
  ANCHOR_LABELS,
  CONTINUITY_ANCHORS,
  normalizeAnchors,
  type ContinuityAnchorKey,
  type ShotAnchors,
} from "~/lib/workshop/segments";

export type ShotAnchorsSectionProps = {
  /** 全表镜头（取上一镜锚点供一键复制、做相邻核对）。 */
  allShots: ReadonlyArray<{ anchors?: unknown }>;
  /** 当前镜五锚。 */
  anchors: ShotAnchors;
  /** 当前镜在 allShots 里的下标。 */
  index: number;
  /** 写回 shot.anchors。 */
  onChange: (anchors: ShotAnchors) => void;
};

export const ShotAnchorsSection = ({
  allShots,
  anchors,
  index,
  onChange,
}: ShotAnchorsSectionProps) => {
  const normalized = normalizeAnchors(anchors);
  const previous = index > 0 ? normalizeAnchors(allShots[index - 1]?.anchors) : null;
  const canCopy =
    previous !== null && CONTINUITY_ANCHORS.some((key) => previous[key] !== undefined);

  const setKey = (key: ContinuityAnchorKey, value: string) => {
    const next = { ...normalized };
    if (value.trim() === "") {
      Reflect.deleteProperty(next, key);
    } else {
      next[key] = value;
    }
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-soft text-2xs leading-relaxed">
        五锚须逐字复制：相邻镜同一锚不同，成片合成前会提示漂移。留空的锚不参与核对。
      </p>
      {canCopy && (
        <Button
          className="h-auto self-start rounded-lg px-3 py-1.5"
          onClick={() => {
            onChange({ ...normalized, ...previous });
          }}
          size="xs"
          variant="secondary"
        >
          从上一镜复制五锚
        </Button>
      )}
      {CONTINUITY_ANCHORS.map((key) => {
        const value = normalized[key] ?? "";
        const prevValue = previous?.[key];
        const drift = prevValue !== undefined && value !== "" && prevValue !== value;
        return (
          <Field className="gap-1" key={key}>
            <FieldLabel className="text-ink-muted text-2xs" htmlFor={`anchor-${key}`}>
              {ANCHOR_LABELS[key]}
            </FieldLabel>
            <Input
              aria-label={ANCHOR_LABELS[key]}
              className="border-border bg-bg text-ink text-xs"
              id={`anchor-${key}`}
              onChange={(event) => {
                setKey(key, event.target.value);
              }}
              placeholder={`与上一镜一致：${prevValue ?? "逐字复制"}`}
              value={value}
            />
            {drift && (
              <Alert
                className="text-2xs block rounded-md border-transparent px-2 py-1"
                variant="warning"
              >
                与上一镜不一致（上一镜：{prevValue}）
              </Alert>
            )}
          </Field>
        );
      })}
    </div>
  );
};
