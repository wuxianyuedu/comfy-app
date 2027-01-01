"use client";

/** MediaCompare —— 「原图 vs 生成结果」的对比视图（图像编辑回看的主入口形态）。
 *
 * 三档可切，对齐 ComfyUI 内置那条可拖竖线并补两档常用视角：
 *  · **分隔线**：同一画面叠两层，拖一条竖线（指针拖动 + 方向键微调）—— 看边缘与细节改动；
 *  · **并排**：左右各一张同尺寸对齐 —— 看整体构图；
 *  · **叠合**：结果盖在原图上按滑杆调不透明度 —— 看改色 / 风格类变化落在哪。
 *
 * 两侧都走 `MediaThumbnail`（失败兜底收在出口里，视图层不裸写 `<img>`，规范 16 §16.2.4.18）；
 * 滑杆走 `ui/slider`、下拉走 `ui/select-menu`。原图有多张候选时给一枚下拉，默认第一张 ——
 * 「原图算哪张」由调用方决定，这里只负责摆出来与切。 */

import { useCallback, useRef, useState } from "react";

import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { SelectMenu } from "~/components/ui/select-menu";
import { Slider } from "~/components/ui/slider";
import { clampInt } from "~/lib/clamp";
import { cn } from "~/lib/utils";

export type MediaCompareMode = "blend" | "side" | "split";

/** 一档的标签（唯一出处：用例与读者都按这里对字）。 */
const MODE_LABELS: Record<MediaCompareMode, string> = {
  split: "分隔线",
  side: "并排",
  blend: "叠合",
};

const MODE_ORDER: Array<MediaCompareMode> = ["split", "side", "blend"];

/** 方向键一步的宽度（百分点）：贴边缘对细节时 2% 比 10% 好用。 */
const KEY_STEP = 2;

export type MediaCompareProps = {
  /** 生成结果的地址。 */
  after: string;
  /** 原图候选（顺序即优先级，第一枚为默认）。只有一枚时不给下拉。 */
  before: Array<{ label: string; src: string }>;
  /** 叠合 / 分隔线那一档的盒子类（高度由落点给，缺省 h-80）。 */
  className?: string;
};

/** 画面左上 / 右上角的来源标签（同一种药丸，两处只差贴哪边）。 */
const CompareTag = ({ className, text }: { className: string; text: string }) => {
  return (
    <span
      className={cn(
        "bg-canvas-deep/85 text-ink-bright text-2xs absolute top-2 rounded px-1.5 py-0.5",
        className,
      )}
    >
      {text}
    </span>
  );
};

/** 并排档的一格：同尺寸盒子 + 左上角标签，两张图视觉上可比。 */
const ComparePane = ({ label, src }: { label: string; src: string }) => {
  return (
    <div className="border-border bg-canvas-deep relative h-64 overflow-hidden rounded-lg border">
      <MediaThumbnail alt={label} className="size-full object-contain" src={src} />
      <CompareTag className="left-2" text={label} />
    </div>
  );
};

export const MediaCompare = ({ after, before, className }: MediaCompareProps) => {
  const [mode, setMode] = useState<MediaCompareMode>("split");
  /* 一个比例两档共用：分隔线用它切左右，叠合用它当结果的不透明度。 */
  const [pct, setPct] = useState(50);
  const [sourceIndex, setSourceIndex] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const picked = before.at(Math.min(sourceIndex, before.length - 1)) ?? before[0];
  const original = picked?.src ?? "";

  const moveTo = useCallback((clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) {
      return;
    }
    setPct(clampInt(((clientX - rect.left) / rect.width) * 100, 0, 100));
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          aria-label="对比方式"
          className="bg-subtle flex items-center gap-0.5 rounded-lg p-0.5"
          role="radiogroup"
        >
          {MODE_ORDER.map((item) => (
            <Hint accessibleName key={item} label={MODE_LABELS[item]}>
              <SelectChip
                aria-label={MODE_LABELS[item]}
                className="text-2xs rounded-md px-2"
                onClick={() => {
                  setMode(item);
                }}
                selected={mode === item}
                shape="compact"
              >
                {MODE_LABELS[item]}
              </SelectChip>
            </Hint>
          ))}
        </div>
        {before.length > 1 && (
          <SelectMenu
            aria-label="选择原图"
            className="text-2xs"
            labels={Object.fromEntries(before.map((item, index) => [String(index), item.label]))}
            onChange={(value) => {
              setSourceIndex(Number(value));
            }}
            options={before.map((_item, index) => String(index))}
            value={String(sourceIndex)}
          />
        )}
      </div>

      {mode === "side" ? (
        <div className="grid grid-cols-2 gap-2">
          <ComparePane label="原图" src={original} />
          <ComparePane label="结果" src={after} />
        </div>
      ) : (
        <div
          className={cn(
            "border-border bg-canvas-deep relative h-80 w-full overflow-hidden rounded-lg border select-none",
            className,
          )}
          onPointerDown={(event) => {
            if (mode !== "split") {
              return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            moveTo(event.clientX);
          }}
          onPointerMove={(event) => {
            if (mode === "split" && event.buttons === 1) {
              moveTo(event.clientX);
            }
          }}
          ref={box}
        >
          <MediaThumbnail
            alt="原图"
            className="absolute inset-0 size-full object-contain"
            src={original}
          />
          <MediaThumbnail
            alt="生成结果"
            className="absolute inset-0 size-full object-contain"
            src={after}
            style={mode === "split" ? { clipPath: `inset(0 0 0 ${pct}%)` } : { opacity: pct / 100 }}
          />
          {mode === "split" ? (
            <>
              <span
                aria-hidden
                className="bg-primary absolute inset-y-0 w-0.5"
                style={{ left: `${pct}%` }}
              />
              <button
                aria-label="拖动对比分隔线"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={pct}
                className="bg-primary text-primary-foreground text-3xs absolute top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full tabular-nums"
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") {
                    setPct((prev) => clampInt(prev - KEY_STEP, 0, 100));
                  } else if (event.key === "ArrowRight") {
                    setPct((prev) => clampInt(prev + KEY_STEP, 0, 100));
                  } else {
                    return;
                  }
                  event.preventDefault();
                }}
                role="slider"
                type="button"
              >
                {pct}
              </button>
              <CompareTag className="left-2" text="原图" />
              <CompareTag className="right-2" text="结果" />
            </>
          ) : (
            <div className="absolute inset-x-2 bottom-2 flex items-center gap-2">
              <span className="text-ink-muted text-2xs shrink-0">结果叠合</span>
              <Slider
                aria-label="结果不透明度"
                max={100}
                min={0}
                onValueChange={(value: number | ReadonlyArray<number>) => {
                  /* 按 `typeof` 收而不是 `Array.isArray`：后者在「number | readonly number[]」
                   * 这一联合上会把分支塌成 `any[]`（TS 的已知行为），读数就成了不安全的了。 */
                  const next = typeof value === "number" ? value : value.at(0);
                  if (typeof next === "number") {
                    setPct(clampInt(next, 0, 100));
                  }
                }}
                step={1}
                value={[pct]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
