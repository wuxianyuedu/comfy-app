"use client";

import { NODE_META, type CanvasNodeData, type NodeKind } from "~/lib/project-canvas/canvas-types";
import { isVideo as isVideoSource } from "~/lib/media/media-kind";
import { ResultCardMedia } from "./ResultCardMedia";
import { ResultCardText } from "./ResultCardText";

/* ── 结果预览卡 ──
 * 卡片本身模仿一个节点：它有左上角「类型字符 + 名字」头部
 * 与下方的状态徽标，好让用户一眼读出输出的身份与
 * 生命周期 —— 与父节点上已显示的同一套界面。然后才是
 * 内容（图片 / 视频 / 文本）与一颗替换按钮。 */
export const ResultCard = ({
  kind,
  name,
  status,
  path,
  mediaType,
  text,
  onReplace,
}: {
  kind: NodeKind;
  mediaType?: string;
  name?: string;
  onReplace: () => void;
  path?: string;
  status: CanvasNodeData["status"];
  text?: string;
}) => {
  /* 业务事实（节点类型 / 产出元数据）与文件事实（扩展名）分层判断：扩展名那份
   * 判据收敛在 `media-kind.ts`（ISSUE #571），视图层不再自带第四份正则。 */
  const isVideo = kind === "video" || mediaType === "video" || isVideoSource(path);
  const src =
    path?.startsWith("/") === true
      ? path
      : path !== undefined && path !== ""
        ? `/${path}`
        : undefined;
  const meta = NODE_META[kind];
  const trimmedName = name?.trim();
  /* 空字符串名视为无输出，回退到 meta.label（不能用 ??，空串不是 nullish）。 */
  const displayName = trimmedName !== undefined && trimmedName !== "" ? trimmedName : meta.label;

  const isText =
    kind === "script" ||
    kind === "agent" ||
    ((src === undefined || src === "") && text !== undefined && text !== "");

  if (isText) {
    return (
      <ResultCardText
        displayName={displayName}
        kind={kind}
        onReplace={onReplace}
        status={status}
        text={text}
      />
    );
  }
  return (
    <ResultCardMedia
      displayName={displayName}
      isVideo={isVideo}
      kind={kind}
      onReplace={onReplace}
      src={src}
      status={status}
    />
  );
};
