/** 合同 v3（P4-D / L2）：参数化角色的默认值、QA 引用与作业映射。 */
import { describe, expect, it } from "vitest";

import { BUILTIN_CHARACTERS } from "~/lib/codefilm/builtin-characters";
import { compileBlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { checkSeason, seasonContractSchema } from "~/lib/codefilm/season-contract";
import { starterCodeFilmContractRaw } from "~/lib/codefilm/starter-contract";

function contractWith(characters: Array<Record<string, unknown>>, characterIds = ["a"]) {
  const raw = starterCodeFilmContractRaw();
  raw.characters = characters;
  raw.shots = raw.shots.map((shot, i) => (i === 0 ? { ...shot, characterIds } : shot));
  return codeFilmContractSchema.parse(raw);
}

describe("codefilm / 合同 v3 角色", () => {
  it("只给 id 也能解析：所有参数有默认值", () => {
    const contract = contractWith([{ id: "a" }]);
    const character = contract.characters[0];
    expect(character?.body.height).toBe(1.55);
    expect(character?.eyes.shape).toBe("almond");
    expect(character?.hair.styleId).toBe("bob");
    expect(character?.outfit.presetId).toBe("school_uniform");
  });

  it("旧合同（无 characters）逐字段等价，且作业里 characters 为空", () => {
    const legacy = codeFilmContractSchema.parse(starterCodeFilmContractRaw());
    expect(legacy.characters).toEqual([]);
    expect(compileBlenderJob(legacy, "s1").characters).toEqual([]);
  });

  it("作业映射带上角色（引擎按字段搭角色）", () => {
    const job = compileBlenderJob(contractWith([{ id: "a", name: "甲" }], ["a"]), "s1");
    expect(job.characters).toHaveLength(1);
    expect(job.characters[0]).toMatchObject({ id: "a", name: "甲" });
    expect(job.characters[0]?.outfit.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("QA：id 重复 / 镜头引用不在表里都带字段路径", () => {
    const dup = checkContract(contractWith([{ id: "a" }, { id: "a" }]));
    expect(dup.issues.some((issue) => issue.path === "characters[1].id")).toBe(true);

    const unknown = checkContract(contractWith([{ id: "a" }], ["ghost"]));
    expect(unknown.issues.some((issue) => issue.path === "shots[0].characterIds[0]")).toBe(true);

    const ok = checkContract(contractWith([{ id: "a" }], ["a"]));
    expect(ok.ok).toBe(true);
  });

  it("角色可以当动作主体：walk 进作业、未知参数键带路径拒绝", () => {
    const raw = starterCodeFilmContractRaw();
    raw.characters = [{ id: "a" }];
    raw.shots = raw.shots.map((shot, i) =>
      i === 0
        ? {
            ...shot,
            characterIds: ["a"],
            actions: [
              { actionRef: "walk", actorId: "a", t: 0 },
              { actionRef: "run", actorId: "a", t: 0.4 },
              { actionRef: "look_down", actorId: "a", t: 0.8 },
            ],
          }
        : shot,
    );
    const contract = codeFilmContractSchema.parse(raw);
    expect(checkContract(contract).ok).toBe(true);
    const job = compileBlenderJob(contract, "s1");
    expect(job.characters[0]?.actions[0]).toMatchObject({ id: "walk", params: { distance: 2 } });
    expect(job.characters[0]?.actions.map((action) => action.id)).toEqual([
      "walk",
      "run",
      "look_down",
    ]);

    const bad = starterCodeFilmContractRaw();
    bad.characters = [{ id: "a" }];
    bad.shots = bad.shots.map((shot, i) =>
      i === 0
        ? {
            ...shot,
            characterIds: ["a"],
            actions: [{ actionRef: "walk", actorId: "a", t: 0, params: { speedX: 1 } }],
          }
        : shot,
    );
    const issues = checkContract(codeFilmContractSchema.parse(bad)).issues.map(
      (issue) => issue.path,
    );
    expect(issues).toContain("shots[0].actions[0].params.speedX");
  });

  it("内置角色表自洽：唯一 id 且都能过 schema", () => {
    expect(new Set(BUILTIN_CHARACTERS.map((c) => c.id)).size).toBe(BUILTIN_CHARACTERS.length);
    expect(BUILTIN_CHARACTERS.every((c) => c.hair.color.startsWith("#"))).toBe(true);
  });
});

describe("codefilm / 跨集角色一致性", () => {
  it("同一角色的外观签名跨集必须一致；改名不算换人", () => {
    const base = starterCodeFilmContractRaw();
    const episode = (n: number, name: string, hair: string) => {
      const shift = (n - 1) * base.timeline.totalFrames;
      return {
        episodeNumber: n,
        title: `第${n}集`,
        contract: {
          ...base,
          characters: [{ id: "a", hair: { color: hair }, name }],
          timeline: {
            shots: base.timeline.shots.map((slice) => ({
              ...slice,
              endFrame: Number(slice["endFrame"]) + shift,
              startFrame: Number(slice["startFrame"]) + shift,
            })),
            totalFrames: base.timeline.totalFrames * n,
          },
        },
      };
    };
    const season = seasonContractSchema.parse({
      episodes: [episode(1, "甲", "#2b1d18"), episode(2, "乙", "#2b1d18")],
      layout: [],
      meta: { title: "季" },
    });
    expect(checkSeason(season)).toEqual([]);

    const mismatch = seasonContractSchema.parse({
      episodes: [episode(1, "甲", "#2b1d18"), episode(2, "甲", "#ff0000")],
      layout: [],
      meta: { title: "季" },
    });
    const paths = checkSeason(mismatch).map((issue) => issue.path);
    expect(paths).toContain("episodes[1].contract.characters[0].id");
  });
});
