"use client";
/* 影片工坊右栏的 BGM 选曲区：曲库选择 / 上传 / 音量 / 淡入淡出 / 循环。 */
import { numberHandler } from "~/lib/form-props";
import { fixed } from "~/lib/number-format";
import { BGM_PRESETS, type BgmTrackInfo } from "~/lib/film/bgm-library";

import { Checkbox } from "~/components/ui/checkbox";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import type { FilmStudioController } from "../hooks/use-film-studio.ts";

type FilmStudioBgmSectionProps = {
  c: Pick<
    FilmStudioController,
    | "bgmFadeIn"
    | "bgmFadeOut"
    | "bgmLoop"
    | "bgmName"
    | "bgmTracks"
    | "bgmVolume"
    | "setBgmFadeIn"
    | "setBgmFadeOut"
    | "setBgmLoop"
    | "setBgmName"
    | "setBgmVolume"
    | "uploadBgmFile"
  >;
};

function trackLabel(track: BgmTrackInfo): string {
  const duration =
    track.durationSec === null ? "时长未量到" : `${fixed(track.durationSec, 1) ?? "0"}s`;
  return `${track.label}（${track.tags.join(" · ")} · ${duration}）`;
}

function labelsOf(
  tracks: ReadonlyArray<BgmTrackInfo>,
  current: string | null,
): Record<string, string> {
  const labels: Record<string, string> = { __none__: "无配乐" };
  for (const track of tracks) {
    labels[track.ref] = trackLabel(track);
  }
  if (current !== null && current !== "" && !labels[current]) {
    labels[current] = `${current}（当前曲库找不到，仍保留原选择）`;
  }
  return labels;
}

function optionsOf(tracks: ReadonlyArray<BgmTrackInfo>, current: string | null): Array<string> {
  const options = ["__none__", ...tracks.map((track) => track.ref)];
  if (current !== null && current !== "" && !options.includes(current)) {
    options.push(current);
  }
  return options;
}

export const FilmStudioBgmSection = ({ c }: FilmStudioBgmSectionProps) => {
  const selected = c.bgmTracks.find((track) => track.ref === c.bgmName) ?? null;
  const loopPoint =
    selected === null
      ? null
      : `循环点 ${selected.loopStartSec}s → ${selected.loopEndSec === null ? "曲末" : `${fixed(selected.loopEndSec, 1) ?? "0"}s`}`;
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-ink-faint text-2xs block">背景音乐（曲库）</span>
      <SelectMenu
        aria-label="背景音乐曲库"
        fullWidth
        labels={labelsOf(c.bgmTracks, c.bgmName)}
        onChange={(value) => {
          c.setBgmName(value === "__none__" ? null : value);
        }}
        options={optionsOf(c.bgmTracks, c.bgmName)}
        placeholder={BGM_PRESETS.length > 0 ? "选择曲目或程序化配乐…" : "曲库为空"}
        value={c.bgmName ?? "__none__"}
      />
      {selected !== null && (
        <span className="text-ink-fainter text-2xs block leading-relaxed">
          {selected.description ?? selected.label} · {selected.tags.join(" · ")} · {loopPoint}
        </span>
      )}
      <input
        accept="audio/*"
        aria-label="上传背景音乐"
        className="text-ink-fainter hover:text-primary-strong file:bg-subtle file:text-ink-field text-2xs file:text-2xs w-full file:mr-2 file:rounded-lg file:border-0 file:px-3 file:py-1.5"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            void c.uploadBgmFile(file);
          }
        }}
        type="file"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-ink-faint text-2xs">音量（0–2）</span>
          <Input
            aria-label="背景音乐音量"
            className="bg-subtle h-7 px-2 font-mono text-xs"
            max={2}
            min={0}
            onChange={numberHandler(c.setBgmVolume, c.bgmVolume)}
            step={0.05}
            type="number"
            value={c.bgmVolume}
          />
        </label>
        <FieldLabel className="border-border bg-canvas/60 mt-4 flex cursor-pointer items-center justify-between rounded-lg border px-2 py-1.5">
          <span className="text-ink-field text-2xs">循环</span>
          <Checkbox
            checked={c.bgmLoop}
            onCheckedChange={(checked) => {
              c.setBgmLoop(checked === true);
            }}
          />
        </FieldLabel>
        <label className="flex flex-col gap-1">
          <span className="text-ink-faint text-2xs">淡入（秒）</span>
          <Input
            aria-label="背景音乐淡入（秒）"
            className="bg-subtle h-7 px-2 font-mono text-xs"
            max={30}
            min={0}
            onChange={numberHandler(c.setBgmFadeIn, c.bgmFadeIn)}
            step={0.1}
            type="number"
            value={c.bgmFadeIn}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-faint text-2xs">淡出（秒）</span>
          <Input
            aria-label="背景音乐淡出（秒）"
            className="bg-subtle h-7 px-2 font-mono text-xs"
            max={30}
            min={0}
            onChange={numberHandler(c.setBgmFadeOut, c.bgmFadeOut)}
            step={0.1}
            type="number"
            value={c.bgmFadeOut}
          />
        </label>
      </div>
    </div>
  );
};
