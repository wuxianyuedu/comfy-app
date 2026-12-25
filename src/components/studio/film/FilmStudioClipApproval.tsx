"use client";
// 影片工坊右栏：片段级审批（批准 / 驳回 / 只重出这一镜）。
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { readClipDecision, type ClipDecision } from "~/lib/film/clip-approval";
import { textHandler } from "~/lib/form-props";

import type { FilmStudioController } from "../hooks/use-film-studio";
import type { FilmShot } from "./film-studio-config";

const CLIP_LABEL: Record<ClipDecision, string> = {
  approved: "已批准",
  pending: "待审批",
  rejected: "已驳回",
};

export const FilmStudioClipApproval = ({
  c,
  filmShot,
}: {
  c: FilmStudioController;
  filmShot: FilmShot | undefined;
}) => {
  const [rejectReason, setRejectReason] = useState("");
  const clip = filmShot ? readClipDecision(filmShot.params) : null;
  return (
    <div>
      <span className="text-ink-faint text-2xs mb-1.5 block">片段审批</span>
      {filmShot && clip ? (
        <div className="border-border bg-subtle flex flex-col gap-2 rounded-lg border px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-field text-xs">当前状态：{CLIP_LABEL[clip.decision]}</span>
            {clip.decision === "rejected" && (
              <span className="text-destructive text-2xs">驳回理由：{clip.reason || "未填写"}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              disabled={c.loading || clip.decision === "approved"}
              onClick={() => {
                void c.decideClip(filmShot.id, "approved");
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              批准片段
            </Button>
            <Button
              disabled={c.loading || clip.decision === "rejected"}
              onClick={() => {
                void c.decideClip(filmShot.id, "rejected", rejectReason);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              驳回片段
            </Button>
            {clip.decision === "rejected" && (
              <Button
                disabled={c.loading}
                onClick={() => {
                  void c.retakeRejectedClip(filmShot.id);
                }}
                size="sm"
                type="button"
                variant="primary"
              >
                只重出这一镜
              </Button>
            )}
          </div>
          {clip.decision !== "rejected" && (
            <Textarea
              aria-label="驳回理由"
              className="border-border bg-canvas text-ink-field resize-none text-xs"
              onChange={textHandler(setRejectReason)}
              placeholder="驳回理由（可选）"
              rows={1}
              value={rejectReason}
            />
          )}
        </div>
      ) : (
        <p className="text-ink-fainter bg-canvas/60 border-border text-2xs rounded-lg border px-3 py-2 leading-relaxed">
          这一镜还没有生成片段；导出成片并跑完逐镜视频后，可在这里批准或驳回单条片段。
        </p>
      )}
    </div>
  );
};
