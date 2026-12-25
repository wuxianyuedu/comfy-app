/**
 * FR-TM-02 项目包清单 / 解析 / 导入资产计划的纯函数契约。
 */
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

describe("项目包", () => {
  const png = new Uint8Array([1, 2, 3]);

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

  it("打包 → 解析往返；缺失产物记入 manifest", async () => {
    const input = {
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
    };
    const result = buildProjectPackage(input);
    expect(result.missingAssets).toEqual(["/api/generated/missing.png"]);
    expect(result.manifest.assets).toEqual([
      { url: "/api/generated/projects/p/t/a.png", path: "assets/001-a.png" },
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

  it("解析器拒收缺文件 / 错格式 / 坏 manifest / 越界资产", async () => {
    const good = async () =>
      readZip(
        buildProjectPackage({
          assetBytes: new Map(),
          exportedAt: "2026-12-25T00:00:00.000Z",
          projectId: "p1",
          project: { name: "N", nodes: [], edges: [] },
          production: {},
        }).zip,
      );
    const make = async (mutate: (files: Map<string, Uint8Array>) => void) => {
      const files = await good();
      mutate(files);
      return files;
    };
    expect(() => parseProjectPackage(new Map())).toThrow("缺少 manifest.json");
    expect(() => parseProjectPackage(new Map([["manifest.json", enc.encode("[1]")]]))).toThrow(
      "应为对象",
    );
    expect(() => parseProjectPackage(new Map([["manifest.json", enc.encode("not json")]]))).toThrow(
      "不是有效 JSON",
    );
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
    expect(() =>
      parseProjectPackage(new Map([["manifest.json", manifest({ format: "x" })]])),
    ).toThrow("不是 comfy-app 项目包");
    expect(() =>
      parseProjectPackage(new Map([["manifest.json", manifest({ version: 2 })]])),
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
    const badProject = await make((files) => {
      files.delete("project.json");
    });
    expect(() => parseProjectPackage(badProject)).toThrow("缺少 project.json");
    const nameless = await make((files) => {
      files.set("project.json", enc.encode(JSON.stringify({ name: "" })));
    });
    expect(() => parseProjectPackage(nameless)).toThrow("缺少项目名");
    const badProd = await make((files) => {
      files.set("production.json", enc.encode("[]"));
    });
    expect(() => parseProjectPackage(badProd)).toThrow("应为对象");
    const weirdAssets = await make((files) => {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(files.get("manifest.json")));
      if (!isPlainRecord(parsed)) {
        throw new Error("测试夹具 manifest 不是对象");
      }
      parsed.missingAssets = [1];
      files.set("manifest.json", enc.encode(JSON.stringify(parsed)));
    });
    expect(parseProjectPackage(weirdAssets).manifest.missingAssets).toEqual([]);
  });

  it("导入资产计划：新项目目录、拒绝越界路径、文件名安全化", () => {
    const plan = buildImportAssetPlan({
      newProjectId: "proj_new",
      assets: [{ path: "assets/001-a.png", url: "/api/generated/old/a.png" }],
    });
    expect(plan).toEqual([
      {
        oldUrl: "/api/generated/old/a.png",
        path: "assets/001-a.png",
        newFileName: "001-001-a.png",
        newUrl: "/api/generated/projects/proj_new/package/001-001-a.png",
      },
    ]);
    expect(() =>
      buildImportAssetPlan({ newProjectId: "n", assets: [{ path: "../evil", url: "u" }] }),
    ).toThrow("资产路径不合法");
    expect(projectPackageFileName("proj x")).toBe("project-proj-x.zip");
    expect(reviewPackageFileName("proj x")).toBe("review-proj-x.zip");
    expect(projectPackageFileName("///")).toBe("project-project.zip");
  });
});
