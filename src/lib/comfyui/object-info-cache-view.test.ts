/* ── object_info 缓存「查看界面」的数据出口回归 ──
 *
 * 钉住两条行为：① 快照把「基线 / 本机快照 / 合并」三层分别数清楚，并读对基线
 * 的播种版本；② 同名类按 `at` 新鲜度盖过时，来源标记跟着切到 local。
 * 用临时 cwd 造一份受控基线与本机快照，避免依赖仓库里那份真实基线的内容。 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;
let prevCwd: string;

/** 造一份基线：`meta` + 两个类，其中 KSampler 带完整候选定义，ThirdParty 是第三方节点。 */
async function seedBaseline() {
  await mkdir(path.join(root, "src/lib/comfyui"), { recursive: true });
  await writeFile(
    path.join(root, "src/lib/comfyui/object-info-baseline.json"),
    JSON.stringify({
      meta: { comfyuiVersion: "0.45.5", generatedAt: 1000 },
      classes: {
        KSampler: {
          at: 500,
          def: {
            input: { required: { sampler_name: [["euler", "euler_ancestral"], {}] } },
            input_order: { required: ["sampler_name"] },
            python_module: "nodes",
            name: "KSampler",
          },
        },
        ThirdParty: {
          at: 500,
          def: {
            input: { required: { aspect_ratio: [["1:1 (Square)"], {}] } },
            python_module: "custom_nodes/resolution",
            search_aliases: ["应被裁掉"],
            name: "ThirdParty",
          },
        },
      },
    }),
    "utf8",
  );
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "object-info-view-"));
  prevCwd = process.cwd();
  process.chdir(root);
  vi.resetModules();
});

afterEach(async () => {
  process.chdir(prevCwd);
  await rm(root, { recursive: true, force: true });
});

describe("object_info 缓存查看数据出口", () => {
  it("快照分层计数 + 基线版本 + 类来源（基线）", async () => {
    await seedBaseline();
    const mod = await import("./object-info-disk-cache");
    const snap = await mod.getObjectInfoCacheSnapshot();
    expect(snap.baseline.classCount).toBe(2);
    expect(snap.baseline.meta.comfyuiVersion).toBe("0.45.5");
    expect(snap.baseline.meta.generatedAt).toBe(1000);
    expect(snap.local.classCount).toBe(0);
    expect(snap.merged.classCount).toBe(2);
    expect(snap.classes.map((c) => c.name)).toEqual(["KSampler", "ThirdParty"]);
    const ksampler = snap.classes.find((c) => c.name === "KSampler");
    expect(ksampler?.source).toBe("baseline");
    expect(ksampler?.pythonModule).toBe("nodes");
    expect(ksampler?.comboFieldCount).toBe(1);
    const third = snap.classes.find((c) => c.name === "ThirdParty");
    expect(third?.pythonModule).toBe("custom_nodes/resolution");
  });

  it("本机快照按新鲜度盖过时，来源标记切到 local 并报刷新时间", async () => {
    await seedBaseline();
    await mkdir(path.join(root, "data"), { recursive: true });
    await writeFile(
      path.join(root, "data/object-info-cache.json"),
      JSON.stringify({
        classes: {
          ThirdParty: {
            at: 900,
            def: {
              input: { required: { aspect_ratio: [["16:9 (Widescreen)"], {}] } },
              python_module: "custom_nodes/resolution",
            },
          },
        },
      }),
      "utf8",
    );
    const mod = await import("./object-info-disk-cache");
    const snap = await mod.getObjectInfoCacheSnapshot();
    expect(snap.local.classCount).toBe(1);
    expect(snap.local.updatedAt).toBe(900);
    expect(snap.merged.classCount).toBe(2);
    expect(snap.classes.find((c) => c.name === "ThirdParty")?.source).toBe("local");
    expect(snap.classes.find((c) => c.name === "KSampler")?.source).toBe("baseline");
    /* 单类读取拿到的应是盖过之后的定义（16:9，不是基线的 1:1）。 */
    const def = await mod.readCachedObjectInfoClass("ThirdParty");
    expect(def?.input?.required?.["aspect_ratio"]?.[0]).toEqual(["16:9 (Widescreen)"]);
    expect(await mod.readCachedObjectInfoClass("Absent")).toBeNull();
  });
});
