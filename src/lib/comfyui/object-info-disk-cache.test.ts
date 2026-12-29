/* ── object_info 两层磁盘缓存（编译期基线 + 本机快照）──
 *
 * 这组回归钉住派值侧的「离线兜底」：ComfyUI 不可达时，COMBO 候选从基线 /
 * 本机快照回落，派值不再落成短标签（表现为「工作流校验未通过」）。
 * 本机缓存文件经 `COMFY_APP_DATA_DIR` 指到临时目录，不碰仓库 data/。 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
/* COMBO 解析器的「本地模型候选」在这一组里不测；直接桩掉，切断 models → db → env
 * 的加载链（与 object-info-classes.test.ts 同一口径）。 */
vi.mock("~/lib/models", () => ({
  localModelFileNames: vi.fn(() => Promise.resolve([])),
}));
vi.mock("~/lib/model-types", () => ({
  modelFoldersForField: vi.fn(() => []),
}));

import {
  persistObjectInfoClasses,
  readAllCachedObjectInfo,
  readCachedObjectInfoClasses,
} from "./object-info-disk-cache";
import { createObjectInfoResolvers } from "./workflow-detail-combo";

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "object-info-cache-"));
  process.env["COMFY_APP_DATA_DIR"] = tempRoot;
});

afterEach(async () => {
  delete process.env["COMFY_APP_DATA_DIR"];
  vi.unstubAllGlobals();
  await rm(tempRoot, { recursive: true, force: true });
});

import type { ObjectInfoClassDef, ObjectInfoInputSpec } from "~/lib/comfyui/raw";

const defOf = (comboOptions: Array<string>): ObjectInfoClassDef => {
  const spec: ObjectInfoInputSpec = [comboOptions, {}];
  return { input: { required: { aspect_ratio: spec } } };
};

describe("object-info-disk-cache", () => {
  it("persist → read 往返：逐类读、全量读都拿得到", async () => {
    persistObjectInfoClasses({ TestOnlyClass: defOf(["1:1 (Square)"]) });
    const picked = await readCachedObjectInfoClasses(["TestOnlyClass", "Absent"]);
    expect(Object.keys(picked ?? {})).toEqual(["TestOnlyClass"]);
    expect(picked?.["TestOnlyClass"]?.input?.required?.["aspect_ratio"]?.[0]).toEqual([
      "1:1 (Square)",
    ]);
    const all = await readAllCachedObjectInfo();
    expect(Object.keys(all ?? {})).toContain("TestOnlyClass");
  });

  it("createObjectInfoResolvers：在线拉取失败时回落缓存，COMBO 候选照常解析", async () => {
    persistObjectInfoClasses({ OfflineClass: defOf(["16:9 (Widescreen)"]) });
    /* ComfyUI 不可达：所有按类请求都失败。 */
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve({}) })),
    );
    const resolvers = createObjectInfoResolvers(["OfflineClass"]);
    expect(await resolvers.comboOptionsForClassField("OfflineClass", "aspect_ratio")).toEqual([
      "16:9 (Widescreen)",
    ]);
  });
});
