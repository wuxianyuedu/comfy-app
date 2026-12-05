// 模型文件定位（#5817）：路径候选 / 目录限定 / 越界防护 / 找不到时的空定位。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  EMPTY_MODEL_FILE,
  enrichModelFiles,
  findModelFile,
  modelScopedProbe,
} from "./model-files.server";

describe("findModelFile —— 目录名 + 文件名 → 磁盘绝对路径", () => {
  it("模型根是 models/：按 <root>/<folder>/<fileName> 命中", async () => {
    const probe = vi.fn((candidate: string) =>
      Promise.resolve(
        candidate === path.join("/models", "loras", "a.safetensors")
          ? { isFile: true, size: 2048 }
          : null,
      ),
    );
    const hit = await findModelFile(["/models"], "loras", "a.safetensors", probe);
    expect(hit).toEqual({
      filePath: path.join("/models", "loras", "a.safetensors"),
      folderPath: path.join("/models", "loras"),
      fileSize: 2048,
    });
  });

  it("根本身就是模型类型目录（共享包写法 loras/）：直接试 <root>/<fileName>", async () => {
    const probe = vi.fn((candidate: string) =>
      Promise.resolve(
        candidate === path.join("/shared/loras", "a.safetensors")
          ? { isFile: true, size: 3 }
          : null,
      ),
    );
    const hit = await findModelFile(["/shared/loras"], "loras", "a.safetensors", probe);
    expect(hit.filePath).toBe(path.join("/shared/loras", "a.safetensors"));
  });

  it("目录不符的根不会误命中根下的同名文件", async () => {
    const direct = path.join("/models", "a.safetensors");
    const probe = vi.fn((candidate: string) =>
      Promise.resolve(candidate === direct ? { isFile: true, size: 1 } : null),
    );
    const hit = await findModelFile(["/models"], "loras", "a.safetensors", probe);
    expect(hit).toEqual(EMPTY_MODEL_FILE);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe.mock.calls[0]?.[0]).toBe(path.join("/models", "loras", "a.safetensors"));
  });

  it("文件名带 .. 的越界路径不探测", async () => {
    const probe = vi.fn(() => Promise.resolve({ isFile: true, size: 1 }));
    const hit = await findModelFile(["/models"], "loras", "../../etc/passwd", probe);
    expect(hit).toEqual(EMPTY_MODEL_FILE);
    expect(probe).not.toHaveBeenCalled();
  });

  it("没有根 / 空文件名时直接回空定位", async () => {
    await expect(findModelFile([], "loras", "a.safetensors")).resolves.toEqual(EMPTY_MODEL_FILE);
    await expect(findModelFile(["/models"], "loras", "  ")).resolves.toEqual(EMPTY_MODEL_FILE);
  });
});

describe("enrichModelFiles —— 列表行补磁盘事实", () => {
  it("根为空时每行三项全 null，不触发探测", async () => {
    const probe = vi.fn();
    const rows = [{ fileName: "a.safetensors", folder: "loras", id: "m1" }];
    const enriched = await enrichModelFiles(rows, "", { probe });
    expect(enriched).toEqual([{ ...rows[0], ...EMPTY_MODEL_FILE }]);
    expect(probe).not.toHaveBeenCalled();
  });

  it("有根时逐行补路径；找不到的行落到空定位", async () => {
    const probe = vi.fn((candidate: string) =>
      Promise.resolve(candidate.endsWith("hit.safetensors") ? { isFile: true, size: 9 } : null),
    );
    const rows = [
      { fileName: "hit.safetensors", folder: "loras", id: "m1" },
      { fileName: "miss.safetensors", folder: "loras", id: "m2" },
    ];
    const enriched = await enrichModelFiles(rows, "/comfy", {
      probe,
      resolveRoots: () => Promise.resolve(["/models"]),
    });
    expect(enriched[0]).toMatchObject({
      filePath: path.join("/models", "loras", "hit.safetensors"),
      fileSize: 9,
    });
    expect(enriched[1]).toMatchObject(EMPTY_MODEL_FILE);
  });
});

describe("modelScopedProbe —— 文件管理器白名单是模型根（#5817）", () => {
  it("根内文件放行、根外文件拒绝；根缺失时全拒", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "model-probe-"));
    const inside = path.join(root, "loras", "a.safetensors");
    fs.mkdirSync(path.dirname(inside), { recursive: true });
    fs.writeFileSync(inside, "x");
    const outside = path.join(os.tmpdir(), "outside-model-file.safetensors");
    fs.writeFileSync(outside, "x");

    const probe = modelScopedProbe([root]);
    expect(probe(inside)).toBe(true);
    expect(probe(outside)).toBe(false);
    expect(modelScopedProbe([])(inside)).toBe(false);
    expect(modelScopedProbe([path.join(root, "missing")])(inside)).toBe(false);

    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  });
});
