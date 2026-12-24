"use client";
/* 影片工坊右栏的「字幕」页签：校对每条字幕的文本 / 起止时间与样式。
 * 所有取数与保存经控制器走 hook，视图只渲染与上抛事件。 */
import { numberHandler, textHandler } from "~/lib/form-props";
import { SUBTITLE_STYLE_PRESETS, subtitleStylePreset } from "~/lib/film/subtitles";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import { Textarea } from "~/components/ui/textarea";
import type { FilmStudioController } from "../hooks/use-film-studio.ts";

type FilmStudioSubtitlePanelProps = {
  c: Pick<
    FilmStudioController,
    | "addSubtitleItem"
    | "film"
    | "recomposeSubtitles"
    | "realignSubtitles"
    | "removeSubtitleItem"
    | "saveSubtitles"
    | "setSubtitleStyleId"
    | "subtitleItems"
    | "subtitleStyleId"
    | "subtitlesLoading"
    | "subtitlesSaved"
    | "subtitlesSaving"
    | "updateSubtitleItem"
  >;
};

const styleLabels = Object.fromEntries(
  SUBTITLE_STYLE_PRESETS.map((preset) => [preset.id, preset.label]),
);

export const FilmStudioSubtitlePanel = ({ c }: FilmStudioSubtitlePanelProps) => {
  const noFilm = c.film === null;
  const busy = c.subtitlesLoading || c.subtitlesSaving;
  const preset = subtitleStylePreset(c.subtitleStyleId);
  const burnError = c.film?.subtitleBurnError ?? null;
  const burnFailed = burnError !== null && burnError !== "";
  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-ink-fainter bg-canvas/60 border-border text-2xs rounded-lg border px-3 py-2 leading-relaxed">
        字幕只来自台词；没有台词不会回退场景标题或提示词。修改后可保存，并只重跑字幕烧录段。
      </p>

      {burnFailed && (
        <div
          className="border-destructive/30 bg-destructive/10 text-destructive text-2xs rounded-lg border px-3 py-2 leading-relaxed"
          role="alert"
        >
          字幕未烧录：{burnError}
        </div>
      )}

      <div>
        <span className="text-ink-faint text-2xs mb-1.5 block">字幕样式</span>
        <SelectMenu
          aria-label="字幕样式"
          fullWidth
          labels={styleLabels}
          onChange={c.setSubtitleStyleId}
          options={SUBTITLE_STYLE_PRESETS.map((item) => item.id)}
          value={preset.id}
        />
        <span className="text-ink-fainter text-2xs mt-1 block">
          {preset.vertical ? "竖排字形（右列对齐，安全边距内）" : "描边字幕（底部安全区）"}
        </span>
      </div>

      {c.subtitleItems.length === 0 ? (
        <p className="text-ink-fainter text-2xs border-border rounded-lg border border-dashed px-3 py-3 text-center">
          {c.subtitlesLoading ? "正在读取字幕…" : "暂无字幕：镜头还没有台词。"}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {c.subtitleItems.map((item, index) => (
            <div
              className="border-border bg-canvas/50 flex flex-col gap-1.5 rounded-lg border p-2"
              key={`${String(index)}-${String(item.start)}`}
            >
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label={`字幕 ${index + 1} 开始（秒）`}
                  className="bg-subtle h-7 px-1.5 font-mono text-xs"
                  min={0}
                  onChange={numberHandler((start) => {
                    c.updateSubtitleItem(index, { start });
                  }, item.start)}
                  step={0.01}
                  type="number"
                  value={item.start}
                />
                <span className="text-ink-fainter text-2xs">→</span>
                <Input
                  aria-label={`字幕 ${index + 1} 结束（秒）`}
                  className="bg-subtle h-7 px-1.5 font-mono text-xs"
                  min={0}
                  onChange={numberHandler((end) => {
                    c.updateSubtitleItem(index, { end });
                  }, item.end)}
                  step={0.01}
                  type="number"
                  value={item.end}
                />
                <Hint label={`删除字幕 ${index + 1}`}>
                  <Button
                    aria-label={`删除字幕 ${index + 1}`}
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      c.removeSubtitleItem(index);
                    }}
                    size="xs"
                    variant="outline"
                  >
                    删
                  </Button>
                </Hint>
              </div>
              <Textarea
                aria-label={`字幕 ${index + 1} 文本`}
                className="border-border bg-subtle text-ink-field min-h-14 resize-none rounded-lg text-xs leading-relaxed"
                onChange={textHandler((text) => {
                  c.updateSubtitleItem(index, { text });
                })}
                rows={2}
                value={item.text}
              />
            </div>
          ))}
        </div>
      )}

      <Button
        className="w-full text-xs"
        disabled={noFilm}
        onClick={c.addSubtitleItem}
        size="sm"
        variant="outline"
      >
        新增字幕
      </Button>

      <div className="flex flex-wrap gap-2">
        <Button
          className="text-xs"
          disabled={noFilm || busy}
          onClick={() => {
            void c.realignSubtitles();
          }}
          size="sm"
          variant="outline"
        >
          按配音对齐
        </Button>
        <Button
          className="text-xs"
          disabled={noFilm || busy}
          onClick={() => {
            void c.saveSubtitles();
          }}
          size="sm"
          variant="outline"
        >
          保存字幕
        </Button>
        <Button
          className="text-xs"
          disabled={noFilm || busy}
          onClick={() => {
            void c.recomposeSubtitles();
          }}
          size="sm"
          variant="primary"
        >
          重新烧录字幕
        </Button>
      </div>
      <span className="text-ink-fainter text-2xs">
        {c.subtitlesSaved ? "当前字幕已保存" : "有未保存修改"}
      </span>
      <p className="text-ink-fainter text-2xs leading-relaxed">
        保存后点「重新烧录字幕」只重跑字幕烧录段，不重新编码镜头。
      </p>
    </div>
  );
};
