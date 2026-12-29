/**
 * 模型适配器的「项目默认」（ISSUE #3951）：基线读取 / 生效档合并。
 * 写入只有一条显式通道「保存为官方预制」（ISSUE #5401）：开发检出可写、正式包
 * 大声失败；下面为真读写临时根目录，一次也不碰真实检出。
 *
 * 全部走临时根目录，一次也不碰真实检出。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  effectiveModelAdaptersDoc,
  mergeModelAdapterDefaultDocs,
  parseModelAdapterDefaults,
  readModelAdapterDefaultDocs,
  saveModelAdaptersAsOfficial,
} from "../src/lib/workshop/model-adapter-defaults.server";
import bundledDefaultsJson from "../src/lib/workshop/model-adapter-defaults.json";

/* 快照期望从**入库的那份 JSON**现场解析 —— 基线文件随业务演进（模型条目会增加），
 * 用例钉的是「回落的是编译进包的那份」，不是「它永远为空」。 */
const bundledExpected = parseModelAdapterDefaults(bundledDefaultsJson);

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adapter-defaults-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const defaultsFile = () => path.join(root, "src", "lib", "workshop", "model-adapter-defaults.json");

const docWith = (mode: string, field: string, endpointPath = "") => ({
  endpointPath,
  adapters: [{ mode, inputs: [{ type: "prompt" as const, field }], outputField: "url" }],
});

describe("parseModelAdapterDefaults", () => {
  it("逐模型归一化；空适配器清单视为没配（不入表）", () => {
    const parsed = parseModelAdapterDefaults({
      version: 1,
      models: {
        M1: docWith("SHOT", "x"),
        M2: { endpointPath: "", adapters: [] },
        M3: { 不是: "合法形状" },
      },
    });
    expect(Object.keys(parsed)).toEqual(["M1"]);
    expect(parsed["M1"]?.adapters[0]?.inputs[0]?.field).toBe("x");
  });

  it("根不是对象 / 缺 models ⇒ 空表（坏文件不打断内置适配器）", () => {
    expect(parseModelAdapterDefaults(null)).toEqual({});
    expect(parseModelAdapterDefaults({ nope: 1 })).toEqual({});
  });
});

describe("readModelAdapterDefaultDocs", () => {
  it("文件不在 ⇒ 编译进包的快照（入库基线原样）", async () => {
    expect(await readModelAdapterDefaultDocs(root)).toEqual(bundledExpected);
  });

  it("文件在场 ⇒ 现读磁盘（写完即生效，不必重启）", async () => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(
      defaultsFile(),
      JSON.stringify({ version: 1, models: { M1: docWith("SHOT", "x") } }),
      "utf8",
    );
    const docs = await readModelAdapterDefaultDocs(root);
    expect(docs["M1"]?.adapters[0]?.inputs[0]?.field).toBe("x");
  });

  it("坏文件 ⇒ 回落快照（半截 JSON 不打断内置适配器）", async () => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(defaultsFile(), "{ 半截", "utf8");
    expect(await readModelAdapterDefaultDocs(root)).toEqual(bundledExpected);
  });
});

describe("mergeModelAdapterDefaultDocs", () => {
  it("纯函数合并：预读一次基线后可对整批模型复用，逐模型结果与逐条现读一致", async () => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(
      defaultsFile(),
      JSON.stringify({ version: 1, models: { M1: docWith("SHOT", "base-shot", "/base") } }),
      "utf8",
    );
    /* 先读一次盘，再对多个模型走纯函数合并（概览批量路径）。 */
    const docs = await readModelAdapterDefaultDocs(root);
    const dbDoc = docWith("SHOT", "db-shot");
    const merged = mergeModelAdapterDefaultDocs("M1", dbDoc, docs);
    const viaAsync = await effectiveModelAdaptersDoc("M1", dbDoc, root);
    expect(merged).toEqual(viaAsync);
    expect(merged.endpointPath).toBe("/base");
    /* 基线里没有的模型原样返回 DB 存档。 */
    expect(mergeModelAdapterDefaultDocs("OTHER", dbDoc, docs)).toEqual(dbDoc);
  });
});

describe("effectiveModelAdaptersDoc", () => {
  it("基线没有这条模型 ⇒ 原样返回 DB 存档", async () => {
    const db = docWith("SHOT", "z");
    expect(await effectiveModelAdaptersDoc("M9", db, root)).toEqual(db);
  });

  it("逐模式合并：基线打底、DB 同名模式压过（DB 只改一个模式，其余吃基线）", async () => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(
      defaultsFile(),
      JSON.stringify({
        version: 1,
        models: { M1: docWith("SHOT", "base-shot", "/base") },
      }),
      "utf8",
    );
    const db = {
      endpointPath: "",
      adapters: [
        { mode: "VIDEO", inputs: [{ type: "prompt" as const, field: "z" }], outputField: "url" },
      ],
    };
    const eff = await effectiveModelAdaptersDoc("M1", db, root);
    expect(eff.endpointPath).toBe("/base");
    expect(eff.adapters.map((a) => [a.mode, a.inputs[0]?.field])).toEqual([
      ["SHOT", "base-shot"],
      ["VIDEO", "z"],
    ]);
  });

  it("端点路径 DB 非空优先（本机存档说了算）", async () => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(
      defaultsFile(),
      JSON.stringify({ version: 1, models: { M1: docWith("SHOT", "x", "/base") } }),
      "utf8",
    );
    const eff = await effectiveModelAdaptersDoc("M1", docWith("SHOT", "y", "/mine"), root);
    expect(eff.endpointPath).toBe("/mine");
  });
});

describe("saveModelAdaptersAsOfficial（#5401）", () => {
  /** 造一个「开发检出」标记（判据是 scripts/dev-launcher.mjs 在不在）。 */
  const makeDevCheckout = () => {
    const launcher = path.join(root, "scripts", "dev-launcher.mjs");
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.writeFileSync(launcher, "// 桩", "utf8");
  };

  it("按模型合并写入基线，只写这一条、其余模型原样保留", async () => {
    makeDevCheckout();
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(
      defaultsFile(),
      JSON.stringify({ version: 1, models: { OTHER: docWith("T2I", "keep") } }),
      "utf8",
    );
    const doc = docWith("I2I", "new-field");
    const res = await saveModelAdaptersAsOfficial("M1", doc, root);
    expect(res.relPath).toBe("src/lib/workshop/model-adapter-defaults.json");
    expect(res.doc.adapters[0]?.inputs[0]?.field).toBe("new-field");
    const onDisk = parseModelAdapterDefaults(
      JSON.parse(fs.readFileSync(defaultsFile(), "utf8")) as unknown,
    );
    expect(Object.keys(onDisk).sort()).toEqual(["M1", "OTHER"]);
    expect(onDisk["M1"]?.adapters[0]?.inputs[0]?.field).toBe("new-field");
    expect(onDisk["OTHER"]?.adapters[0]?.inputs[0]?.field).toBe("keep");
  });

  it("正式包（无编排器）大声失败，不静默写盘", async () => {
    await expect(saveModelAdaptersAsOfficial("M1", docWith("T2I", "x"), root)).rejects.toThrow(
      /只在开发检出可用/,
    );
    expect(fs.existsSync(defaultsFile())).toBe(false);
  });

  it("内容相同就跳过写入（同内容重复保存不触发 Turbopack 重编译）", async () => {
    makeDevCheckout();
    await saveModelAdaptersAsOfficial("M1", docWith("T2I", "x"), root);
    const before = fs.statSync(defaultsFile()).mtimeMs;
    await saveModelAdaptersAsOfficial("M1", docWith("T2I", "x"), root);
    expect(fs.statSync(defaultsFile()).mtimeMs).toBe(before);
  });

  it("写入前过归一化（坏条目丢弃），落盘的是归一化后的那份", async () => {
    makeDevCheckout();
    const res = await saveModelAdaptersAsOfficial(
      "M1",
      {
        endpointPath: "",
        adapters: [
          { mode: "t2i", inputs: [{ type: "prompt", field: "p" }], outputField: "url" },
          { mode: "BAD", inputs: [], outputField: "" },
        ],
      },
      root,
    );
    expect(res.doc.adapters.map((a) => a.mode)).toEqual(["T2I"]);
  });
});
