// 资产拖放载荷（#5811）：自定义 MIME 写入 / 读取；坏 JSON 按空处理。
import { describe, expect, it } from "vitest";

import {
  ASSET_DRAG_MIME,
  readAssetDragIds,
  setAssetDragPayload,
  type AssetDragData,
} from "./asset-drag";

function fakeDataTransfer(): AssetDragData {
  const store = new Map<string, string>();
  return {
    effectAllowed: "none",
    getData: (format) => store.get(format) ?? "",
    setData: (format, data) => {
      store.set(format, data);
    },
  };
}

describe("资产拖放载荷（#5811）", () => {
  it("写入多选 id 后可原样读回，并声明 move", () => {
    const data = fakeDataTransfer();
    setAssetDragPayload(data, ["a", "b"]);
    expect(data.effectAllowed).toBe("move");
    expect(data.getData(ASSET_DRAG_MIME)).toBe('["a","b"]');
    expect(readAssetDragIds(data)).toEqual(["a", "b"]);
  });

  it("没有载荷 / 坏 JSON / 非字符串项 → 空数组", () => {
    const empty = fakeDataTransfer();
    expect(readAssetDragIds(empty)).toEqual([]);

    const broken = fakeDataTransfer();
    broken.setData(ASSET_DRAG_MIME, "{");
    expect(readAssetDragIds(broken)).toEqual([]);

    const mixed = fakeDataTransfer();
    mixed.setData(ASSET_DRAG_MIME, '["a",1,"","b"]');
    expect(readAssetDragIds(mixed)).toEqual(["a", "b"]);
  });
});
