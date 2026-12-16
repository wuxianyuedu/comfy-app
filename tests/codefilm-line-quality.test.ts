/** 镜头级线稿档位：默认 default、enhanced 进作业。 */
import { describe, expect, it } from "vitest";

import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";

describe("codefilm / 线稿档位", () => {
  it("缺省 default；镜头写 enhanced 进作业", () => {
    const plain = codeFilmContractSchema.parse(starterCodeFilmContractRaw());
    expect(plain.shots[0]?.lineQuality).toBe("default");
    expect(compileBlenderJob(plain, "s1").lineQuality).toBe("default");

    const raw = starterCodeFilmContractRaw();
    raw.shots = raw.shots.map((shot, i) => (i === 0 ? { ...shot, lineQuality: "enhanced" } : shot));
    expect(compileBlenderJob(codeFilmContractSchema.parse(raw), "s1").lineQuality).toBe("enhanced");
  });
});
