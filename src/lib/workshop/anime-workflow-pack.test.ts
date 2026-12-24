/**
 * 漫剧推荐工作流包分析（ISSUE #5219）：模式识别、必需节点缺件与依赖清单的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  analyzeAnimeWorkflowPack,
  ANIME_PACK_MODES,
  ANIME_RECOMMENDED_PACKS,
  ANIME_PACK_ROLES,
  checkAnimePackReadiness,
  recommendedAnimePackById,
} from "./anime-workflow-pack";

const pack = (types: Array<string>, meta?: Record<string, unknown>) => ({
  meta,
  nodes: types.map((type, i) => ({
    id: i,
    inputs: i === 0 ? { ckpt_name: "model.safetensors" } : {},
    type,
  })),
});

describe("ANIME_PACK_MODES", () => {
  it("词表按字典序，判据与展示同源", () => {
    expect([...ANIME_PACK_MODES]).toEqual(["FLF2V", "I2V", "T2V"]);
  });
});

describe("analyzeAnimeWorkflowPack", () => {
  it("显式 meta.mode 优先，命中模式且节点齐全 → ok", () => {
    const result = analyzeAnimeWorkflowPack(
      pack(["CLIPTextEncode", "EmptyLatentImage", "KSampler", "VAEDecode"], { mode: "t2v" }),
    );
    expect(result).toMatchObject({
      dependencies: ["ckpt_name:model.safetensors"],
      missingNodes: [],
      mode: "T2V",
      ok: true,
      requiredNodes: ["CLIPTextEncode", "EmptyLatentImage", "KSampler", "VAEDecode"],
    });
    expect(result.purpose).toContain("文生视频");
  });

  it("从节点名识别 I2V，缺首帧加载节点时点名", () => {
    const result = analyzeAnimeWorkflowPack(
      pack(["CLIPTextEncode", "KSampler", "VAEDecode", "I2VGen"]),
    );
    expect(result.mode).toBe("I2V");
    expect(result.missingNodes).toEqual(["LoadImage"]);
    expect(result.ok).toBe(false);
  });

  it("FLF2V 的首尾帧变体也能识别", () => {
    const result = analyzeAnimeWorkflowPack(
      pack(["FirstLastFrameNode", "CLIPTextEncode", "KSampler", "LoadImage", "VAEDecode"]),
    );
    expect(result.mode).toBe("FLF2V");
    expect(result.ok).toBe(true);
  });

  it("脏形状按无法判定返回，不抛", () => {
    expect(analyzeAnimeWorkflowPack(null)).toMatchObject({ mode: null, ok: false });
    expect(analyzeAnimeWorkflowPack({ nodes: "x" })).toMatchObject({
      dependencies: [],
      missingNodes: [],
      mode: null,
      purpose: "未识别出漫剧镜头模式",
    });
  });
});

describe("ANIME_RECOMMENDED_PACKS", () => {
  it("四类角色齐全，每包都带许可证 / 显存 / 模型大小 / 必需节点 / 下载地址", () => {
    expect(ANIME_RECOMMENDED_PACKS.map((item) => item.role)).toEqual([...ANIME_PACK_ROLES]);
    for (const item of ANIME_RECOMMENDED_PACKS) {
      expect(item.license.length).toBeGreaterThan(0);
      expect(item.vramGb).toBeGreaterThan(0);
      expect(item.modelSizeGb).toBeGreaterThan(0);
      expect(item.requiredNodes.length).toBeGreaterThan(0);
      expect(item.models.length).toBeGreaterThan(0);
      expect(item.downloadUrl).toMatch(/^https:\/\//);
      expect(recommendedAnimePackById(item.id)).toEqual(item);
    }
    expect(recommendedAnimePackById("missing")).toBeNull();
  });
});

describe("checkAnimePackReadiness", () => {
  const imagePack = ANIME_RECOMMENDED_PACKS[0]!;

  it("节点 / 模型 / 显存 / 磁盘都满足 → runnable", () => {
    const res = checkAnimePackReadiness(imagePack, {
      installedNodes: imagePack.requiredNodes,
      installedModels: imagePack.models,
      diskFreeGb: 100,
      vramGb: 24,
    });
    expect(res).toMatchObject({
      disk: { free_gb: 100, ok: true, required_gb: imagePack.modelSizeGb },
      missing_models: [],
      missing_nodes: [],
      runnable: true,
      vram: { available_gb: 24, ok: true, required_gb: imagePack.vramGb },
    });
    expect(res.install_hint).toContain("可直接下载并导入");
  });

  it("缺节点 / 缺模型 / 显存或磁盘不足 → 逐条点名并给安装指引", () => {
    const res = checkAnimePackReadiness(imagePack, {
      installedNodes: imagePack.requiredNodes.filter((name) => name !== "KSampler"),
      installedModels: [],
      diskFreeGb: 1,
      vramGb: 4,
    });
    expect(res.runnable).toBe(false);
    expect(res.missing_nodes).toEqual(["KSampler"]);
    expect(res.missing_models).toEqual(imagePack.models);
    expect(res.vram.ok).toBe(false);
    expect(res.disk.ok).toBe(false);
    expect(res.install_hint).toContain("ComfyUI Manager");
    expect(res.install_hint).toContain("显存不足");
    expect(res.install_hint).toContain("磁盘空间不足");
  });

  it("探针不可用（null）保守判不可运行，不冒充通过", () => {
    const res = checkAnimePackReadiness(imagePack, {
      installedNodes: null,
      installedModels: null,
      diskFreeGb: null,
      vramGb: null,
    });
    expect(res.runnable).toBe(false);
    expect(res.vram.available_gb).toBeNull();
    expect(res.disk.free_gb).toBeNull();
  });
});
