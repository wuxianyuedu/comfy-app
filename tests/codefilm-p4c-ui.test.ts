/** P4-C 的纯逻辑：合同草稿小编辑、渲染流帧归一、起始合同（工作台与测试共用）。 */
import { describe, expect, it } from "vitest";
import { patchContractDraft } from "~/lib/codefilm/draft-edit";
import { parseRenderStreamFrame } from "~/lib/codefilm/render-status";
import {
  starterCodeFilmContract,
  starterCodeFilmContractRaw,
} from "~/lib/codefilm/starter-contract";
import { isRecord } from "~/lib/is-record";
/** 从草稿文本里取 render 块（断言只读这一块；坏形状当空对象）。 */
function renderOf(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  return isRecord(parsed) && isRecord(parsed["render"]) ? parsed["render"] : {};
}
/** 从草稿文本里取 render.lineStyle（断言只读这一块；坏形状当空对象）。 */
function lineStyleOf(text: string): Record<string, unknown> {
  const render = renderOf(text);
  return isRecord(render["lineStyle"]) ? render["lineStyle"] : {};
}
describe("codefilm / 合同草稿编辑", () => {
  it("换配色 / 天穹会清掉内联块（同一决定只许一处出口）", () => {
    const raw = starterCodeFilmContractRaw();
    raw.render = {
      ...raw.render,
      palette: { base: "#000000", id: "inline" },
      sky: { id: "inline-sky" },
    };
    const withInline = patchContractDraft(JSON.stringify(raw), { skyRef: "night" });
    expect(withInline.error).toBeNull();
    const parsed = renderOf(withInline.text);
    expect(parsed["skyRef"]).toBe("night");
    expect(parsed["sky"]).toBeUndefined();
    const palette = patchContractDraft(withInline.text, { paletteRef: "cloud_white" });
    const parsed2 = renderOf(palette.text);
    expect(parsed2["paletteRef"]).toBe("cloud_white");
    expect(parsed2["palette"]).toBeUndefined();
  });
  it("场景预设追加去重；非法 JSON 只报错不改文本", () => {
    const raw = starterCodeFilmContractRaw();
    raw.render = { ...raw.render, setPresetRefs: ["window_room"] };
    const once = patchContractDraft(JSON.stringify(raw), { addSetRef: "cloud_floor" });
    const twice = patchContractDraft(once.text, { addSetRef: "cloud_floor" });
    expect(renderOf(twice.text)["setPresetRefs"]).toEqual(["window_room", "cloud_floor"]);
    const withCharacter = patchContractDraft(JSON.stringify(raw), {
      addCharacterId: "student_girl",
    });
    const twiceCharacter = patchContractDraft(withCharacter.text, {
      addCharacterId: "student_girl",
    });
    const chars: unknown = JSON.parse(twiceCharacter.text);
    expect(
      isRecord(chars) && Array.isArray(chars["characters"]) ? chars["characters"].length : 0,
    ).toBe(1);
    expect(patchContractDraft(once.text, { addCharacterId: "nope" }).error).toContain("未知");
    const styled = patchContractDraft(JSON.stringify(raw), {
      cameraMoveRef: "push",
      composition: "low_angle",
    });
    const styledDoc: unknown = JSON.parse(styled.text);
    const shots =
      isRecord(styledDoc) && Array.isArray(styledDoc["shots"]) ? styledDoc["shots"] : [];
    expect(shots.length).toBeGreaterThan(0);
    expect(isRecord(shots[0]) && isRecord(shots[0]["cameraSpec"])).toBe(true);
    const spec =
      isRecord(shots[0]) && isRecord(shots[0]["cameraSpec"]) ? shots[0]["cameraSpec"] : {};
    expect(spec["move"]).toEqual({ moveRef: "push" });
    expect(spec["composition"]).toBe("low_angle");
    const room = patchContractDraft(JSON.stringify(raw), { setWithCameraRef: "window_room" });
    const roomDoc: unknown = JSON.parse(room.text);
    const roomShots = isRecord(roomDoc) && Array.isArray(roomDoc["shots"]) ? roomDoc["shots"] : [];
    const roomSpec =
      isRecord(roomShots[0]) && isRecord(roomShots[0]["cameraSpec"])
        ? roomShots[0]["cameraSpec"]
        : {};
    expect(
      isRecord(roomDoc) &&
        isRecord(roomDoc["render"]) &&
        Array.isArray(roomDoc["render"]["setPresetRefs"])
        ? roomDoc["render"]["setPresetRefs"]
        : [],
    ).toContain("window_room");
    expect(roomSpec["position"]).toEqual({ x: 0, y: -2, z: 1.15 });
    expect(roomSpec["lens"]).toBe(24);
    const scored = patchContractDraft(JSON.stringify(raw), { musicRef: "dusk" });
    const scoredDoc: unknown = JSON.parse(scored.text);
    expect(
      isRecord(scoredDoc) && isRecord(scoredDoc["render"]) ? scoredDoc["render"]["musicRef"] : null,
    ).toBe("dusk");
    const muted = patchContractDraft(scored.text, { musicRef: "none" });
    const mutedDoc: unknown = JSON.parse(muted.text);
    expect(
      isRecord(mutedDoc) && isRecord(mutedDoc["render"])
        ? (mutedDoc["render"]["musicRef"] ?? null)
        : null,
    ).toBeNull();

    const inked = patchContractDraft(JSON.stringify(raw), { lineStylePreset: "manga_ink" });
    const inkedDoc: unknown = JSON.parse(inked.text);
    expect(
      isRecord(inkedDoc) &&
        isRecord(inkedDoc["render"]) &&
        isRecord(inkedDoc["render"]["lineStyle"])
        ? inkedDoc["render"]["lineStyle"]["presetRef"]
        : null,
    ).toBe("manga_ink");

    const bad = patchContractDraft("{oops", { paletteRef: "paper_red" });
    expect(bad.error).toContain("JSON");
    expect(bad.text).toBe("{oops");
  });

  it("纸面质感补丁：写档位与默认颗粒、保留预设，无 用 paperGrain 0 覆盖预设默认", () => {
    const raw = starterCodeFilmContractRaw();
    const base = JSON.stringify(raw);
    const dots = patchContractDraft(base, { paperMode: "dots" });
    expect(dots.error).toBeNull();
    expect(lineStyleOf(dots.text)).toEqual({ paperGrain: 0.25, paperMode: "dots" });

    const preset = patchContractDraft(base, { lineStylePreset: "manga_ink" });
    const water = patchContractDraft(preset.text, { paperMode: "watercolor" });
    expect(lineStyleOf(water.text)).toEqual({
      paperGrain: 0.3,
      paperMode: "watercolor",
      presetRef: "manga_ink",
    });

    const off = patchContractDraft(water.text, { paperMode: null });
    expect(lineStyleOf(off.text)).toEqual({ paperGrain: 0, presetRef: "manga_ink" });

    const customRaw = starterCodeFilmContractRaw();
    customRaw.render = { ...customRaw.render, lineStyle: { paperGrain: 0.6 } };
    const kept = patchContractDraft(JSON.stringify(customRaw), { paperMode: "dots" });
    expect(lineStyleOf(kept.text)).toEqual({ paperGrain: 0.6, paperMode: "dots" });
  });
});

describe("codefilm / 渲染流帧", () => {
  it("合法帧逐字段收窄；坏帧返回 null（客户端不崩）", () => {
    expect(
      parseRenderStreamFrame({
        error: null,
        outputUrl: "/api/generated/films/x.mp4",
        progress: 42,
        status: "RUNNING",
      }),
    ).toEqual({
      error: null,
      outputUrl: "/api/generated/films/x.mp4",
      progress: 42,
      status: "RUNNING",
    });
    expect(parseRenderStreamFrame({ progress: 1 })).toBeNull();
    expect(parseRenderStreamFrame("nope")).toBeNull();
    expect(parseRenderStreamFrame({ progress: "1", status: "DONE" })).toEqual({
      error: null,
      outputUrl: null,
      progress: 0,
      status: "DONE",
    });
  });
});

describe("codefilm / 起始合同", () => {
  it("过 schema 且两镜时间轴自洽（工作台「新建」用它）", () => {
    const contract = starterCodeFilmContract();
    expect(contract.shots.map((shot) => shot.id)).toEqual(["s1", "s2"]);
    expect(contract.timeline.totalFrames).toBe(48);
    expect(contract.render?.paletteRef).toBe("paper_red");
  });
});
