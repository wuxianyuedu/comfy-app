/**
 * FR-TM-06 项目包 v2 清单 / 完整性校验（篡改、缺件、未登记文件）/ v1 兼容 / CAS 导入计划契约。
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { isPlainRecord } from "~/lib/is-record";

import {
  asProjectRecord,
  buildImportAssetPlan,
  buildProjectPackage,
  parseProjectPackage,
  pickProductionSnapshot,
  projectPackageFileName,
  reviewPackageFileName,
} from "./project-package";
import { readZip } from "./zip";

const enc = new TextEncoder();
const dec = new TextDecoder();

function sha256Of(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

const png = new Uint8Array([1, 2, 3]);

async function goodV2Files(): Promise<Map<string, Uint8Array>> {
  return await readZip(
    buildProjectPackage({
      assetBytes: new Map([["/api/generated/projects/p/t/a.png", png]]),
      exportedAt: "2026-12-25T00:00:00.000Z",
      production: {
        title: "片名",
        scriptMarkdown: "# 剧本",
        shots: [
          { id: "s1", imageUrl: "/api/generated/projects/p/t/a.png" },
          { id: "s2", imageUrl: "/api/generated/missing.png" },
        ],
      },
      project: {
        name: "项目 A",
        nodes: [{ id: "n1", data: { resultPath: "/api/generated/projects/p/t/a.png" } }],
        edges: [],
      },
      projectId: "p1",
    }).zip,
  );
}

async function goodV2NoAssetFiles(): Promise<Map<string, Uint8Array>> {
  return await readZip(
    buildProjectPackage({
      assetBytes: new Map(),
      exportedAt: "2026-12-25T00:00:00.000Z",
      projectId: "p1",
      project: { name: "N", nodes: [], edges: [] },
      production: {},
    }).zip,
  );
}

function downgradeToV1(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const manifest: unknown = JSON.parse(dec.decode(files.get("manifest.json")));
  if (!isPlainRecord(manifest)) {
    throw new Error("测试夹具 manifest 不是对象");
  }
  manifest["version"] = 1;
  delete manifest["files"];
  const assets: Array<unknown> = Array.isArray(manifest["assets"]) ? manifest["assets"] : [];
  manifest["assets"] = assets.map((asset) => {
    if (!isPlainRecord(asset)) {
      return asset;
    }
    return { path: asset["path"], url: asset["url"] };
  });
  files.set("manifest.json", enc.encode(JSON.stringify(manifest)));
  return files;
}

describe("项目包 v2", () => {
  it("production 快照只取内容列", () => {
    expect(pickProductionSnapshot(null)).toEqual({});
    expect(
      pickProductionSnapshot({
        title: "片名",
        shots: [1],
        run: { status: "running" },
        userId: "u",
        unknown: "x",
      }),
    ).toEqual({ title: "片名", shots: [1] });
    expect(asProjectRecord({ a: 1 })).toEqual({ a: 1 });
    expect(asProjectRecord([])).toBeNull();
  });

  it("打包 → 解析往返；assets 带 sha256 / size，files 覆盖项目与生产清单", async () => {
    const result = buildProjectPackage({
      assetBytes: new Map([["/api/generated/projects/p/t/a.png", png]]),
      exportedAt: "2026-12-25T00:00:00.000Z",
      production: {
        title: "片名",
        scriptMarkdown: "# 剧本",
        shots: [
          { id: "s1", imageUrl: "/api/generated/projects/p/t/a.png" },
          { id: "s2", imageUrl: "/api/generated/missing.png" },
        ],
      },
      project: {
        name: "项目 A",
        nodes: [{ id: "n1", data: { resultPath: "/api/generated/projects/p/t/a.png" } }],
        edges: [],
      },
      projectId: "p1",
    });
    expect(result.missingAssets).toEqual(["/api/generated/missing.png"]);
    expect(result.manifest.version).toBe(2);
    expect(result.manifest.assets).toEqual([
      {
        url: "/api/generated/projects/p/t/a.png",
        path: "assets/001-a.png",
        sha256: sha256Of(png),
        size: 3,
      },
    ]);
    expect(result.manifest.files.map((file) => file.path)).toEqual([
      "project.json",
      "production.json",
    ]);
    const files = await readZip(result.zip);
    const parsed = parseProjectPackage(files);
    expect(parsed.project.name).toBe("项目 A");
    expect(parsed.production.title).toBe("片名");
    expect(parsed.manifest.assets).toEqual(result.manifest.assets);
    expect(parsed.assets.get("assets/001-a.png")).toEqual(png);
  });

  it("同名文件名冲突时追加序号；无扩展名补 png", () => {
    const result = buildProjectPackage({
      assetBytes: new Map([
        ["/api/generated/a/x.png", png],
        ["/api/generated/b/x.png", png],
        ["/api/generated/c/noext", png],
      ]),
      exportedAt: "2026-12-25T00:00:00.000Z",
      projectId: "p1",
      project: {
        name: "N",
        nodes: ["/api/generated/a/x.png", "/api/generated/b/x.png", "/api/generated/c/noext"],
        edges: [],
      },
      production: {},
    });
    expect(result.manifest.assets.map((asset) => asset.path)).toEqual([
      "assets/001-x.png",
      "assets/002-x.png",
      "assets/003-noext.png",
    ]);
  });

  it("v2 篡改资产或 manifest 哈希会被拒并指出文件", async () => {
    const tamperedAsset = await goodV2Files();
    tamperedAsset.set("assets/001-a.png", new Uint8Array([9, 9, 9]));
    expect(() => parseProjectPackage(tamperedAsset)).toThrow("assets/001-a.png");
    expect(() => parseProjectPackage(tamperedAsset)).toThrow("哈希不符");

    const tamperedManifest = await goodV2Files();
    const manifest: unknown = JSON.parse(dec.decode(tamperedManifest.get("manifest.json")));
    if (!isPlainRecord(manifest) || !Array.isArray(manifest["assets"])) {
      throw new Error("测试夹具 manifest 不是对象");
    }
    const assets: Array<unknown> = manifest["assets"];
    const first = assets[0];
    if (!isPlainRecord(first)) {
      throw new Error("测试夹具资产不是对象");
    }
    first["sha256"] = "0".repeat(64);
    tamperedManifest.set("manifest.json", enc.encode(JSON.stringify(manifest)));
    expect(() => parseProjectPackage(tamperedManifest)).toThrow("assets/001-a.png");
    expect(() => parseProjectPackage(tamperedManifest)).toThrow("哈希不符");

    const tamperedProduction = await goodV2Files();
    tamperedProduction.set("production.json", enc.encode("{}"));
    expect(() => parseProjectPackage(tamperedProduction)).toThrow("production.json");
    expect(() => parseProjectPackage(tamperedProduction)).toThrow(/哈希不符|大小不符/);
  });

  it("v2 缺件逐条列出并拒绝；未登记文件也拒绝", async () => {
    const missingAsset = await goodV2Files();
    missingAsset.delete("assets/001-a.png");
    expect(() => parseProjectPackage(missingAsset)).toThrow(
      /缺少清单里登记的资产\/文件：assets\/001-a\.png/,
    );

    const missingProduction = await goodV2Files();
    missingProduction.delete("production.json");
    expect(() => parseProjectPackage(missingProduction)).toThrow("production.json");

    const extra = await goodV2Files();
    extra.set("assets/extra.png", png);
    expect(() => parseProjectPackage(extra)).toThrow("包含未登记文件：assets/extra.png");
  });

  it("解析器拒收错格式 / 坏 manifest / 越界资产 / 未支持版本", () => {
    const manifest = (patch: Record<string, unknown>) =>
      enc.encode(
        JSON.stringify({
          format: "comfy-app-project-package",
          version: 1,
          projectId: "p1",
          projectName: "N",
          assets: [],
          missingAssets: [],
          exportedAt: "",
          ...patch,
        }),
      );
    expect(() => parseProjectPackage(new Map())).toThrow("缺少 manifest.json");
    expect(() => parseProjectPackage(new Map([["manifest.json", enc.encode("[1]")]]))).toThrow(
      "应为对象",
    );
    expect(() => parseProjectPackage(new Map([["manifest.json", enc.encode("not json")]]))).toThrow(
      "不是有效 JSON",
    );
    expect(() =>
      parseProjectPackage(new Map([["manifest.json", manifest({ format: "x" })]])),
    ).toThrow("不是 comfy-app 项目包");
    expect(() =>
      parseProjectPackage(new Map([["manifest.json", manifest({ version: 3 })]])),
    ).toThrow("版本不受支持");
    expect(() =>
      parseProjectPackage(new Map([["manifest.json", manifest({ projectId: 1 })]])),
    ).toThrow("缺少 projectId");
    expect(() =>
      parseProjectPackage(
        new Map([["manifest.json", manifest({ assets: [{ path: "../x", url: "u" }] })]]),
      ),
    ).toThrow("manifest.assets 条目不合法");
    expect(() =>
      parseProjectPackage(
        new Map([["manifest.json", manifest({ assets: [{ path: "assets/a.png", url: "u" }] })]]),
      ),
    ).toThrow("缺少清单里登记的资产");
    expect(() =>
      parseProjectPackage(
        new Map([
          [
            "manifest.json",
            manifest({
              version: 2,
              assets: [{ path: "assets/a.png", url: "u", sha256: "0".repeat(64), size: 1 }],
              files: [],
            }),
          ],
        ]),
      ),
    ).toThrow("manifest.files");
  });

  it("v2 结构错误仍按项目 / 生产字段报错", async () => {
    const badProject = await goodV2Files();
    const manifest: unknown = JSON.parse(dec.decode(badProject.get("manifest.json")));
    if (!isPlainRecord(manifest) || !Array.isArray(manifest["files"])) {
      throw new Error("测试夹具 manifest 不是对象");
    }
    const projectBytes = enc.encode(JSON.stringify({ name: "" }));
    badProject.set("project.json", projectBytes);
    const projectEntry = manifest["files"].find(
      (file): file is Record<string, unknown> =>
        isPlainRecord(file) && file["path"] === "project.json",
    );
    if (projectEntry === undefined) {
      throw new Error("测试夹具缺 project.json 哈希");
    }
    projectEntry["sha256"] = sha256Of(projectBytes);
    projectEntry["size"] = projectBytes.byteLength;
    badProject.set("manifest.json", enc.encode(JSON.stringify(manifest)));
    expect(() => parseProjectPackage(badProject)).toThrow("缺少项目名");

    const weirdMissing = await goodV2Files();
    const manifest2: unknown = JSON.parse(dec.decode(weirdMissing.get("manifest.json")));
    if (!isPlainRecord(manifest2)) {
      throw new Error("测试夹具 manifest 不是对象");
    }
    manifest2["missingAssets"] = [1];
    weirdMissing.set("manifest.json", enc.encode(JSON.stringify(manifest2)));
    expect(parseProjectPackage(weirdMissing).manifest.missingAssets).toEqual([]);
  });
});

describe("项目包 v1 兼容", () => {
  it("v1 旧包可解析，导入时现算 sha256 / size", async () => {
    const files = downgradeToV1(await goodV2Files());
    const parsed = parseProjectPackage(files);
    expect(parsed.manifest.version).toBe(1);
    expect(parsed.manifest.files).toEqual([]);
    expect(parsed.manifest.assets).toEqual([
      {
        url: "/api/generated/projects/p/t/a.png",
        path: "assets/001-a.png",
        sha256: sha256Of(png),
        size: png.byteLength,
      },
    ]);
    expect(parsed.assets.get("assets/001-a.png")).toEqual(png);
  });

  it("v1 结构校验沿用旧报错：缺件 / 非法 project.json / production.json 非对象", async () => {
    const missing = downgradeToV1(await goodV2Files());
    missing.delete("assets/001-a.png");
    expect(() => parseProjectPackage(missing)).toThrow("缺少清单里登记的资产");

    const badProject = downgradeToV1(await goodV2Files());
    badProject.set("project.json", enc.encode(JSON.stringify({ name: "" })));
    expect(() => parseProjectPackage(badProject)).toThrow("缺少项目名");

    const badProd = downgradeToV1(await goodV2Files());
    badProd.set("production.json", enc.encode("[]"));
    expect(() => parseProjectPackage(badProd)).toThrow("应为对象");

    const noProject = downgradeToV1(await goodV2NoAssetFiles());
    noProject.delete("project.json");
    expect(() => parseProjectPackage(noProject)).toThrow("缺少 project.json");
  });
});

describe("buildImportAssetPlan —— CAS 引用计划", () => {
  it("旧地址改写为内容寻址逻辑地址；同哈希资产共用同一地址", () => {
    const hash = sha256Of(png);
    const plan = buildImportAssetPlan({
      newProjectId: "proj_new",
      assets: [
        { path: "assets/001-a.png", url: "/api/generated/old/a.png", sha256: hash, size: 3 },
        { path: "assets/002-b.png", url: "/api/generated/old/b.png", sha256: hash, size: 3 },
      ],
    });
    expect(plan).toEqual([
      {
        oldUrl: "/api/generated/old/a.png",
        path: "assets/001-a.png",
        sha256: hash,
        size: 3,
        newUrl: `/api/generated/objects/sha256/${hash.slice(0, 2)}/${hash}`,
      },
      {
        oldUrl: "/api/generated/old/b.png",
        path: "assets/002-b.png",
        sha256: hash,
        size: 3,
        newUrl: `/api/generated/objects/sha256/${hash.slice(0, 2)}/${hash}`,
      },
    ]);
  });

  it("拒绝越界路径与不合法哈希 / 大小", () => {
    expect(() =>
      buildImportAssetPlan({
        newProjectId: "n",
        assets: [{ path: "../evil", url: "u", sha256: sha256Of(png), size: 3 }],
      }),
    ).toThrow("资产路径不合法");
    expect(() =>
      buildImportAssetPlan({
        newProjectId: "n",
        assets: [{ path: "assets/a.png", url: "u", sha256: "bad", size: 3 }],
      }),
    ).toThrow("缺少合法的 sha256 / size");
    expect(() =>
      buildImportAssetPlan({
        newProjectId: "n",
        assets: [{ path: "assets/a.png", url: "u", sha256: sha256Of(png), size: -1 }],
      }),
    ).toThrow("缺少合法的 sha256 / size");
  });

  it("包文件名按项目 id 安全化", () => {
    expect(projectPackageFileName("proj x")).toBe("project-proj-x.zip");
    expect(reviewPackageFileName("proj x")).toBe("review-proj-x.zip");
    expect(projectPackageFileName("///")).toBe("project-project.zip");
  });
});
