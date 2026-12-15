/** L3 线稿样式：预设默认、字段覆盖、作业映射（宽/透明度真正进渲染）。 */
import { describe, expect, it } from "vitest";

import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { isRecord } from "~/lib/is-record";

function withLineStyle(lineStyle: Record<string, unknown>) {
  const raw = starterCodeFilmContractRaw();
  const render: unknown = raw.render;
  raw.render = { ...(isRecord(render) ? render : {}), lineStyle };
  return codeFilmContractSchema.parse(raw);
}

describe("codefilm / 线稿样式", () => {
  it("预设取默认；字段覆盖预设", () => {
    expect(
      compileBlenderJob(withLineStyle({ presetRef: "manga_ink" }), "s1").outline,
    ).toMatchObject({
      opacity: 1,
      width: 3,
    });
    expect(
      compileBlenderJob(withLineStyle({ presetRef: "sketch", opacity: 0.5, width: 5 }), "s1")
        .outline,
    ).toMatchObject({ opacity: 0.5, width: 5 });
  });

  it("缺省回到 outlineWidth 与不透明 1", () => {
    expect(
      compileBlenderJob(codeFilmContractSchema.parse(starterCodeFilmContractRaw()), "s1").outline,
    ).toMatchObject({
      opacity: 1,
      width: 2,
    });
  });
});
