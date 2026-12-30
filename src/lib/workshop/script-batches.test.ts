import { describe, expect, it } from "vitest";

import { buildExtractCharactersMessages } from "./character-extract-prompt";
import {
  allocateBatchTargetDurationSec,
  findScriptSceneByHeading,
  planScriptExtraction,
  runScriptExtraction,
  splitScriptScenes,
} from "./script-parser";
import { buildExtractShotsMessages } from "./script-parse";

/** 造一份 6 场、总长约 2 万字的剧本，每场带独有的角色与镜头标记。 */
function buildLongSixSceneScript(): string {
  const scenes: Array<string> = [];
  for (let i = 1; i <= 6; i++) {
    const heading = `## 场景${i} · 第${i}场`;
    const body = `独有标记${i}。角色${i}号在本场登场并完成第${i}个动作。${"剧情".repeat(1650)}`;
    scenes.push(`${heading}\n${body}`);
  }
  return scenes.join("\n\n");
}

describe("长剧本按场景分批", () => {
  it("20000 字符 6 场剧本切成 6 个场景，分成多批且每批不超过 8000 字符", () => {
    const script = buildLongSixSceneScript();
    expect(script.length).toBeGreaterThan(20_000);
    expect(splitScriptScenes(script)).toHaveLength(6);
    const plan = planScriptExtraction(script);
    expect(plan.batches.length).toBeGreaterThan(1);
    expect(plan.notice).toBe("");
    expect(plan.processedScenes).toBe(6);
    expect(plan.unprocessedScenes).toEqual([]);
    for (const batch of plan.batches) {
      expect(batch.text.length).toBeLessThanOrEqual(8000);
    }
    expect(plan.batches.at(-1)?.sceneOrders).toContain(6);
  });

  it("角色提取通道能拿到第 6 场的角色，后续批次带上一场前情摘要", async () => {
    const script = buildLongSixSceneScript();
    const contents: Array<string> = [];
    const { items, plan } = await runScriptExtraction(script, (batch, meta) => {
      const [, user] = buildExtractCharactersMessages(batch.text, {
        partLabel: meta.label,
        previousSummary: batch.previousSummary,
        projectType: "animation",
      });
      const raw = user?.content;
      const content = typeof raw === "string" ? raw : "";
      contents.push(content);
      return Promise.resolve([content]);
    });
    expect(plan.notice).toBe("");
    expect(items.some((text) => text.includes("角色6号"))).toBe(true);
    expect(contents.some((text) => text.includes("独有标记6"))).toBe(true);
    expect(contents.filter((text) => text.includes("前情摘要（上一场）：")).length).toBeGreaterThan(
      0,
    );
  });

  it("分镜提取通道能拿到第 6 场的镜头", async () => {
    const script = buildLongSixSceneScript();
    const { items } = await runScriptExtraction(script, (batch, meta) => {
      const [, user] = buildExtractShotsMessages(batch.text, ["角色1号"], {
        partLabel: meta.label,
        previousSummary: batch.previousSummary,
        projectType: "animation",
      });
      const raw = user?.content;
      return Promise.resolve([typeof raw === "string" ? raw : ""]);
    });
    const all = items.join("\n");
    expect(all).toContain("独有标记6");
    expect(all).toContain("第6个动作");
  });

  it("单场超过 8000 字时截断该场、停止后续场景，并给出可见提示", () => {
    const script = `场景1 · 超长\n${"甲".repeat(9000)}\n\n场景2 · 后面\n乙`;
    const plan = planScriptExtraction(script);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]?.sceneOrders).toEqual([1]);
    expect(plan.batches[0]?.text.length).toBe(8000);
    expect(plan.truncatedScene).toBe(1);
    expect(plan.unprocessedScenes).toEqual([2]);
    expect(plan.notice).toContain("第 1 场之后未处理");
    expect(plan.notice).toContain("只处理了前 1 个场景");
    expect(plan.notice).toContain("共 2 场");
  });

  it("分批时长预算按字数比例分摊到各批，最后一批兜底保证总和不漂移", () => {
    const batches = [
      { sceneOrders: [1], text: "a".repeat(1000) },
      { sceneOrders: [2], text: "b".repeat(3000) },
      { sceneOrders: [3, 4], text: "c".repeat(6000) },
    ];
    const b1 = allocateBatchTargetDurationSec(100, batches, 0);
    const b2 = allocateBatchTargetDurationSec(100, batches, 1);
    const b3 = allocateBatchTargetDurationSec(100, batches, 2);
    expect(b1?.batchTargetSec).toBe(10);
    expect(b2?.batchTargetSec).toBe(30);
    expect(b3?.batchTargetSec).toBe(60);
    expect((b1?.batchTargetSec ?? 0) + (b2?.batchTargetSec ?? 0) + (b3?.batchTargetSec ?? 0)).toBe(
      100,
    );
    expect(b2?.shareLabel).toContain("按字数比例分配");
    expect(b2?.shareLabel).toContain("共 3 批");
  });

  it("单批不分摊全片时长预算", () => {
    const batches = [{ sceneOrders: [1], text: "a".repeat(1000) }];
    expect(allocateBatchTargetDurationSec(100, batches, 0)).toBeNull();
  });

  it("按镜头场景标题找回对应剧本块，且能忽略空白与大小写差异", () => {
    const script = buildLongSixSceneScript();
    const scene = findScriptSceneByHeading(script, "场景 6 · 第6场");
    expect(scene?.order).toBe(6);
    expect(scene?.text).toContain("独有标记6");
  });
});
