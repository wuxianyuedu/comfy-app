/** L3 构图模板：合同枚举 + 作业映射（默认 null）。 */
import { describe, expect, it } from "vitest";

import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";
import { isRecord } from "~/lib/is-record";

/** 在首镜 cameraSpec 上打补丁（cameraSpec 是 unknown，逐层收窄）。 */
function rawWithComposition(composition: string) {
  const raw = starterCodeFilmContractRaw();
  const spec: unknown = raw.shots[0]?.cameraSpec;
  raw.shots = raw.shots.map((shot, i) =>
    i === 0 ? { ...shot, cameraSpec: { ...(isRecord(spec) ? spec : {}), composition } } : shot,
  );
  return raw;
}

describe("codefilm / 构图模板", () => {
  it("缺省为 null；给了模板进作业", () => {
    expect(
      compileBlenderJob(codeFilmContractSchema.parse(starterCodeFilmContractRaw()), "s1").camera
        .composition,
    ).toBeNull();

    const raw = starterCodeFilmContractRaw();
    raw.shots = raw.shots.map((shot, i) =>
      i === 0
        ? {
            ...shot,
            cameraSpec: {
              ...(shot.cameraSpec as Record<string, unknown>),
              composition: "rule_of_thirds",
            },
          }
        : shot,
    );
    const job = compileBlenderJob(codeFilmContractSchema.parse(raw), "s1");
    expect(job.camera.composition).toBe("rule_of_thirds");
  });

  it("未知构图在 schema 层拒绝", () => {
    const raw = starterCodeFilmContractRaw();
    raw.shots = raw.shots.map((shot, i) =>
      i === 0
        ? {
            ...shot,
            cameraSpec: { ...(shot.cameraSpec as Record<string, unknown>), composition: "golden" },
          }
        : shot,
    );
    expect(codeFilmContractSchema.safeParse(raw).success).toBe(false);
  });
});
