// 镜头出场角色 LoRA 收集：按出场顺序、同名去重、强度缺省 1 / 保留 0。
import { describe, expect, it } from "vitest";

import { collectCharacterLoras } from "./character-loras";

describe("collectCharacterLoras", () => {
  const characters = [
    { id: "c2", name: "小红", loraName: "lora-b", loraStrength: 0.6 },
    { id: "c1", name: "小明", loraName: "lora-a", loraStrength: 0.9 },
    { id: "c3", name: "小刚", loraName: "lora-b", loraStrength: 0.3 },
    { id: "c4", name: "小美", loraName: "lora-c" },
    { id: "c5", name: "无绑定" },
  ];

  it("按 shot.characterIds 的出场顺序收集并去重（保留首次出现的强度）", () => {
    expect(collectCharacterLoras(characters, ["c1", "c2", "c3"])).toEqual([
      { name: "lora-a", strength: 0.9 },
      { name: "lora-b", strength: 0.6 },
    ]);
  });

  it("未给强度默认 1；0 是有效强度；缺角色 / 无绑定 / 空名忽略", () => {
    expect(
      collectCharacterLoras(
        [
          { id: "c1", loraName: "lora-a" },
          { id: "c2", loraName: "lora-zero", loraStrength: 0 },
          { id: "c3", loraName: "   " },
          { id: "c4", loraName: "  lora-trim  " },
        ],
        ["missing", "c1", "c2", "c3", "c4"],
      ),
    ).toEqual([
      { name: "lora-a", strength: 1 },
      { name: "lora-zero", strength: 0 },
      { name: "lora-trim", strength: 1 },
    ]);
  });

  it("无出场角色 / 空列表 → 空数组", () => {
    expect(collectCharacterLoras(characters, [])).toEqual([]);
    expect(collectCharacterLoras(characters, undefined)).toEqual([]);
  });
});
