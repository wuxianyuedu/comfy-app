import { describe, expect, it } from "vitest";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";

describe("codefilm / 演出模板第二批", () => {
  it("新增运镜与构图 id 可通过合同与 QA", () => {
    const raw = starterCodeFilmContractRaw();
    const shot0 = raw.shots[0];
    const shot1 = raw.shots[1];
    if (!shot0 || !shot1) {
      throw new Error("starter contract missing shots");
    }
    const cam0 = shot0["cameraSpec"] ?? {};
    const cam1 = shot1["cameraSpec"] ?? {};
    raw.shots[0] = {
      ...shot0,
      cameraSpec: {
        ...cam0,
        composition: "symmetry",
        move: { moveRef: "orbit", params: { angle: 20 }, duration: 1 },
      },
    };
    raw.shots[1] = {
      ...shot1,
      cameraSpec: {
        ...cam1,
        composition: "diagonal",
        move: { moveRef: "crane", params: { height: 0.4 }, duration: 1 },
      },
    };
    const contract = codeFilmContractSchema.parse(raw);
    const report = checkContract(contract);
    expect(report.ok).toBe(true);
  });

  it("未知运镜/构图 id 被拒绝", () => {
    const raw = starterCodeFilmContractRaw();
    const shot0 = raw.shots[0];
    if (!shot0) {
      throw new Error("starter contract missing shot");
    }
    const cam0 = shot0["cameraSpec"] ?? {};
    raw.shots[0] = {
      ...shot0,
      cameraSpec: { ...cam0, composition: "unknown_comp" },
    };
    expect(() => codeFilmContractSchema.parse(raw)).toThrow();

    const raw2 = starterCodeFilmContractRaw();
    const s0 = raw2.shots[0];
    if (!s0) {
      throw new Error("starter contract missing shot");
    }
    const cam2 = s0["cameraSpec"] ?? {};
    raw2.shots[0] = {
      ...s0,
      cameraSpec: {
        ...cam2,
        move: { moveRef: "warp", params: {}, duration: 1 },
      },
    };
    expect(() => codeFilmContractSchema.parse(raw2)).toThrow();
  });
});
