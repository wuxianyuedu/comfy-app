"use client";

import type { RefObject } from "react";
import { Button } from "~/components/ui/button";
import type { useModelAdapters } from "./hooks/use-model-adapters";

export const ModelAdaptersMessageBlock = ({
  message,
  messageRef,
  save,
  saveOfficial,
}: {
  message: ReturnType<typeof useModelAdapters>["message"];
  messageRef: RefObject<HTMLDivElement | null>;
  save: () => Promise<boolean>;
  saveOfficial: () => Promise<void>;
}) => {
  return (
    <>
      {message && (
        <div
          aria-live={message.kind === "ok" ? "polite" : "assertive"}
          className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
            message.kind === "ok"
              ? "bg-success/10 text-success-strong"
              : "bg-destructive/10 text-destructive"
          }`}
          ref={messageRef}
          role={message.kind === "ok" ? "status" : "alert"}
          tabIndex={-1}
        >
          <span className="min-w-0 flex-1">
            <span className="font-medium">{message.kind === "ok" ? "成功：" : "失败："}</span>
            {message.text}
          </span>
          {message.kind === "err" && (
            <Button
              className="shrink-0 px-2 py-1 text-xs"
              onClick={() => {
                void (message.retry === "saveOfficial" ? saveOfficial() : save());
              }}
              size="xs"
              variant="outline"
            >
              {message.retry === "saveOfficial" ? "重试写入官方预制" : "重试保存"}
            </Button>
          )}
        </div>
      )}
    </>
  );
};
