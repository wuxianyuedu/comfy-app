// 资产拖放载荷（#5811）：卡片写入、目录树读取。自定义 MIME 避免与文件拖入混淆。

export const ASSET_DRAG_MIME = "application/x-comfy-assets";

/** 只取拖放载荷需要的三件，单测不必手搓完整 DataTransfer。 */
export type AssetDragData = Pick<DataTransfer, "effectAllowed" | "getData" | "setData">;

export function setAssetDragPayload(dataTransfer: AssetDragData, ids: ReadonlyArray<string>): void {
  dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(ids));
  dataTransfer.effectAllowed = "move";
}

export function readAssetDragIds(dataTransfer: AssetDragData): Array<string> {
  const raw = dataTransfer.getData(ASSET_DRAG_MIME);
  if (raw === "") {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((id): id is string => typeof id === "string" && id !== "");
  } catch {
    return [];
  }
}
