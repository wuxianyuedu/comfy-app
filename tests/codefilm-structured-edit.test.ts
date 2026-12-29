/** 工作台结构化编辑的纯逻辑：切点补丁 / 逐镜字段补丁 / QA issue 的字段归属。 */
import { describe, expect, it } from "vitest";
import { patchContractDraft, scopeDraftIssues } from "~/lib/codefilm/draft-edit";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { isRecord } from "~/lib/is-record";

function draft(): string {
  return JSON.stringify(starterCodeFilmContractRaw());
}
function cutsOf(text: string): Array<unknown> {
  const doc: unknown = JSON.parse(text);
  const timeline = isRecord(doc) && isRecord(doc["timeline"]) ? doc["timeline"] : {};
  return Array.isArray(timeline["cuts"]) ? timeline["cuts"] : [];
}

function shotsOf(text: string): Array<unknown> {
  const doc: unknown = JSON.parse(text);
  return isRecord(doc) && Array.isArray(doc["shots"]) ? doc["shots"] : [];
}

describe("codefilm / 切点结构化编辑", () => {
  it("新增硬切写 0 时长；同帧再写软切是覆盖而不是追加", () => {
    const first = patchContractDraft(draft(), {
      upsertCut: { atFrame: 24, kind: "hard", duration: 9 },
    });
    expect(first.error).toBeNull();
    expect(cutsOf(first.text)).toEqual([{ atFrame: 24, kind: "hard", duration: 0 }]);

    const second = patchContractDraft(first.text, {
      upsertCut: { atFrame: 24, kind: "dissolve", duration: 0.5 },
    });
    expect(cutsOf(second.text)).toEqual([{ atFrame: 24, kind: "dissolve", duration: 0.5 }]);
  });

  it("多个切点按帧升序；删除按帧精确命中", () => {
    const a = patchContractDraft(draft(), {
      upsertCut: { atFrame: 48, kind: "fade_black", duration: 0.8 },
    });
    const b = patchContractDraft(a.text, {
      upsertCut: { atFrame: 24, kind: "hard", duration: 0 },
    });
    expect(cutsOf(b.text).map((cut) => (isRecord(cut) ? cut["atFrame"] : -1))).toEqual([24, 48]);

    const removed = patchContractDraft(b.text, { removeCutAtFrame: 24 });
    expect(cutsOf(removed.text)).toEqual([{ atFrame: 48, kind: "fade_black", duration: 0.8 }]);
  });

  it("非法帧只报错不改草稿", () => {
    const original = draft();
    const result = patchContractDraft(original, {
      upsertCut: { atFrame: -1, kind: "hard", duration: 0 },
    });
    expect(result.error).toContain("正整数");
    expect(result.text).toBe(original);
  });
});

describe("codefilm / 逐镜字段编辑", () => {
  it("批量改线稿档位覆盖全部镜头；shotIds 只改指定镜", () => {
    const all = patchContractDraft(draft(), {
      shotFields: { lineQuality: "enhanced" },
    });
    expect(all.error).toBeNull();
    expect(shotsOf(all.text).map((shot) => (isRecord(shot) ? shot["lineQuality"] : null))).toEqual([
      "enhanced",
      "enhanced",
    ]);

    const one = patchContractDraft(all.text, {
      shotFields: { shotIds: ["s1"], lineQuality: "default" },
    });
    expect(shotsOf(one.text).map((shot) => (isRecord(shot) ? shot["lineQuality"] : null))).toEqual([
      "default",
      "enhanced",
    ]);
  });

  it("构图 / 运镜写进 cameraSpec；清空标记恢复机位自带 / 固定机位", () => {
    const styled = patchContractDraft(draft(), {
      shotFields: { composition: "low_angle", move: "push" },
    });
    const first = shotsOf(styled.text)[0];
    const spec = isRecord(first) && isRecord(first["cameraSpec"]) ? first["cameraSpec"] : {};
    expect(spec["composition"]).toBe("low_angle");
    expect(spec["move"]).toEqual({ moveRef: "push" });

    const cleared = patchContractDraft(styled.text, {
      shotFields: { clearComposition: true, clearMove: true },
    });
    const clearedFirst = shotsOf(cleared.text)[0];
    const clearedSpec =
      isRecord(clearedFirst) && isRecord(clearedFirst["cameraSpec"])
        ? clearedFirst["cameraSpec"]
        : {};
    expect(clearedSpec["composition"]).toBeUndefined();
    expect(clearedSpec["move"]).toBeUndefined();
  });

  it("没有机位的镜头不被捏造 cameraSpec；未命中 shotIds 报错", () => {
    const raw = starterCodeFilmContractRaw();
    for (const shot of raw.shots) {
      delete shot["cameraSpec"];
    }
    const result = patchContractDraft(JSON.stringify(raw), {
      shotFields: { composition: "center" },
    });
    expect(result.error).toContain("机位");
    expect(shotsOf(result.text)[0]).not.toHaveProperty("cameraSpec.composition");

    const missing = patchContractDraft(draft(), {
      shotFields: { shotIds: ["nope"], lineQuality: "enhanced" },
    });
    expect(missing.error).toContain("shotIds");
  });
});

describe("codefilm / QA issue 的字段归属", () => {
  it("切点下标 / 镜头两种 path 形状 / render / 其余各自归位", () => {
    const scope = scopeDraftIssues(
      [
        { path: "timeline.cuts[1].atFrame", message: "切点不在边界" },
        { path: "shots[0].cameraSpec", message: "机位缺字段" },
        { path: "shots.s2.lineQuality", message: "档位非法" },
        { path: "render.paletteRef", message: "配色未登记" },
        { path: "timeline.totalFrames", message: "总帧数非法" },
      ],
      ["s1", "s2"],
    );
    expect(scope.cutMessages.get(1)).toEqual(["切点不在边界"]);
    expect(scope.shotMessages.get("s1")).toEqual(["机位缺字段"]);
    expect(scope.shotMessages.get("s2")).toEqual(["档位非法"]);
    expect(scope.renderMessages).toEqual(["配色未登记"]);
    expect(scope.other.map((issue) => issue.path)).toEqual(["timeline.totalFrames"]);
  });
});
