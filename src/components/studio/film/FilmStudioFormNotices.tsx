"use client";
/* 影片工坊右栏表单底部的错误与依赖提示（错误条 + ffmpeg 警告）。 */
import { Button } from "~/components/ui/button";
import type { FilmStudioController } from "../hooks/use-film-studio.ts";

type FilmStudioFormNoticesProps = {
  c: Pick<FilmStudioController, "ffmpegAvailable" | "film" | "recompose">;
};

export const FilmStudioFormNotices = ({ c }: FilmStudioFormNoticesProps) => {
  const filmError = c.film?.error ?? null;
  const canRecompose =
    c.film?.status === "FAILED" && c.film.shots.some((shot) => shot.status === "SUCCEEDED");
  return (
    <>
      {filmError !== null && filmError !== "" && (
        <div className="border-destructive/30 bg-destructive/10 text-destructive text-2xs rounded-lg border px-3 py-2 leading-relaxed">
          {filmError}
          {canRecompose && (
            <Button
              className="ml-2 text-inherit underline hover:no-underline"
              onClick={() => {
                void c.recompose();
              }}
              size="xs"
              variant="link"
            >
              重新合成
            </Button>
          )}
        </div>
      )}
      {!c.ffmpegAvailable && (
        <p className="border-warning/30 bg-warning/10 text-warning-strong text-2xs rounded-lg border px-3 py-2 leading-relaxed">
          未检测到 ffmpeg，逐镜视频仍可生成，但无法自动拼接成片。
        </p>
      )}
    </>
  );
};
