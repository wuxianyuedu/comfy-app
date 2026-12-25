/**
 * FR-TM-02 评审包 / 项目包纯函数契约：ZIP 读写、review.yaml 往返、指纹、项目包清单与导入改写。
 */
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { isPlainRecord } from "~/lib/is-record";

import {
  buildShotsCsv,
  collectArtifactUrls,
  fnv1a64,
  imageExtensionOf,
  normalizeReviewCharacters,
  normalizeReviewShots,
  reviewProjectFingerprint,
  rewriteArtifactUrls,
  safeFilePart,
  type ReviewPackageDocument,
} from "./review-doc";
import { collectReviewImportPlan, parseReviewYaml, serializeReviewYaml } from "./review-yaml";
import { buildReviewPackage, buildReviewPackageFromRaw } from "./review-package";
import {
  asProjectRecord,
  buildImportAssetPlan,
  buildProjectPackage,
  parseProjectPackage,
  pickProductionSnapshot,
  projectPackageFileName,
  reviewPackageFileName,
} from "./project-package";
import { crc32, createZip, isSafeZipPath, readTextEntry, readZip, textEntry } from "./zip";

const enc = new TextEncoder();

function deflateZip(entries: Array<{ data: Uint8Array; path: string }>): Uint8Array {
  const localParts: Array<Buffer> = [];
  const centralParts: Array<Buffer> = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.path);
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length + compressed.length);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x08_00, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    Buffer.from(compressed).copy(local, 30 + name.length);
    localParts.push(local);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x08_00, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    localOffset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06_05_4b_50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return new Uint8Array(Buffer.concat([...localParts, ...centralParts, eocd]));
}

function baseDoc(): ReviewPackageDocument {
  return {
    version: 1,
    projectId: "proj_1",
    projectTitle: "测试项目",
    fingerprint: "fnv1a64:abc",
    generatedAt: "2026-12-25T00:00:00.000Z",
    script: { pass: null, note: "", rating: null },
    shots: [
      {
        id: "shot-1",
        number: 1,
        frame: "frames/shot-01-final.png",
        sketch: null,
        pass: null,
        note: "",
        rating: null,
      },
      {
        id: "shot-2",
        number: 2,
        frame: null,
        sketch: null,
        pass: null,
        note: "",
        rating: null,
      },
    ],
    characters: [
      {
        id: "char-1",
        name: "小林",
        portrait: "characters/char-1-portrait.png",
        threeView: null,
        pass: null,
        note: "",
        rating: null,
      },
    ],
  };
}

describe("zip 读写", () => {
  it("crc32 标准向量", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcb_f4_39_26);
  });

  it("store 往返 + 中文 / 二进制条目", async () => {
    const zip = createZip([
      textEntry("review.yaml", "项目: 测试"),
      { path: "frames/a.png", data: new Uint8Array([0, 1, 2, 255]) },
    ]);
    const files = await readZip(zip);
    expect(readTextEntry(files, "review.yaml")).toBe("项目: 测试");
    expect([...(files.get("frames/a.png") ?? [])]).toEqual([0, 1, 2, 255]);
  });

  it("deflate 条目可读（对方用压缩工具重新打包）", async () => {
    const zip = deflateZip([{ path: "review.yaml", data: enc.encode("pass: true\n") }]);
    const files = await readZip(zip);
    expect(readTextEntry(files, "review.yaml")).toBe("pass: true\n");
  });

  it("拒收不安全路径 / 重复路径 / 损坏包", async () => {
    expect(isSafeZipPath("a/b.txt")).toBe(true);
    expect(isSafeZipPath("../a")).toBe(false);
    expect(isSafeZipPath("/a")).toBe(false);
    expect(isSafeZipPath(String.raw`a\b`)).toBe(false);
    expect(isSafeZipPath("")).toBe(false);
    expect(isSafeZipPath("C:evil")).toBe(false);
    expect(() => createZip([textEntry("../x", "a")])).toThrow("路径不合法");
    expect(() => createZip([textEntry("x", "a"), textEntry("x", "b")])).toThrow("重复");
    const valid = createZip([textEntry("a.txt", "hello")]);
    await expect(readZip(new Uint8Array([1, 2, 3]))).rejects.toThrow("找不到目录结束记录");
    const corrupted = new Uint8Array(valid);
    corrupted[corrupted.length - 22] = 0;
    await expect(readZip(corrupted)).rejects.toThrow("找不到目录结束记录");
    const badCrc = new Uint8Array(valid);
    let centralAt = -1;
    for (let i = 0; i < badCrc.length - 4; i += 1) {
      if (
        badCrc[i] === 0x50 &&
        badCrc[i + 1] === 0x4b &&
        badCrc[i + 2] === 0x01 &&
        badCrc[i + 3] === 0x02
      ) {
        centralAt = i;
        break;
      }
    }
    badCrc[centralAt + 17] = (badCrc[centralAt + 17] ?? 0) ^ 0xff;
    await expect(readZip(badCrc)).rejects.toThrow("校验失败");
  });

  it("加密 / 未知压缩方式 / 路径穿越由读取端拒绝", async () => {
    const make = (mutator: (local: Buffer, central: Buffer) => void, name = "a.txt") => {
      const data = Buffer.from("abc");
      const local = Buffer.alloc(30 + name.length + data.length);
      local.writeUInt32LE(0x04_03_4b_50, 0);
      local.writeUInt16LE(name.length, 26);
      Buffer.from(name).copy(local, 30);
      data.copy(local, 30 + name.length);
      const central = Buffer.alloc(46 + name.length);
      central.writeUInt32LE(0x02_01_4b_50, 0);
      central.writeUInt16LE(name.length, 28);
      central.writeUInt32LE(data.length, 20);
      central.writeUInt32LE(data.length, 24);
      Buffer.from(name).copy(central, 46);
      mutator(local, central);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06_05_4b_50, 0);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(central.length, 12);
      eocd.writeUInt32LE(local.length, 16);
      return new Uint8Array(Buffer.concat([local, central, eocd]));
    };
    await expect(readZip(make((_l, c) => c.writeUInt16LE(1, 8)))).rejects.toThrow("加密");
    await expect(readZip(make((_l, c) => c.writeUInt16LE(99, 10)))).rejects.toThrow(
      "不支持的 ZIP 压缩方式",
    );
    await expect(readZip(make((_l, c) => c.writeUInt32LE(1, 42)))).rejects.toThrow("本地头损坏");
    await expect(readZip(make(() => undefined, "../evil"))).rejects.toThrow("路径不合法");
  });
});

describe("review.yaml / 文档层", () => {
  it("归一镜头与角色（脏条目跳过、按镜号排序）", () => {
    const shots = normalizeReviewShots([
      {
        id: "s2",
        index: 2,
        description: "二",
        dialogue: "台词",
        duration: 3.5,
        imageUrl: " /api/generated/a.png ",
      },
      { index: 3 },
      { id: "s1", index: 1, duration: -1, previewUrl: "/api/generated/b.png" },
      null,
    ]);
    expect(shots.map((shot) => shot.id)).toEqual(["s1", "s2"]);
    expect(shots[0]?.duration).toBeNull();
    expect(shots[1]?.imageUrl).toBe("/api/generated/a.png");
    expect(shots[1]?.duration).toBe(3.5);
    expect(normalizeReviewShots("x")).toEqual([]);
    const characters = normalizeReviewCharacters([
      { id: "c1", name: " 主角 ", portraitUrl: "/p.png" },
      { id: "c2" },
      { name: "无 id" },
    ]);
    expect(characters).toEqual([
      { id: "c1", name: "主角", portraitUrl: "/p.png", threeViewUrl: null },
      { id: "c2", name: "c2", portraitUrl: null, threeViewUrl: null },
    ]);
    expect(normalizeReviewCharacters(undefined)).toEqual([]);
  });

  it("指纹随剧本 / 镜头 / 角色变化，同内容稳定", () => {
    const base = {
      projectId: "p1",
      scriptMarkdown: "# 剧本",
      shots: normalizeReviewShots([{ id: "s1", index: 1, description: "描述" }]),
      characters: normalizeReviewCharacters([{ id: "c1", name: "角色" }]),
    };
    const fp1 = reviewProjectFingerprint(base);
    expect(fp1).toBe(reviewProjectFingerprint(base));
    expect(fp1).not.toBe(reviewProjectFingerprint({ ...base, scriptMarkdown: "# 剧本2" }));
    expect(fnv1a64("abc")).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
  });

  it("shots.csv 转义与表头", () => {
    const csv = buildShotsCsv(
      normalizeReviewShots([
        {
          id: "s1",
          index: 1,
          description: '含,逗号"引号',
          dialogue: "第一行\n第二行",
          duration: 4,
        },
        { id: "s2", index: 2 },
      ]),
    );
    expect(csv).toContain("number,description,dialogue,duration");
    expect(csv).toContain('1,"含,逗号""引号","第一行\n第二行",4');
    expect(csv).toContain("2,,,");
  });

  it("review.yaml 往返：备注含引号 / 换行 / 中文", () => {
    const doc = baseDoc();
    doc.script = { pass: true, note: '剧本 "不错"\n下一行', rating: 4 };
    doc.shots = doc.shots.map((shot, index) =>
      index === 0 ? { ...shot, pass: false, note: "重拍", rating: 2 } : shot,
    );
    const yaml = serializeReviewYaml(doc);
    expect(yaml).toContain("# FR-TM-02 评审包");
    expect(yaml).toContain("pass: true");
    expect(parseReviewYaml(yaml)).toEqual(doc);
  });

  it("解析器接受手改的单引号 / 无引号 / 注释 / ~ 空值", () => {
    const yaml = [
      "# 手写",
      "version: 1",
      "projectId: 'proj_1'",
      "projectTitle: 项目 A",
      "fingerprint: fp",
      "generatedAt: 2026-12-25",
      "script:",
      "  pass: false",
      "  note: 一般",
      "  rating: ~",
      "shots:",
      "  - id: shot-1",
      "    number: 1",
      "    frame: null",
      "    sketch: ~",
      "    pass: true",
      "    note: 'it''s ok'",
      "    rating: 5",
      "characters:",
      "  - id: c1",
      "    name: 主角",
      "    portrait: null",
      "    threeView: null",
      "    pass: null",
      '    note: ""',
      "    rating: null",
      "",
    ].join("\n");
    const doc = parseReviewYaml(yaml);
    expect(doc.projectTitle).toBe("项目 A");
    expect(doc.script.pass).toBe(false);
    expect(doc.shots[0]?.note).toBe("it's ok");
    expect(doc.shots[0]?.rating).toBe(5);
    expect(doc.characters[0]?.name).toBe("主角");
  });

  it("解析器对格式错误逐项报错", () => {
    const base = serializeReviewYaml(baseDoc());
    const bad = (text: string) => () => parseReviewYaml(text);
    expect(bad(base.replace("version: 1", "version: 2"))).toThrow("版本不受支持");
    expect(bad(base.replace("version: 1", "unknown: 1"))).toThrow("不认识的顶层字段");
    expect(bad(base.replace('projectId: "proj_1"', "projectId: 7"))).toThrow("应为字符串");
    expect(bad(base.replace('projectId: "proj_1"\n', ""))).toThrow("缺少 projectId");
    expect(bad(base.replace("  pass: null", "  pass: maybe"))).toThrow("应为 true / false / null");
    expect(bad(base.replace("  rating: null", "  rating: 9"))).toThrow("0~5 的整数");
    expect(bad(base.replace('  - id: "char-1"', "    stray: 1"))).toThrow("缺少「- 」");
    expect(bad("version 1")).toThrow("缺少「键: 值」");
    expect(bad(base.replace('  note: ""', String.raw`  note: "\q"`))).toThrow("无法解析");
    expect(bad("version: 1\n  stray: 1")).toThrow("不在任何段落里");
    expect(
      bad(
        'projectId: "p"\nversion: 1\nprojectTitle: "t"\nfingerprint: "f"\nscript:\nshots:\ncharacters:\n',
      ),
    ).toThrow("缺少 projectId");
    expect(() => parseReviewYaml("")).toThrow();
    expect(bad(serializeReviewYaml(baseDoc()).replace("number: 1", 'number: "x"'))).toThrow(
      "应为数字",
    );
  });

  it("导入决策汇总：空条目忽略、备注单独不写、无通道的评分给出说明", () => {
    const doc = baseDoc();
    doc.script = { pass: null, note: "只看了一眼", rating: 3 };
    doc.shots = doc.shots.map((shot, index) => {
      if (index === 0) {
        return { ...shot, pass: true, note: " 好 ", rating: 4 };
      }
      return index === 1 ? { ...shot, note: "只备注" } : shot;
    });
    doc.characters = doc.characters.map((character) => ({
      ...character,
      pass: false,
      note: "换人",
      rating: 2,
    }));
    const plan = collectReviewImportPlan(doc);
    expect(plan.script).toEqual({ pass: null, note: "只看了一眼", rating: 3 });
    expect(plan.shots).toEqual([{ id: "shot-1", pass: true, note: "好", rating: 4 }]);
    expect(plan.characters[0]?.pass).toBe(false);
    expect(plan.notes.join("|")).toContain("剧本评分");
    expect(plan.notes.join("|")).toContain("角色 char-1 的评分");
    expect(plan.notes.join("|")).toContain("script 只写了备注");
    expect(plan.notes.join("|")).toContain("镜头 shot-2 只写了备注");
  });

  it("URL 扩展名 / 安全段 / 产物扫描与改写", () => {
    expect(imageExtensionOf("/a/b.JPG?x=1")).toBe("jpg");
    expect(imageExtensionOf("/a/b.unknown")).toBe("png");
    expect(imageExtensionOf("/a/b")).toBe("png");
    expect(safeFilePart("a b/中", "fallback")).toBe("a-b");
    expect(safeFilePart("///", "fallback")).toBe("fallback");
    const value = {
      a: "/api/generated/x/1.png",
      b: ["/generated/y/2.png", "/api/generated/x/1.png", "https://example.com/z.png"],
      c: { d: 1 },
    };
    expect(collectArtifactUrls(value)).toEqual(["/api/generated/x/1.png", "/generated/y/2.png"]);
    const mapping = new Map([["/api/generated/x/1.png", "/api/generated/new/1.png"]]);
    expect(rewriteArtifactUrls(value, mapping)).toEqual({
      a: "/api/generated/new/1.png",
      b: ["/generated/y/2.png", "/api/generated/new/1.png", "https://example.com/z.png"],
      c: { d: 1 },
    });
    expect(rewriteArtifactUrls(3, mapping)).toBe(3);
    expect(rewriteArtifactUrls(null, mapping)).toBeNull();
  });
});

describe("评审包组装", () => {
  const png = new Uint8Array([137, 80, 78, 71]);

  it("打包剧本 / CSV / 定稿图 / 草图 / 定妆照 / 三视图 / 空 review.yaml", async () => {
    const result = buildReviewPackageFromRaw({
      assetBytes: new Map([
        ["/api/generated/s1-final.png", png],
        ["/api/generated/s1-sketch.jpg", png],
        ["/api/generated/c1.png", png],
      ]),
      charactersRaw: [
        {
          id: "char-1",
          name: "小林",
          portraitUrl: "/api/generated/c1.png",
          threeViewUrl: "/api/generated/missing.png",
        },
      ],
      generatedAt: "2026-12-25T00:00:00.000Z",
      projectId: "proj_1",
      projectTitle: "测试项目",
      scriptMarkdown: "# 剧本",
      shotsRaw: [
        {
          id: "shot-1",
          index: 1,
          description: "雨夜",
          dialogue: "你好",
          duration: 3,
          imageUrl: "/api/generated/s1-final.png",
          previewUrl: "/api/generated/s1-sketch.jpg",
        },
      ],
    });
    const files = await readZip(result.zip);
    expect([...files.keys()].sort()).toEqual([
      "characters/char-1-portrait.png",
      "frames/shot-01-final.png",
      "frames/shot-01-sketch.jpg",
      "review.yaml",
      "script.md",
      "shots.csv",
    ]);
    expect(result.missingAssets).toEqual(["/api/generated/missing.png"]);
    const doc = parseReviewYaml(readTextEntry(files, "review.yaml") ?? "");
    expect(doc.shots[0]?.frame).toBe("frames/shot-01-final.png");
    expect(doc.shots[0]?.sketch).toBe("frames/shot-01-sketch.jpg");
    expect(doc.characters[0]?.portrait).toBe("characters/char-1-portrait.png");
    expect(doc.characters[0]?.threeView).toBeNull();
    expect(doc.shots[0]?.pass).toBeNull();
  });

  it("同名 URL 引用多镜时路径去重不覆盖；缺 id 的原始条目跳过", () => {
    const result = buildReviewPackage({
      assetBytes: new Map([["/api/generated/same.png", png]]),
      characters: [],
      generatedAt: "2026-12-25T00:00:00.000Z",
      projectId: "proj_1",
      projectTitle: "t",
      scriptMarkdown: "",
      shots: normalizeReviewShots([
        { id: "s1", index: 1, imageUrl: "/api/generated/same.png" },
        { id: "s2", index: 1, previewUrl: "/api/generated/same.png" },
      ]),
    });
    expect(result.document.shots[0]?.frame).toBe("frames/shot-01-final.png");
    expect(result.document.shots[1]?.sketch).toBe("frames/shot-01-sketch.png");
    expect(result.missingAssets).toEqual([]);
  });
});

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
