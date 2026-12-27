import { describe, expect, it } from "vitest";

import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";

describe("codefilm / VRM 角色合同", () => {
  it("modelRef 可选且向后兼容，编译进 blender job", () => {
    const raw = starterCodeFilmContractRaw();
    const shot0 = raw.shots[0];
    if (!shot0) {
      throw new Error("missing shot");
    }
    raw.characters = [{ id: "hero", name: "Seed-san", modelRef: "seed_san" }];
    shot0["actions"] = [{ actionRef: "wave", actorId: "hero", params: { angle: 60 }, t: 0 }];
    const contract = codeFilmContractSchema.parse(raw);
    const job = compileBlenderJob(contract, "s1");
    expect(job.characters[0]?.modelRef).toBe("seed_san");
    expect(job.characters[0]?.id).toBe("hero");
  });

  it("无 modelRef 时保持 null（参数化角色路径）", () => {
    const raw = starterCodeFilmContractRaw();
    const shot0 = raw.shots[0];
    if (!shot0) {
      throw new Error("missing shot");
    }
    raw.characters = [{ id: "hero", name: "主角" }];
    shot0["actions"] = [{ actionRef: "idle", actorId: "hero", params: {}, t: 0 }];
    const contract = codeFilmContractSchema.parse(raw);
    const job = compileBlenderJob(contract, "s1");
    expect(job.characters[0]?.modelRef).toBeNull();
  });

  it("modelRef 只认内置 VRM id：未知值 / 越界路径在合同解析期带字段路径拒绝", () => {
    for (const modelRef of ["ghost", "../escape", String.raw`..\..\escape`, "seed_san.vrm"]) {
      const raw = starterCodeFilmContractRaw();
      raw.characters = [{ id: "hero", modelRef }];
      const parsed = codeFilmContractSchema.safeParse(raw);
      expect(parsed.success).toBe(false);
      if (parsed.success) {
        throw new Error(`未拒绝非法 modelRef：${modelRef}`);
      }
      expect(parsed.error.issues[0]?.path).toEqual(["characters", 0, "modelRef"]);
    }
  });
});
