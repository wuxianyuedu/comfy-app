/** P4-B 成片合成：计划纯逻辑（顺序 / 缺镜 / 多镜 / 重复）+ 执行器（挑片、清单、时长自检）。
 *
 *  执行器用假 ffmpeg 与假探针：不真编码，只验「交给 ffmpeg 的是什么」与
 *  「挑的是哪一版 / 时长不符是否拒绝」。
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});

import { planCodeFilmCompose } from "~/lib/codefilm/compose-plan";
import { codeFilmRenderRepository, codeFilmRepository } from "~/lib/core/repository-codefilm";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { composeCodeFilm } from "~/server/codefilm/compose-codefilm";
import type { CodeFilm } from "~/server/db/schema";
import {
  twoShotBlenderContract,
  twoShotBlenderContractRaw,
} from "./helpers/codefilm-contract-fixture";

const USER = "user-a";

async function makeFilm(): Promise<CodeFilm> {
  return codeFilmRepository.createForUser(USER, {
    contract: twoShotBlenderContract(),
    title: "合成",
  });
}

/** 直接造一行 DONE 历史（绕过运行器：本文件只验合成，不验渲染）。 */
async function doneRender(filmId: string, shotId: string): Promise<string> {
  const row = await codeFilmRenderRepository.createRender({
    backend: "blender",
    contractHash: "h",
    filmId,
    shotId,
  });
  await codeFilmRenderRepository.markRunning(row.id, new Date());
  await codeFilmRenderRepository.finishIfRunning(row.id, {
    outputUrl: `/api/generated/films/${row.id}.mp4`,
    status: "DONE",
  });
  return row.id;
}

describe("codefilm / compose-plan（纯）", () => {
  it("按 timeline 顺序排片段；期望时长 = totalFrames / fps", () => {
    const contract = twoShotBlenderContract();
    const { issues, plan } = planCodeFilmCompose(contract, [
      { outputUrl: "/api/generated/films/b.mp4", renderId: "r2", shotId: "s2" },
      { outputUrl: "/api/generated/films/a.mp4", renderId: "r1", shotId: "s1" },
    ]);
    expect(issues).toEqual([]);
    expect(plan?.slices.map((slice) => slice.shotId)).toEqual(["s1", "s2"]);
    expect(plan?.slices.map((slice) => slice.durationSec)).toEqual([1, 1]);
    expect(plan?.expectedDurationSec).toBe(2);
  });

  it("缺镜 / 多镜 / 重复 / 空地址都带路径报错且不给计划", () => {
    const contract = twoShotBlenderContract();
    const missing = planCodeFilmCompose(contract, [
      { outputUrl: "/api/generated/films/a.mp4", renderId: "r1", shotId: "s1" },
    ]);
    expect(missing.plan).toBeNull();
    expect(missing.issues[0]?.path).toBe("timeline.shots[1].shotId");

    const extra = planCodeFilmCompose(contract, [
      { outputUrl: "/api/generated/films/a.mp4", renderId: "r1", shotId: "s1" },
      { outputUrl: "/api/generated/films/b.mp4", renderId: "r2", shotId: "s2" },
      { outputUrl: "/api/generated/films/c.mp4", renderId: "r3", shotId: "s9" },
    ]);
    expect(extra.plan).toBeNull();
    expect(extra.issues.some((issue) => issue.path === "renders[2].shotId")).toBe(true);

    const dup = planCodeFilmCompose(contract, [
      { outputUrl: "/api/generated/films/a.mp4", renderId: "r1", shotId: "s1" },
      { outputUrl: "/api/generated/films/a2.mp4", renderId: "r1b", shotId: "s1" },
      { outputUrl: "/api/generated/films/b.mp4", renderId: "r2", shotId: "s2" },
    ]);
    expect(dup.plan).toBeNull();
    expect(dup.issues.some((issue) => issue.message.includes("只能采用一版"))).toBe(true);

    const empty = planCodeFilmCompose(contract, [
      { outputUrl: " ", renderId: "r1", shotId: "s1" },
      { outputUrl: "/api/generated/films/b.mp4", renderId: "r2", shotId: "s2" },
    ]);
    expect(empty.plan).toBeNull();
    expect(empty.issues.some((issue) => issue.path === "renders[0].outputUrl")).toBe(true);
  });
});

describe("codefilm / compose 执行器", () => {
  beforeEach(async () => {
    const { getTestDb } = await import("./helpers/test-db");
    getTestDb().$reset();
  });

  it("挑片：adopted 优先于最近成功；清单按 timeline 顺序、只含采用版本", async () => {
    const film = await makeFilm();
    const s1Old = await doneRender(film.id, "s1");
    const s1New = await doneRender(film.id, "s1");
    const s2 = await doneRender(film.id, "s2");
    expect(await codeFilmRenderRepository.adopt(film.id, "s1", s1Old)).toBe(true);

    const root = mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-"));
    const calls: Array<Array<string>> = [];
    const result = await composeCodeFilm(film, {
      probeDuration: () => Promise.resolve(2),
      root: () => root,
      run: (args) => {
        calls.push(args);
        return Promise.resolve({ code: 0, stderr: "" });
      },
    });

    const args = calls[0] ?? [];
    const listPath = args[args.indexOf("-i") + 1] ?? "";
    const list = await readFile(listPath, "utf8");
    expect(list.trim().split("\n")).toEqual([
      `file '${path.join(root, "films", `${s1Old}.mp4`).replaceAll("\\", "/")}'`,
      `file '${path.join(root, "films", `${s2}.mp4`).replaceAll("\\", "/")}'`,
    ]);
    /* 未采用的 s1New 仍在历史里（不删），但不进清单。 */
    expect((await codeFilmRenderRepository.listByFilm(film.id)).length).toBe(3);
    expect(result.durationSec).toBe(2);
    expect(result.outputUrl).toBe(`/api/generated/films/codefilm_${film.id}.mp4`);
    expect((await codeFilmRepository.findById(film.id))?.finalVideo).toBe(result.outputUrl);
    expect(s1New).not.toBe(s1Old);
    expect(s2.length).toBeGreaterThan(0);
  });

  it("有叠化切点：走 xfade 链，期望时长扣掉转场", async () => {
    const raw = twoShotBlenderContractRaw();
    raw.timeline = { ...raw.timeline, cuts: [{ atFrame: 24, duration: 0.2, kind: "dissolve" }] };
    const film = await codeFilmRepository.createForUser(USER, {
      contract: codeFilmContractSchema.parse(raw),
      title: "叠化",
    });
    await doneRender(film.id, "s1");
    await doneRender(film.id, "s2");
    const calls: Array<Array<string>> = [];
    const result = await composeCodeFilm(film, {
      probeDuration: () => Promise.resolve(1.8),
      root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
      run: (args) => {
        calls.push(args);
        return Promise.resolve({ code: 0, stderr: "" });
      },
    });
    const args = calls[0] ?? [];
    expect(args).toContain("-filter_complex");
    expect(args.join(" ")).toContain("xfade=transition=fade:duration=0.2");
    expect(result.durationSec).toBe(1.8);
  });

  it("混用硬切与叠化：同一条 filter 图里 concat 与 xfade 并存", async () => {
    const raw = twoShotBlenderContractRaw();
    const third = { ...(raw.shots[1] ?? { description: "第三人" }), id: "s3", index: 2 };
    raw.shots = [...raw.shots, third];
    raw.timeline = {
      cuts: [
        { atFrame: 24, kind: "hard" },
        { atFrame: 48, duration: 0.2, kind: "dissolve" },
      ],
      shots: [
        { endFrame: 24, shotId: "s1", startFrame: 0 },
        { endFrame: 48, shotId: "s2", startFrame: 24 },
        { endFrame: 72, shotId: "s3", startFrame: 48 },
      ],
      totalFrames: 72,
    };
    const film = await codeFilmRepository.createForUser(USER, {
      contract: codeFilmContractSchema.parse(raw),
      title: "混切",
    });
    await doneRender(film.id, "s1");
    await doneRender(film.id, "s2");
    await doneRender(film.id, "s3");
    const calls: Array<Array<string>> = [];
    const result = await composeCodeFilm(film, {
      probeDuration: () => Promise.resolve(2.8),
      root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
      run: (args) => {
        calls.push(args);
        return Promise.resolve({ code: 0, stderr: "" });
      },
    });
    const graph = (calls[0] ?? []).join(" ");
    expect(graph).toContain("concat=n=2");
    expect(graph).toContain("xfade=transition=fade:duration=0.2");
    expect(result.durationSec).toBe(2.8);
  });

  it("缺镜：没有可用片段时拒绝合成（带镜头路径）", async () => {
    const film = await makeFilm();
    await doneRender(film.id, "s1");
    await expect(
      composeCodeFilm(film, {
        probeDuration: () => Promise.resolve(1),
        root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
        run: () => Promise.resolve({ code: 0, stderr: "" }),
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("时长不符：实测与各切片之和差超过 0.35s 拒绝交付", async () => {
    const film = await makeFilm();
    await doneRender(film.id, "s1");
    await doneRender(film.id, "s2");
    await expect(
      composeCodeFilm(film, {
        probeDuration: () => Promise.resolve(5),
        root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
        run: () => Promise.resolve({ code: 0, stderr: "" }),
      }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });

  it("ffmpeg 非零退出：错误带 stderr，不回写成片", async () => {
    const film = await makeFilm();
    await doneRender(film.id, "s1");
    await doneRender(film.id, "s2");
    await expect(
      composeCodeFilm(film, {
        probeDuration: () => Promise.resolve(2),
        root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
        run: () => Promise.resolve({ code: 1, stderr: "concat: invalid data" }),
      }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect((await codeFilmRepository.findById(film.id))?.finalVideo).toBeNull();
  });
  it.each(["dusk", "night"] as const)(
    "配乐：musicRef=%s 按成片时长生成 WAV 并二次 mux（aac）",
    async (preset) => {
      const raw = twoShotBlenderContractRaw();
      raw.render = { ...raw.render, musicRef: preset };
      const film = await codeFilmRepository.createForUser(USER, {
        contract: codeFilmContractSchema.parse(raw),
        title: `配乐-${preset}`,
      });
      await doneRender(film.id, "s1");
      await doneRender(film.id, "s2");
      const calls: Array<Array<string>> = [];
      const scores: Array<{ preset: string; seconds: number; wav: string }> = [];
      const result = await composeCodeFilm(film, {
        probeDuration: () => Promise.resolve(2),
        root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
        run: (args) => {
          calls.push(args);
          if (args.includes("aac")) {
            writeFileSync(args.at(-1) ?? "", "muxed");
          }
          return Promise.resolve({ code: 0, stderr: "" });
        },
        score: (seconds, presetArg, wav) => {
          scores.push({ preset: presetArg, seconds, wav });
          return Promise.resolve({ code: 0, stderr: "" });
        },
      });
      expect(scores).toHaveLength(1);
      expect(scores[0]?.preset).toBe(preset);
      expect(scores[0]?.seconds).toBe(2);
      expect(scores[0]?.wav).toContain("score.wav");
      expect(calls).toHaveLength(2);
      const muxArgs = calls[1] ?? [];
      expect(muxArgs.join(" ")).toContain("score.wav");
      expect(muxArgs).toContain("-c:a");
      expect(muxArgs).toContain("aac");
      expect(result.durationSec).toBe(2);
      expect((await codeFilmRepository.findById(film.id))?.finalVideo).toBe(result.outputUrl);
    },
  );

  it("配乐生成失败：拒绝交付且不回写成片", async () => {
    const raw = twoShotBlenderContractRaw();
    raw.render = { ...raw.render, musicRef: "dusk" };
    const film = await codeFilmRepository.createForUser(USER, {
      contract: codeFilmContractSchema.parse(raw),
      title: "配乐失败",
    });
    await doneRender(film.id, "s1");
    await doneRender(film.id, "s2");
    await expect(
      composeCodeFilm(film, {
        probeDuration: () => Promise.resolve(2),
        root: () => mkdtempSync(path.join(os.tmpdir(), "codefilm-compose-")),
        run: () => Promise.resolve({ code: 0, stderr: "" }),
        score: () => Promise.resolve({ code: 2, stderr: "no blender" }),
      }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect((await codeFilmRepository.findById(film.id))?.finalVideo).toBeNull();
  });
});
