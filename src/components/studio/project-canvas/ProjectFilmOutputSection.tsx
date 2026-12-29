"use client";

/* 项目设置「成片规格」区（展示件）：比例 / 清晰度 / 输出帧率三个下拉。
 * 缺省为 16:9 1080p / 24 fps；逐镜仍按 16 fps 生成，合成时按输出帧率做帧保持。 */
import { fireAndForget } from "~/lib/async/async-action";
import { Checkbox } from "~/components/ui/checkbox";
import { FieldLabel } from "~/components/ui/field";
import { SelectMenu } from "~/components/ui/select-menu";
import { filmOutputToSizeSpec } from "~/lib/film/film-output";
import { SIZE_RATIO_PRESETS, sizeSpecDims } from "~/lib/media/size-presets";
import type { useProjectFilmOutput } from "./hooks/use-project-film-output";

type SectionState = ReturnType<typeof useProjectFilmOutput>;

const RATIO_OPTIONS = SIZE_RATIO_PRESETS.map((preset) => preset.label);
const CLARITY_OPTIONS = ["1080p", "1k", "2k", "4k"] as const;
const CLARITY_LABELS: Record<string, string> = {
  "1080p": "1080p（1920×1080 母版）",
  "1k": "720p（1280×720）",
  "2k": "2k（2560×1440）",
  "4k": "4k（3840×2160）",
};
const FPS_OPTIONS = ["24", "25", "30", "60"] as const;

function withCurrent(
  base: ReadonlyArray<string>,
  current: string,
  knownLabels?: Record<string, string>,
): { labels?: Record<string, string> | undefined; options: Array<string> } {
  const options = [...base];
  let labels = knownLabels;
  if (!options.includes(current)) {
    options.push(current);
    labels = { ...knownLabels, [current]: knownLabels?.[current] ?? current };
  }
  return { labels, options };
}

const Row = ({
  disabled,
  hint,
  label,
  labels,
  onChange,
  options,
  value,
}: {
  disabled: boolean;
  hint: string;
  label: string;
  labels?: Record<string, string> | undefined;
  onChange: (value: string) => void;
  options: ReadonlyArray<string>;
  value: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <div className="text-ink-bright text-xs font-medium">{label}</div>
    <SelectMenu
      aria-label={label}
      disabled={disabled}
      fullWidth
      {...(labels === undefined ? {} : { labels })}
      onChange={onChange}
      options={options}
      value={value}
    />
    <div className="text-ink-muted text-2xs">{hint}</div>
  </div>
);

export const ProjectFilmOutputSection = ({ state }: { state: SectionState }) => {
  const { output } = state;
  const dims = sizeSpecDims(filmOutputToSizeSpec(output), "video");
  const ratio = withCurrent(RATIO_OPTIONS, output.ratio);
  const clarity = withCurrent(CLARITY_OPTIONS, output.clarity, CLARITY_LABELS);
  const fps = withCurrent(FPS_OPTIONS, String(output.fps));
  const runSave = (patch: Partial<typeof output>) => {
    fireAndForget(state.save(patch), () => undefined);
  };

  return (
    <div className="mb-5">
      <h3 className="text-ink-soft text-2xs px-1 font-semibold tracking-wider uppercase">
        成片规格
      </h3>
      <p className="text-ink-muted mb-3 px-1 text-xs leading-relaxed">
        建片与自主 run 缺省取这里的规格；当前输出 {dims.width}×{dims.height} · {output.fps}{" "}
        fps。逐镜视频仍按 16 fps 生成，合成时按输出帧率做帧保持。
      </p>
      {state.error !== null && (
        <div className="text-destructive mb-2 px-1 text-xs" role="alert">
          {state.error}
        </div>
      )}
      {state.isLoading ? (
        <div className="text-ink-muted px-1 text-xs">读取项目成片规格…</div>
      ) : (
        <div className="flex flex-col gap-4">
          <Row
            disabled={state.saving}
            hint="竖屏漫剧选 9:16 竖屏：逐镜按该画幅生成，成片不加黑边。"
            label="成片比例"
            labels={ratio.labels}
            onChange={(value) => {
              runSave({ ratio: value });
            }}
            options={ratio.options}
            value={output.ratio}
          />
          <Row
            disabled={state.saving}
            hint="1080p 为母版默认档；更高清晰度由生成侧与放大流程决定。"
            label="清晰度"
            labels={clarity.labels}
            onChange={(value) => {
              runSave({ clarity: value });
            }}
            options={clarity.options}
            value={output.clarity}
          />
          <Row
            disabled={state.saving}
            hint="默认 24 fps 时间轴；需要运动插帧时由 CLI / MCP 显式开启。"
            label="输出帧率"
            labels={fps.labels}
            onChange={(value) => {
              runSave({ fps: Number(value) });
            }}
            options={fps.options}
            value={String(output.fps)}
          />
          <div className="flex flex-col gap-1.5">
            <FieldLabel className="text-ink-bright flex cursor-pointer items-center gap-2 text-xs font-medium select-none">
              <Checkbox
                checked={output.upscaleToTarget === true}
                className="accent-primary size-3.5 cursor-pointer"
                disabled={state.saving}
                onCheckedChange={(checked) => {
                  runSave({ upscaleToTarget: checked === true });
                }}
              />
              交付前放大到目标分辨率
            </FieldLabel>
            <div className="text-ink-muted text-2xs">
              勾选后合成阶段按 lanczos 放大到当前规格 {dims.width}×{dims.height}
              ；交付自检核对的成片分辨率即该目标值。
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
