/** L3 线稿样式：预设默认、字段覆盖、作业映射（宽/透明度/笔触/纸面颗粒真正进渲染）。 */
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
  it("预设取默认；字段覆盖预设（含笔触与纸面质感）", () => {
    expect(
      compileBlenderJob(withLineStyle({ presetRef: "manga_ink" }), "s1").outline,
    ).toMatchObject({
      jitter: 0.15,
      opacity: 1,
      paperGrain: 0.2,
      paperMode: "dots",
      taper: 0.5,
      width: 3,
    });
    expect(
      compileBlenderJob(
        withLineStyle({
          presetRef: "sketch",
          jitter: 0.9,
          opacity: 0.5,
          paperGrain: 0.7,
          paperMode: "dots",
          taper: 0.1,
          width: 5,
        }),
        "s1",
      ).outline,
    ).toEqual({
      color: "#3a1620",
      jitter: 0.9,
      opacity: 0.5,
      paperGrain: 0.7,
      paperMode: "dots",
      taper: 0.1,
      width: 5,
    });
  });

  it("缺省（不写 lineStyle）回到旧合同：干净线、无笔触/无颗粒", () => {
    expect(
      compileBlenderJob(codeFilmContractSchema.parse(starterCodeFilmContractRaw()), "s1").outline,
    ).toEqual({
      color: "#3a1620",
      jitter: 0,
      opacity: 1,
      paperGrain: 0,
      paperMode: "dots",
      taper: 0,
      width: 2,
    });
  });

  it("纸面质感档只认内置两档；非法值在合同解析期拒绝", () => {
    expect(() => withLineStyle({ paperMode: "oil" })).toThrow();
    expect(() => withLineStyle({ paperGrain: 1.5 })).toThrow();
    expect(() => withLineStyle({ taper: -0.1 })).toThrow();
  });
});
