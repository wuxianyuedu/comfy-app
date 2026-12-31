/* sequential-await: 用例按两个 skill 顺序写入同一项目并收集对照结果 */
/**
 * FR-AG-03 Skill 驱动阶段策略的 run 链路验证：
 * 同一项目换两个内置动漫 skill → 分镜提示词与逐镜生图负向词 / 画幅不同，动作序列不变；
 * 用户新增 skill 无需改代码即可被 run 读取；缺失 skill 明示回落。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 生成的剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory29(
    getLLMConfig,
    completeLLM,
    completeLLMStructured,
  ),
);
vi.mock("~/lib/llm/prompts", () => ({
  buildScriptMarkdownMessages: (_meta: unknown, idea: string) => [
    { role: "user", content: `idea:${idea}` },
  ],
}));
const synthesizeFirstFrame = vi.hoisted(() => {
  let count = 0;
  return vi.fn((_opts: Record<string, unknown>) => {
    count += 1;
    return Promise.resolve({
      imageUrl: `/api/generated/skill-${count}.png`,
      taskId: `task-skill-${count}`,
    });
  });
});
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
vi.mock("~/server/film/preview", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory11(),
);
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(() => Promise.resolve({ id: "film-1", shots: 1 })),
  startFilm: vi.fn(() => Promise.resolve()),
}));
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
import { skillRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import {
  normalizeProductionRun,
  planNextRunAction,
  toRunView,
  type RunAction,
} from "~/lib/production/run-types";
import { skillsSeedAnimeStage } from "~/lib/skills/skills-seed-anime-stage";
import { execCharacterRefs } from "~/server/agent/run-character-refs";
import { filmOptionsFromRun } from "~/server/agent/run-film-options";
import { execImages } from "~/server/agent/run-images";
import { execScript, execStoryboard } from "~/server/agent/run-engine-execs-script";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-skill-run";
const PROJ = "proj_skill_run";

const SCRIPT = `## 场景1 · 天台
Δ 小满回头，雨夜霓虹映在脸上。`;

const CHARACTER = { id: "c1", name: "小满", styleTags: [] };

async function seed(
  content: Partial<{
    characters: Array<unknown>;
    scriptMarkdown: string;
    shots: Array<unknown>;
  }>,
  run: Record<string, unknown>,
) {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "animation",
    tone: "热血",
    logline: "",
    scriptMarkdown: content.scriptMarkdown ?? "",
    scenes: [],
    characters: content.characters ?? [],
    shots: content.shots ?? [],
    progress: { stage: "script", rendered: false },
  });
  const base = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))?.run);
  await productionRepository.updateRun(USER, PROJ, { ...base, ...run });
}

async function seededRow() {
  const row = await productionRepository.getForUser(USER, PROJ);
  if (!row) {
    throw new Error("生产数据未写入");
  }
  return row;
}

function firstShot(row: Awaited<ReturnType<typeof seededRow>>): Record<string, unknown> {
  const shots = row.shots;
  const shot = Array.isArray(shots) ? shots[0] : null;
  if (!isRecord(shot)) {
    throw new Error("镜头未写入");
  }
  return shot;
}

function lastCallArg(fn: { mock: { calls: Array<Array<unknown>> } }): Record<string, unknown> {
  const call = fn.mock.calls.at(-1);
  const arg = call?.[0];
  if (!isRecord(arg)) {
    throw new Error("调用参数不是对象");
  }
  return arg;
}

beforeEach(async () => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "skill@test.dev" });
  await skillRepository.ensureBuiltIns(skillsSeedAnimeStage);
});

describe("run 引擎 · Skill 阶段策略", () => {
  it("同一项目两个 skill：分镜提示词不同，动作序列不变", async () => {
    const shotFixture = {
      anchors: {},
      cameraMove: "static",
      characterNames: ["小满"],
      description: "小满回头，雨夜霓虹映在脸上",
      dialogue: "",
      durationSec: 3,
      negativeHints: [],
      promptHints: { exposure: "", light: "", texture: "" },
      sceneHeading: "场景1 · 天台",
      shotType: "close",
    };
    completeLLMStructured.mockResolvedValue([shotFixture]);
    const results: Array<{
      messages: string;
      nextAction: RunAction;
      prompt: string;
    }> = [];
    for (const slug of ["anime-cel-tv", "anime-3d-cel-stage"]) {
      await seed(
        { characters: [CHARACTER], scriptMarkdown: SCRIPT },
        { approvalMode: "auto", skillSlug: slug, status: "running" },
      );
      const row = await seededRow();
      const run = normalizeProductionRun(row.run);
      const res = await execStoryboard(USER, PROJ, run, row);
      expect(res.ok).toBe(true);
      const messages = JSON.stringify(completeLLMStructured.mock.calls.at(-1)?.[1]);
      const after = await seededRow();
      const shot = firstShot(after);
      results.push({
        messages,
        prompt: String(shot["prompt"]),
        nextAction: planNextRunAction(toRunView(after), run),
      });
    }
    expect(results[0]?.messages).toContain("赛璐璐 TV 动画");
    expect(results[0]?.messages).toContain("classic TV cel animation");
    expect(results[1]?.messages).toContain("三渲二");
    expect(results[1]?.messages).toContain("3D cel-shaded anime");
    expect(results[0]?.messages).not.toBe(results[1]?.messages);
    expect(results[0]?.prompt).toContain("classic TV cel animation");
    expect(results[1]?.prompt).toContain("3D cel-shaded anime");
    expect(results[0]?.prompt).not.toBe(results[1]?.prompt);
    expect(results[0]?.nextAction.kind).toBe("render_images");
    expect(results[1]?.nextAction.kind).toBe("render_images");
    const shotCount = (action: RunAction | undefined): number =>
      action?.kind === "render_images" ? action.shotIds.length : -1;
    expect(shotCount(results[1]?.nextAction)).toBe(shotCount(results[0]?.nextAction));
  });

  it("逐镜生图：负向词与画幅来自 skill，两个 skill 产出不同；缺失 skill 明示回落", async () => {
    const shot = {
      id: "a",
      index: 0,
      prompt: "小满回头",
      description: "小满回头，雨夜霓虹映在脸上",
      characterIds: ["c1"],
      duration: 3,
      rev: 0,
      params: {},
    };
    const captured: Array<{ negative: string; size: unknown }> = [];
    for (const slug of ["anime-cel-tv", "anime-vertical-drama"]) {
      await seed(
        { characters: [CHARACTER], scriptMarkdown: SCRIPT, shots: [shot] },
        { imageWorkflowId: "wf_img", skillSlug: slug, status: "running" },
      );
      const row = await seededRow();
      const res = await execImages(USER, PROJ, normalizeProductionRun(row.run), row, {
        shotIds: ["a"],
        view: toRunView(row),
      });
      expect(res.ok).toBe(true);
      const arg = lastCallArg(synthesizeFirstFrame);
      captured.push({ negative: String(arg["negative"]), size: arg["size"] });
    }
    expect(captured[0]?.negative).toContain("3d render");
    expect(captured[1]?.negative).toContain("horizontal widescreen");
    expect(captured[0]?.negative).not.toBe(captured[1]?.negative);
    expect(captured[0]?.size).toMatchObject({ ratio: "2:3" });
    expect(captured[1]?.size).toMatchObject({ ratio: "9:16 竖屏" });

    await seed(
      { characters: [CHARACTER], scriptMarkdown: SCRIPT, shots: [shot] },
      { imageWorkflowId: "wf_img", skillSlug: "missing-skill", status: "running" },
    );
    const row = await seededRow();
    const res = await execImages(USER, PROJ, normalizeProductionRun(row.run), row, {
      shotIds: ["a"],
      view: toRunView(row),
    });
    expect(res.ok).toBe(true);
    expect(res.warnings?.some((w) => w.includes("Skill 策略回落"))).toBe(true);
  });

  it("剧本阶段注入 skill 风格约束块；角色定妆照按 skill 张数生成并带风格提示词 / 负向词", async () => {
    await seed(
      { characters: [], scriptMarkdown: "" },
      {
        approvalMode: "auto",
        imageWorkflowId: "wf_img",
        skillSlug: "anime-3d-cel-stage",
        status: "running",
      },
    );
    const row = await seededRow();
    const scriptRun = normalizeProductionRun(row.run);
    const scriptRes = await execScript(USER, PROJ, scriptRun, row);
    expect(scriptRes.ok).toBe(true);
    const scriptMessages = JSON.stringify(completeLLM.mock.calls.at(-1)?.[1]);
    expect(scriptMessages).toContain("Skill 风格约束（三渲二）");
    expect(scriptMessages).toContain("3D cel-shaded anime");

    await seed(
      { characters: [CHARACTER], scriptMarkdown: SCRIPT },
      {
        approvalMode: "auto",
        imageWorkflowId: "wf_img",
        skillSlug: "anime-3d-cel-stage",
        status: "running",
      },
    );
    synthesizeFirstFrame.mockClear();
    const portraitRow = await seededRow();
    const portraitRes = await execCharacterRefs(
      USER,
      PROJ,
      normalizeProductionRun(portraitRow.run),
      portraitRow,
    );
    expect(portraitRes.ok).toBe(true);
    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(3);
    for (const call of synthesizeFirstFrame.mock.calls) {
      const opts = call[0];
      expect(String(opts["prompt"])).toContain("3D cel-shaded anime");
      expect(String(opts["prompt"])).toContain("single character only, solo");
      expect(String(opts["prompt"])).toContain("full-body standing pose, front view");
      expect(String(opts["prompt"])).toContain("plain solid color background");
      expect(String(opts["prompt"])).not.toContain("mood:");
      expect(String(opts["negative"])).toContain("2d hand-drawn");
      expect(String(opts["negative"])).toContain("multiple people");
      expect(opts["size"]).toEqual({ ratio: "2:3", clarity: "1M", multiple: 64 });
    }
    const after = await seededRow();
    const characters = Array.isArray(after.characters) ? after.characters : [];
    const first = characters[0];
    const portraits =
      isRecord(first) && Array.isArray(first["portraits"]) ? first["portraits"] : [];
    expect(portraits).toHaveLength(3);
  });

  it("新增用户 skill 记录无需改代码：run 立即读取其提示词与负向词；成片风格锚跟随 skillSlug", async () => {
    await skillRepository.createUserSkill({
      name: "自定义水彩漫剧",
      slug: "custom-watercolor",
      description: "用户自建",
      icon: "sparkles",
      category: "style",
      promptTemplate: "custom watercolor anime, {subject}",
      negativePrompt: "custom forbidden",
      sortOrder: 1,
      tags: ["自定义"],
    });
    const run = normalizeProductionRun({
      imageWorkflowId: "wf_img",
      skillSlug: "custom-watercolor",
      status: "running",
    });
    await seed(
      {
        characters: [CHARACTER],
        scriptMarkdown: SCRIPT,
        shots: [
          {
            id: "a",
            index: 0,
            prompt: "小满回头",
            description: "小满回头，雨夜霓虹映在脸上",
            characterIds: ["c1"],
            duration: 3,
            rev: 0,
            params: {},
          },
        ],
      },
      { imageWorkflowId: "wf_img", skillSlug: "custom-watercolor", status: "running" },
    );
    const row = await seededRow();
    const res = await execImages(USER, PROJ, run, row, {
      shotIds: ["a"],
      view: toRunView(row),
    });
    expect(res.ok).toBe(true);
    const arg = lastCallArg(synthesizeFirstFrame);
    expect(String(arg["prompt"])).toContain("custom watercolor anime");
    expect(String(arg["negative"])).toContain("custom forbidden");
    expect(filmOptionsFromRun(run).styleSlug).toBe("custom-watercolor");
  });
});
