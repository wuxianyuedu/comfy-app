"use client";
/* 影片工坊右栏：镜头属性 / 字幕两个页签。镜头表单在 FilmStudioShotFields，
 * 字幕校对在 FilmStudioSubtitlePanel；本文件只做页签外壳。 */
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import type { FilmStudioController } from "../hooks/use-film-studio.ts";
import type { ShotListItem } from "./film-studio-config";
import { FilmStudioShotFields } from "./FilmStudioShotFields";
import { FilmStudioSubtitlePanel } from "./FilmStudioSubtitlePanel";

type FilmStudioPropertyPanelProps = {
  c: FilmStudioController;
  selectedShot: ShotListItem;
};

export const FilmStudioPropertyPanel = ({ c, selectedShot }: FilmStudioPropertyPanelProps) => {
  return (
    <aside
      aria-label="镜头属性"
      className="border-border-subtle bg-panel-deep flex w-70 shrink-0 flex-col border-l"
    >
      <div className="border-border-subtle flex h-11 items-center border-b px-4">
        <span className="text-ink-field text-sm font-semibold">镜头属性</span>
      </div>
      <Tabs className="flex min-h-0 flex-1 flex-col gap-0" defaultValue="shot">
        <div className="border-border-subtle border-b px-4 py-2">
          <TabsList className="w-full" variant="line">
            <TabsTrigger value="shot">镜头</TabsTrigger>
            <TabsTrigger value="subtitles">字幕</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent className="min-h-0 flex-1 overflow-y-auto" value="shot">
          <FilmStudioShotFields c={c} selectedShot={selectedShot} />
        </TabsContent>
        <TabsContent className="min-h-0 flex-1 overflow-y-auto" value="subtitles">
          <FilmStudioSubtitlePanel c={c} />
        </TabsContent>
      </Tabs>
    </aside>
  );
};
