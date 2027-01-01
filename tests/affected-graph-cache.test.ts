/**
 * 「受影响用例」静态 import 图的磁盘缓存（`scripts/affected-tests/affected-graph-cache.mjs`）：
 * 钉住三件事 —— ① 指纹按**内容**失效（同一批内容给出同一指纹、改一个字节就变）；
 * ② 命中与现建**逐项相同**（缓存不许改变判决）；③ 坏缓存 / 无落点一律回落现建，
 * 报错路径不许把「缓存没读到」变成「图是空的」。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  CACHE_VERSION,
  graphCacheDirFor,
  graphFingerprint,
  loadImportedByCached,
  readGraphCache,
  deserializeGraph,
  serializeGraph,
} from "../scripts/affected-tests/affected-graph-cache.mjs";
import { buildImportedBy } from "../scripts/affected-tests/affected-tests-parts.mjs";

const dirs: Array<string> = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "graph-cache-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** 夹具：三份文件（一份源码、一份测试、一份门禁脚本）。 */
const FILES: Record<string, string> = {
  "src/lib/a.ts": "export const a = 1;\n",
  "src/lib/a.test.ts": 'import { a } from "./a";\nexpect(a).toBe(1);\n',
  "scripts/x.mjs": 'import { a } from "../src/lib/a.ts";\n',
};

const read = (rel: string): string | null => FILES[rel] ?? null;

/** 换掉夹具里那一份源码的内容（其余原样）：指纹失效那一族的输入。 */
function mutatedFiles(content: string): Record<string, string> {
  return { ...FILES, "src/lib/a.ts": content };
}
const NODES = Object.keys(FILES);

/** Map<string, Set<string>> ⇒ 可逐项比较的二维数组（顺序稳定）。 */
function pairs(map: Map<string, Set<string>>): Array<[string, Array<string>]> {
  return [...map].map(([k, v]) => [k, [...v]]);
}

describe("affected-graph-cache —— 内容指纹", () => {
  it("同一批内容 ⇒ 同一指纹；改一个字节 ⇒ 指纹变", () => {
    const base = graphFingerprint(NODES, read);
    expect(graphFingerprint(NODES, read)).toBe(base);
    const mutated = mutatedFiles("export const a = 2;\n");
    expect(graphFingerprint(NODES, (r) => mutated[r] ?? null)).not.toBe(base);
  });

  it("「读不到」与「空文件」在指纹里是两件事（不许折成同一个哨兵）", () => {
    const missing = graphFingerprint(["src/lib/a.ts"], () => null);
    const empty = graphFingerprint(["src/lib/a.ts"], () => "");
    expect(missing).not.toBe(empty);
  });

  it("节点顺序进指纹（两次给出的节点集合不稳定 ⇒ 不会拿到同一份缓存）", () => {
    expect(graphFingerprint(["a.ts", "b.ts"], read)).not.toBe(
      graphFingerprint(["b.ts", "a.ts"], read),
    );
  });
});

describe("affected-graph-cache —— 序列化往返", () => {
  it("Map / Set 往返后与现建的图逐项相同", () => {
    const graph = buildImportedBy(new Set(NODES), read);
    const fp = graphFingerprint(NODES, read);
    const back = deserializeGraph(JSON.parse(JSON.stringify(serializeGraph(graph, fp))), fp);
    expect(back).not.toBeNull();
    if (back === null) {
      throw new Error("unreachable：back 已由上一行断言非空");
    }
    expect(pairs(back.importedBy)).toEqual(pairs(graph.importedBy));
    expect([...back.codeTexts]).toEqual([...graph.codeTexts]);
    expect(pairs(back.declaredBy)).toEqual(pairs(graph.declaredBy));
  });

  it("版本或指纹不符 ⇒ null（不是「图是空的」）", () => {
    const graph = buildImportedBy(new Set(NODES), read);
    const fp = graphFingerprint(NODES, read);
    const payload = serializeGraph(graph, fp);
    expect(deserializeGraph({ ...payload, version: CACHE_VERSION + 1 }, fp)).toBeNull();
    expect(deserializeGraph(payload, "别的指纹")).toBeNull();
    expect(deserializeGraph({}, fp)).toBeNull();
  });
});

describe("affected-graph-cache —— 命中 / 未命中与回落", () => {
  it("第一次现建并落盘，第二次命中（build 一次都不跑）", () => {
    const cacheDir = path.join(tmpDir(), "cache");
    let builds = 0;
    const build = (nodes: Iterable<string>, rt: (rel: string) => string | null) => {
      builds += 1;
      return buildImportedBy(new Set(nodes), rt);
    };
    const first = loadImportedByCached({ nodes: NODES, readTextOf: read, cacheDir, build });
    expect(first.cached).toBe(false);
    expect(builds).toBe(1);
    const second = loadImportedByCached({ nodes: NODES, readTextOf: read, cacheDir, build });
    expect(second.cached).toBe(true);
    expect(builds).toBe(1);
    /* 命中给的图与第一次现建的那份逐项相同。 */
    expect(pairs(second.graph.importedBy)).toEqual(pairs(first.graph.importedBy));
  });

  it("内容变了 ⇒ 缓存作废、重新现建", () => {
    const cacheDir = path.join(tmpDir(), "cache");
    const mutated = mutatedFiles("export const a = 9;\n");
    let builds = 0;
    const build = (nodes: Iterable<string>, rt: (rel: string) => string | null) => {
      builds += 1;
      return buildImportedBy(new Set(nodes), rt);
    };
    loadImportedByCached({ nodes: NODES, readTextOf: read, cacheDir, build });
    const got = loadImportedByCached({
      nodes: NODES,
      readTextOf: (r) => mutated[r] ?? null,
      cacheDir,
      build,
    });
    expect(got.cached).toBe(false);
    expect(builds).toBe(2);
  });

  it("缓存文件被写坏 ⇒ 未命中，不抛（回落现建）", () => {
    const cacheDir = path.join(tmpDir(), "cache");
    const fp = graphFingerprint(NODES, read);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, `graph-${fp.slice(0, 24)}.json`), "{ 半个 JSON", "utf8");
    expect(readGraphCache({ cacheDir, fingerprint: fp })).toBeNull();
    const got = loadImportedByCached({
      nodes: NODES,
      readTextOf: read,
      cacheDir,
      build: (nodes, rt) => buildImportedBy(new Set(nodes), rt),
    });
    expect(got.cached).toBe(false);
    expect(got.graph.importedBy.size).toBeGreaterThan(0);
  });

  it("`cacheDir` 为 null ⇒ 完全不落盘（干净检出没有 node_modules 时不造目录）", () => {
    const root = tmpDir();
    const got = loadImportedByCached({
      nodes: NODES,
      readTextOf: read,
      cacheDir: graphCacheDirFor(root),
      build: (nodes, rt) => buildImportedBy(new Set(nodes), rt),
    });
    expect(got.cached).toBe(false);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
  });

  it("有 node_modules 才给缓存目录（落点是被 gitignore 的那一侧）", () => {
    const root = tmpDir();
    expect(graphCacheDirFor(root)).toBeNull();
    fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
    expect(graphCacheDirFor(root)).toBe(
      path.join(root, "node_modules", ".cache", "comfy-affected-graph"),
    );
  });

  it("同一目录只留一份缓存（旧指纹的文件被新的一份替掉）", () => {
    const cacheDir = path.join(tmpDir(), "cache");
    const build = (nodes: Iterable<string>, rt: (rel: string) => string | null) =>
      buildImportedBy(new Set(nodes), rt);
    loadImportedByCached({ nodes: NODES, readTextOf: read, cacheDir, build });
    const mutated = mutatedFiles("export const a = 9;\n");
    loadImportedByCached({
      nodes: NODES,
      readTextOf: (r) => mutated[r] ?? null,
      cacheDir,
      build,
    });
    const left = fs.readdirSync(cacheDir).filter((n) => n.startsWith("graph-"));
    expect(left).toHaveLength(1);
  });
});
