"use client";

// 角色表演参考（ISSUE #5325）：角色卡上的视频类参考入口。
// AI run 会按 #5296 生成一段「开口/转头/眨眼/呼吸、无运镜」的短参照写进 performanceUrl；
// 这里让人在界面上看到、替换、清空它，并在逐镜生图时能看到本镜用的是哪段。
// 纯展示 + 回调上抛：不碰 IO / DB / 时钟；视频渲染走 MediaThumbnail 唯一出口。

import React from "react";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Input } from "~/components/ui/input";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import type { Character } from "~/lib/workshop/types";

export type CharacterPerformanceRefProps = {
  character: Character;
  /** 写回角色卡（父层的 update 会顺带重算提示词）。 */
  onUpdate: (id: string, patch: Partial<Character>) => void;
};

/** 分区内容体：与折叠壳分开，便于脱离 base-ui 的 hiddenUntilFound 单独测行为。 */
export const PerformanceRefBody = ({
  draftUrl,
  name,
  onClear,
  onDraftChange,
  onSet,
  url,
}: {
  draftUrl: string;
  name: string;
  onClear: () => void;
  onDraftChange: (value: string) => void;
  onSet: () => void;
  url: string;
}) => {
  const hasRef = url.trim() !== "";
  return (
    <>
      <p className="text-ink-soft text-2xs mb-2 leading-relaxed">
        一段短视频参照；AI run
        生成时会自动抽一张中段代表帧供逐镜生图使用，整段视频只进视频生成阶段。留空则回落定妆照。
      </p>
      {hasRef && (
        <div className="border-border bg-canvas-deep mb-2 overflow-hidden rounded-lg border">
          <MediaThumbnail
            alt={`${name} 的表演参考`}
            as="video"
            autoPlay
            className="max-h-48 w-full object-contain"
            controls
            loop
            muted
            src={url}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="表演参考地址"
          className="border-border bg-bg text-ink min-w-0 flex-1 text-xs"
          onChange={(event) => {
            onDraftChange(event.target.value);
          }}
          placeholder="粘贴生成产物的视频地址"
          value={draftUrl}
        />
        <Button
          className="h-auto rounded-lg px-3 py-1.5"
          disabled={draftUrl.trim() === ""}
          onClick={onSet}
          size="xs"
          variant="secondary"
        >
          {hasRef ? "替换" : "设置"}
        </Button>
        {hasRef && (
          <Button
            className="text-ink-muted hover:text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
            onClick={onClear}
            size="xs"
            variant="ghost"
          >
            清空
          </Button>
        )}
      </div>
      {hasRef && <p className="text-faint text-3xs mt-1.5 break-all">当前：{url}</p>}
    </>
  );
};

export const CharacterPerformanceRef = ({ character, onUpdate }: CharacterPerformanceRefProps) => {
  const [draftUrl, setDraftUrl] = React.useState("");
  const url = typeof character.performanceUrl === "string" ? character.performanceUrl : "";
  const hasRef = url.trim() !== "";

  return (
    <Disclosure
      className="text-ink-bright justify-between py-2 text-xs font-medium"
      defaultOpen={hasRef}
      marker="chevron"
      panelClassName="border-border/60 border-t pt-2.5"
      trigger="表演参考（开口 / 转头 / 眨眼 / 呼吸）"
    >
      <PerformanceRefBody
        draftUrl={draftUrl}
        name={character.name}
        onClear={() => {
          onUpdate(character.id, { performanceFrameUrl: "", performanceUrl: "" });
        }}
        onDraftChange={setDraftUrl}
        onSet={() => {
          onUpdate(character.id, { performanceFrameUrl: "", performanceUrl: draftUrl.trim() });
          setDraftUrl("");
        }}
        url={url}
      />
    </Disclosure>
  );
};
