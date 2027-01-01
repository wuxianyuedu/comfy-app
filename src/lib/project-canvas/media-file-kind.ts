// 画布内容载体节点上传时的文件类型校验（图片 / 影片节点各只收对应媒体）。
// 放在 lib 层便于选择器回调与拖放回调共用同一判据与文案。

export type UploadMediaKind = "picture" | "movie";

/** 文件 MIME 是否与节点媒体种类匹配。 */
export function matchesUploadMediaKind(file: File, kind: UploadMediaKind): boolean {
  if (kind === "picture") {
    return file.type.startsWith("image/");
  }
  return file.type.startsWith("video/");
}

/** 类型不匹配时给用户的错误文案。 */
export function uploadMediaKindError(kind: UploadMediaKind): string {
  return kind === "picture" ? "图片节点只能上传图片文件" : "影片节点只能上传视频文件";
}
