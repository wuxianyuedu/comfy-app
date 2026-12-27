/**
 * 剧本质量确定性分析：篇幅 / 重复 / 可拍性读数与拆场最小判据。
 */
import { describe, expect, it } from "vitest";

import {
  analyzeScriptQuality,
  mergeScriptQualityScores,
  validateScriptScenes,
} from "./script-quality";

const REPEATED_SCRIPT = [
  "场景1 · 天台\nΔ 小满爬上天台，风吹起她的裙摆，她望向远处的霓虹。\nV1 小满：我一定要找到答案。",
  "场景2 · 巷口\nΔ 小满冲进雨夜巷口，雨水打湿她的外套，脚步越来越快。\nV1 小满：别想逃过这一次。",
  "场景3 · 天台\nΔ 小满爬上天台，风吹起她的裙摆，她望向远处的霓虹。\nV1 小满：我一定要找到答案。",
  "场景4 · 巷口\nΔ 小满冲进雨夜巷口，雨水打湿她的外套，脚步越来越快。\nV1 小满：别想逃过这一次。",
].join("\n\n");

describe("validateScriptScenes 拆场最小判据", () => {
  it("只有标题或只有台词的场景判不可拆，并点名具体场次", () => {
    const headingsOnly = validateScriptScenes("## 场景1 · 咖啡馆\n\n## 场景2 · 天台");
    expect(headingsOnly.ok).toBe(false);
    expect(headingsOnly.sceneCount).toBe(2);
    expect(headingsOnly.issues.join("；")).toContain("场景 1");
    expect(headingsOnly.issues.join("；")).toContain("场景 2");
    expect(headingsOnly.issues.join("；")).toContain("缺少可视觉化的动作描述");

    const dialogueOnly = validateScriptScenes("## 场景1 · 咖啡馆\nV1 小满：你终于来了。");
    expect(dialogueOnly.ok).toBe(false);
    expect(dialogueOnly.issues.join("；")).toContain("只有台词");

    expect(validateScriptScenes("   ").ok).toBe(false);
  });

  it("有场景标题且带动作行的剧本可拆", () => {
    const check = validateScriptScenes(
      "## 场景1 · 咖啡馆\nΔ 小满推门而入，雨水顺着伞尖滴落。\nV1 小满：你终于来了。",
    );
    expect(check.ok).toBe(true);
    expect(check.sceneCount).toBe(1);
    expect(check.hasActionByScene).toEqual([true]);
  });
});

describe("analyzeScriptQuality 篇幅 / 重复 / 可拍性", () => {
  it("后半段重复的剧本重复度低分并生成可读缺陷", () => {
    const analysis = analyzeScriptQuality(REPEATED_SCRIPT, { tone: "悬疑", type: "short_video" });
    expect(analysis.sceneCheck.ok).toBe(true);
    expect(analysis.findings.repetition.score).toBeLessThanOrEqual(2);
    expect(analysis.findings.repetition.note).toContain("高度重复");
    expect(analysis.issues.join("；")).toContain("重复度低");
    expect(analysis.summary).toContain("重复度（repetition）");
  });

  it("篇幅失控（超长、场次过多、单场过长）判低分", () => {
    const overlong = Array.from(
      { length: 12 },
      (_, index) =>
        `场景${index + 1} · 地点${index + 1}\nΔ ${"小满在暴雨里奔跑并回头张望。".repeat(110)}`,
    ).join("\n\n");
    const analysis = analyzeScriptQuality(overlong, { type: "short_video" });
    expect(analysis.findings.lengthPacing.score).toBeLessThanOrEqual(2);
    expect(analysis.findings.lengthPacing.note).toMatch(/篇幅|场数|单场/);
    expect(analysis.issues.join("；")).toContain("篇幅与节奏");
  });

  it("可拍性随拆场结果给分：合法场景高分、不可拆低分", () => {
    const valid = analyzeScriptQuality(
      "## 场景1 · 咖啡馆\nΔ 小满推门而入，雨水顺着伞尖滴落，她环顾四周。",
      { type: "short_video", tone: "日常" },
    );
    expect(valid.findings.filmability.score).toBeGreaterThanOrEqual(3);
    expect(valid.findings.repetition.score).toBe(5);

    const invalid = analyzeScriptQuality("## 场景1 · 咖啡馆\nV1 小满：你来了。", {
      type: "short_video",
    });
    expect(invalid.sceneCheck.ok).toBe(false);
    expect(invalid.findings.filmability.score).toBeLessThanOrEqual(2);
    expect(invalid.issues.join("；")).toContain("可拍性");
  });

  it("显式目标片长参与篇幅预算；无显式目标时按项目类型默认值", () => {
    const script = "## 场景1 · 咖啡馆\nΔ 小满推门而入，雨水顺着伞尖滴落。";
    const shortTarget = analyzeScriptQuality(script, {
      targetDurationSec: 1,
      type: "short_video",
    });
    const normalTarget = analyzeScriptQuality(script, { type: "short_video" });
    expect(shortTarget.targetDurationSec).toBe(1);
    expect(normalTarget.targetDurationSec).toBe(60);
  });
});

describe("mergeScriptQualityScores 确定性上限", () => {
  it("模型给更高分时落到确定性上限，模型给更低分时保留模型依据", () => {
    const analysis = analyzeScriptQuality(REPEATED_SCRIPT, { type: "short_video" });
    const merged = mergeScriptQualityScores(
      {
        repetition: { score: 5, note: "模型认为没问题" },
        structure: { score: 4, note: "结构稳" },
        lengthPacing: { score: 1, note: "模型认为太长" },
      },
      analysis.findings,
    );
    expect(merged["repetition"]?.score).toBe(analysis.findings.repetition.score);
    expect(merged["repetition"]?.note).toBe(analysis.findings.repetition.note);
    expect(merged["structure"]).toEqual({ score: 4, note: "结构稳" });
    expect(merged["lengthPacing"]).toEqual({ score: 1, note: "模型认为太长" });
    expect(merged["filmability"]?.score).toBe(analysis.findings.filmability.score);
  });
});
