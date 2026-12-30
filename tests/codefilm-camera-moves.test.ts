/** L3 运镜模板：默认值、QA 参数键 / 时长、作业烘焙合并。 */
import { describe, expect, it } from "vitest";

import { BUILTIN_CAMERA_MOVES } from "~/lib/codefilm/builtin-camera-moves";
import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { isRecord } from "~/lib/is-record";

function rawWithMove(move: Record<string, unknown>) {
  const raw = starterCodeFilmContractRaw();
  const spec: unknown = raw.shots[0]?.["cameraSpec"];
  raw.shots = raw.shots.map((shot, i) =>
    i === 0 ? { ...shot, cameraSpec: { ...(isRecord(spec) ? spec : {}), move } } : shot,
  );
  return raw;
}

function withMove(move: Record<string, unknown>) {
  return codeFilmContractSchema.parse(rawWithMove(move));
}

describe("codefilm / 运镜模板", () => {
  it("合同只给 moveRef：参数与时长补默认", () => {
    const job = compileBlenderJob(withMove({ moveRef: "push" }), "s1");
    expect(job.camera.move).toMatchObject({ duration: 1, id: "push", params: { distance: 0.6 } });
  });

  it("合同覆盖参数 + 指定时长", () => {
    const job = compileBlenderJob(
      withMove({ moveRef: "pan", duration: 0.5, params: { angle: 10 } }),
      "s1",
    );
    expect(job.camera.move?.params).toEqual({ angle: 10 });
    expect(job.camera.move?.duration).toBe(0.5);
  });

  it("QA：未知参数键 / 未知运镜 / 时长超过镜头都带路径", () => {
    const bad = checkContract(
      withMove({ moveRef: "push", duration: 9, params: { wobble: 1 } }),
    ).issues.map((issue) => issue.path);
    expect(bad).toContain("shots[0].cameraSpec.move.params.wobble");
    expect(bad).toContain("shots[0].cameraSpec.move.duration");

    /* 未知运镜在 schema 层就拒绝（enum），走不到 QA —— 判据是 safeParse 失败。 */
    expect(codeFilmContractSchema.safeParse(rawWithMove({ moveRef: "zoom" })).success).toBe(false);
  });

  it("内置表自洽", () => {
    expect(new Set(BUILTIN_CAMERA_MOVES.map((m) => m.id)).size).toBe(BUILTIN_CAMERA_MOVES.length);
  });
});
