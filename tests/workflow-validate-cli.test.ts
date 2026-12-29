/**
 * 工作流 JSON 离线校验 CLI（ISSUE #5411）：判据纯函数 + 命令出口。
 * 判据只有一份，命令层只做读文件 / 打印 / 定退出码 —— 这里两层都钉。
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkGraphIntegrity,
  checkNodeClasses,
  checkRawShape,
  hasErrors,
  validateWorkflow,
} from "../scripts/lib/workflow-validate.mjs";
import { runValidation, runValidationBatch } from "../scripts/devtools/workflow-validate.mjs";

/** 一份最小合法 RAW：两个节点、一条连线。 */
function raw(overrides: Record<string, unknown> = {}) {
  return {
    nodes: [
      { id: 1, type: "LoadImage", inputs: [], outputs: [{ links: [10] }] },
      { id: 2, type: "SaveImage", inputs: [{ link: 10 }], outputs: [] },
    ],
    links: [[10, 1, 0, 2, 0, "IMAGE"]],
    ...overrides,
  };
}

/** JSON.parse 返回 any；先落 unknown 再用守卫收窄，避免 no-unsafe-* 一片。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) {
    throw new Error("期望 JSON 对象");
  }
  return value;
}

const capture = () => {
  const lines: Array<string> = [];
  return { lines, log: (s: string) => lines.push(s) };
};

describe("checkRawShape", () => {
  it("根节点不是对象 → ROOT_NOT_OBJECT", () => {
    const r = checkRawShape([]);
    expect(r.raw).toBeNull();
    expect(r.issues.map((i) => i.code)).toContain("ROOT_NOT_OBJECT");
  });

  it("API 格式（无 nodes）→ NODES_EMPTY，明确提示导出格式", () => {
    const r = checkRawShape({ "3": { class_type: "KSampler" } });
    expect(r.issues.map((i) => i.code)).toContain("NODES_EMPTY");
    expect(r.issues[0]?.message).toContain("导出(工作流格式)");
  });

  it("节点缺 type → NODE_TYPE_MISSING", () => {
    const r = checkRawShape({ nodes: [{ id: 1 }] });
    expect(r.issues.map((i) => i.code)).toContain("NODE_TYPE_MISSING");
  });

  it("合法 RAW → 无问题且拿回 raw", () => {
    const r = checkRawShape(raw());
    expect(r.issues).toEqual([]);
    expect(r.raw).not.toBeNull();
  });
});

describe("checkGraphIntegrity", () => {
  it("节点 id 重复 → NODE_ID_DUPLICATE", () => {
    const r = raw({
      nodes: [
        { id: 1, type: "A" },
        { id: 1, type: "B" },
      ],
      links: [],
    });
    expect(checkGraphIntegrity(r).map((i) => i.code)).toContain("NODE_ID_DUPLICATE");
  });

  it("连线指向不存在的目标节点 → LINK_DST_MISSING", () => {
    const r = raw({ links: [[10, 1, 0, 999, 0, "IMAGE"]] });
    expect(checkGraphIntegrity(r).map((i) => i.code)).toContain("LINK_DST_MISSING");
  });

  it("连线指向不存在的源节点 → LINK_SRC_MISSING", () => {
    const r = raw({ links: [[10, 888, 0, 2, 0, "IMAGE"]] });
    expect(checkGraphIntegrity(r).map((i) => i.code)).toContain("LINK_SRC_MISSING");
  });

  it("子图对象形态的连线也按子图作用域校验", () => {
    const r = raw({
      links: [],
      definitions: {
        subgraphs: [
          {
            id: "s1",
            nodes: [{ id: 100, type: "Inner" }],
            /* 和顶层同号但子图里没有 200 —— 该判悬空，不能被顶层节点 id 骗过去。 */
            links: [{ id: 20, origin_id: 100, target_id: 200, type: "IMAGE" }],
          },
        ],
      },
    });
    const codes = checkGraphIntegrity(r).map((i) => i.code);
    expect(codes).toContain("LINK_DST_MISSING");
    /* 作用域分开：子图那条带「子图 N」前缀，不会被顶层节点 id 骗过去。 */
    expect(checkGraphIntegrity(r).some((i) => i.message.startsWith("子图 0 "))).toBe(true);
  });

  it("完整连线 → 无问题", () => {
    expect(checkGraphIntegrity(raw())).toEqual([]);
  });
});

describe("validateWorkflow 的契约层", () => {
  it("defaultMode 不在 modes → DEFAULT_MODE_NOT_IN_MODES", () => {
    const r = validateWorkflow(raw({ modes: ["T2I"], defaultMode: "I2I" }));
    expect(r.issues.map((i) => i.code)).toContain("DEFAULT_MODE_NOT_IN_MODES");
    expect(r.stats.modes).toEqual(["T2I"]);
  });

  it("paramMap 落点在 workflowIO 里不存在 → PARAM_TARGET_MISSING", () => {
    const r = validateWorkflow(
      raw({
        paramMap: { source: { "mode:T2I": { prompt: "23::widget::replace" } } },
        workflowIO: { "other::widget::x": { name: "x" } },
      }),
    );
    expect(r.issues.map((i) => i.code)).toContain("PARAM_TARGET_MISSING");
    expect(r.stats.resolvedParams).toBe(0);
  });

  it("落点存在 → 记入 resolvedParams，无问题", () => {
    const r = validateWorkflow(
      raw({
        paramMap: { source: { "mode:T2I": { prompt: "23::widget::replace" } } },
        workflowIO: { "23::widget::replace": { name: "prompt" } },
      }),
    );
    expect(r.issues).toEqual([]);
    expect(r.stats.resolvedParams).toBe(1);
  });

  it("普通 RAW 文件（没有 seed 元数据）只做结构层，不误报契约问题", () => {
    const r = validateWorkflow(raw());
    expect(r.issues).toEqual([]);
    expect(r.stats.modes).toEqual([]);
  });

  it("真实仓库固件逐份过离线判据（回归：判据不能把在用工作流判红）", () => {
    const text = readFileSync(
      new URL("../src/lib/workflow/builtin-workflows/minimax-h3-image-t2i.json", import.meta.url),
      "utf8",
    );
    const seed = parseObject(text);
    const report = validateWorkflow(seed);
    expect(report.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(report.stats.nodeCount).toBeGreaterThan(0);
    /* 固件带 seed 元数据，契约层至少判出已落点参数。 */
    expect(report.stats.resolvedParams).toBeGreaterThan(0);
  });
});

describe("CLI 出口 runValidation", () => {
  it("全过 → 退出码 0，人读输出含读数", () => {
    const cap = capture();
    const code = runValidation({ text: JSON.stringify(raw()), log: cap.log });
    expect(code).toBe(0);
    expect(cap.lines.join("\n")).toContain("节点 2 · 连线 1");
  });

  it("有 error → 退出码 1，逐条念出错误码", () => {
    const cap = capture();
    const code = runValidation({
      text: JSON.stringify(raw({ links: [[10, 1, 0, 999, 0, "IMAGE"]] })),
      log: cap.log,
    });
    expect(code).toBe(1);
    expect(cap.lines.join("\n")).toContain("LINK_DST_MISSING");
  });

  it("JSON 解析失败 → 退出码 2，不误报成工作流错误", () => {
    const cap = capture();
    expect(runValidation({ text: "{not json", log: cap.log })).toBe(2);
    expect(cap.lines.join("\n")).toContain("JSON 解析失败");
  });

  it("--json 输出结构化报告，含 file / issues / stats", () => {
    const cap = capture();
    const code = runValidation({
      text: JSON.stringify(raw()),
      file: "x.json",
      json: true,
      log: cap.log,
    });
    expect(code).toBe(0);
    const parsed = parseObject(cap.lines.join("\n"));
    expect(parsed["file"]).toBe("x.json");
    expect(parsed["issues"]).toEqual([]);
    expect(isRecord(parsed["stats"]) ? parsed["stats"]["nodeCount"] : undefined).toBe(2);
  });

  it("hasErrors 只看 error，warning 不算失败", () => {
    expect(hasErrors(validateWorkflow(raw()))).toBe(false);
    expect(
      hasErrors({
        issues: [{ level: "warning", code: "X", message: "" }],
        stats: { nodeCount: 0, linkCount: 0, modes: [], resolvedParams: 0 },
      }),
    ).toBe(false);
    expect(
      hasErrors({
        issues: [{ level: "error", code: "X", message: "" }],
        stats: { nodeCount: 0, linkCount: 0, modes: [], resolvedParams: 0 },
      }),
    ).toBe(true);
  });
});

describe("在线节点类存在性（#5428）", () => {
  const uiOnly = new Set(["Bookmark (rgthree)"]);

  it("object_info 键集合里没有的类报 error，前端专用白名单里的只报 warning", () => {
    const workflow = raw({
      nodes: [
        { id: 1, type: "LoadImage", inputs: [], outputs: [] },
        { id: 2, type: "NotInstalled", inputs: [], outputs: [] },
        { id: 3, type: "Bookmark (rgthree)", inputs: [], outputs: [] },
      ],
      links: [],
    });
    const issues = checkNodeClasses(workflow, new Set(["LoadImage"]), uiOnly);
    expect(issues.map((i) => [i.code, i.level])).toEqual([
      ["NODE_CLASS_UI_ONLY_ABSENT", "warning"],
      ["NODE_CLASS_MISSING", "error"],
    ]);
  });

  it("缺失节点类给出最接近的已注册类，但仍然保持 NODE_CLASS_MISSING", () => {
    const workflow = raw({
      nodes: [{ id: 1, type: "KSamper", inputs: [], outputs: [] }],
      links: [],
    });
    const issues = checkNodeClasses(
      workflow,
      new Set(["LoadImage", "KSampler", "SaveImage"]),
      uiOnly,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("NODE_CLASS_MISSING");
    expect(issues[0]?.suggestions?.[0]).toBe("KSampler");
    expect(issues[0]?.message).toContain("最接近：KSampler");
    expect(issues[0]?.message).not.toContain("自动");
  });

  it("没有足够相近的候选时不编造建议", () => {
    const workflow = raw({
      nodes: [{ id: 1, type: "CompletelyUnrelatedNode", inputs: [], outputs: [] }],
      links: [],
    });
    const issues = checkNodeClasses(workflow, new Set(["KSampler", "LoadImage"]), uiOnly);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.suggestions).toBeUndefined();
    expect(issues[0]?.message).not.toContain("最接近");
  });

  it("候选按相近度排序、最多返回三条", () => {
    const workflow = raw({
      nodes: [{ id: 1, type: "KSamper", inputs: [], outputs: [] }],
      links: [],
    });
    const issues = checkNodeClasses(
      workflow,
      new Set([
        "KSampler",
        "KSamplerAdvanced",
        "KSamplerSimple",
        "KSample",
        "KSamplerX",
        "LoadImage",
      ]),
      uiOnly,
    );
    expect(issues[0]?.suggestions).toHaveLength(3);
    expect(issues[0]?.suggestions?.[0]).toBe("KSampler");
  });

  it("子图里的节点类型一起扫，不漏执行期会校验的那部分", () => {
    const workflow = raw({
      nodes: [{ id: 1, type: "LoadImage", inputs: [], outputs: [] }],
      links: [],
      definitions: {
        subgraphs: [{ id: "s", nodes: [{ id: 9, type: "SubOnly", inputs: [], outputs: [] }] }],
      },
    });
    const issues = checkNodeClasses(workflow, new Set(["LoadImage"]), uiOnly);
    expect(issues.map((i) => i.code)).toEqual(["NODE_CLASS_MISSING"]);
    expect(issues[0]?.message).toContain("SubOnly");
  });

  it("注入键集合后 CLI 把在线 issue 合进报告，并带上 objectInfo 状态", () => {
    const cap = capture();
    const code = runValidation({
      text: JSON.stringify(raw()),
      file: "x.json",
      json: true,
      log: cap.log,
      objectInfoKeys: new Set(["LoadImage"]),
      objectInfoStatus: "已判（1 个节点类）",
      uiOnlyTypes: uiOnly,
    });
    expect(code).toBe(1);
    const parsed = parseObject(cap.lines.join("\n"));
    expect(parsed["objectInfo"]).toBe("已判（1 个节点类）");
    expect(parsed["issues"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "NODE_CLASS_MISSING" })]),
    );
  });

  it("没给键集合时逐字保持离线契约；没量到时只记账、不变红", () => {
    const offline = capture();
    expect(runValidation({ text: JSON.stringify(raw()), file: "x.json", log: offline.log })).toBe(
      0,
    );
    expect(offline.lines.join("\n")).toContain("离线判据全过");

    const stale = capture();
    expect(
      runValidation({
        text: JSON.stringify(raw()),
        file: "x.json",
        log: stale.log,
        objectInfoStatus: "没量到",
      }),
    ).toBe(0);
    expect(stale.lines.join("\n")).toContain("没量到");
    expect(stale.lines.join("\n")).not.toContain("NODE_CLASS_MISSING");
  });
});

describe("批量 / 目录模式（#5429）", () => {
  /** 建一个临时目录，测试结束即删。 */
  function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), "wf-validate-batch-"));
    return {
      dir,
      cleanup: () => {
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  it("多份汇总：通过 / 失败混合时退 1，人读输出逐份一行 + 汇总", async () => {
    const { dir, cleanup } = tempDir();
    try {
      writeFileSync(join(dir, "a.json"), JSON.stringify(raw()));
      writeFileSync(join(dir, "b.json"), JSON.stringify(raw({ nodes: [] })));
      const cap = capture();
      expect(await runValidationBatch({ dir, log: cap.log })).toBe(1);
      const text = cap.lines.join("\n");
      expect(text).toContain("a.json · 错误 0");
      expect(text).toContain("b.json · 错误 1");
      expect(text).toContain("共 2 份 · 通过 1 · 失败 1");
    } finally {
      cleanup();
    }
  });

  it("JSON 输出含逐份结果数组与汇总，不另造报告 schema", async () => {
    const { dir, cleanup } = tempDir();
    try {
      writeFileSync(join(dir, "a.json"), JSON.stringify(raw()));
      const cap = capture();
      expect(await runValidationBatch({ dir, json: true, log: cap.log })).toBe(0);
      const parsed = parseObject(cap.lines.join("\n"));
      expect(parsed["dir"]).toBe(dir);
      expect(isRecord(parsed["summary"]) ? parsed["summary"]["total"] : undefined).toBe(1);
      const files = Array.isArray(parsed["files"]) ? parsed["files"] : [];
      expect(files).toHaveLength(1);
      expect(isRecord(files[0]) && Array.isArray(files[0]["issues"])).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("非工作流 JSON 按 ROOT_NOT_OBJECT 如实报，不静默吞", async () => {
    const { dir, cleanup } = tempDir();
    try {
      /* 非对象 JSON（数组）走 ROOT_NOT_OBJECT；对象但缺 nodes 走 NODES_EMPTY，
       * 这里要钉的是前者——明显不是工作流的那类 JSON。 */
      writeFileSync(join(dir, "notes.json"), JSON.stringify([1, 2]));
      const cap = capture();
      expect(await runValidationBatch({ dir, log: cap.log })).toBe(1);
      expect(cap.lines.join("\n")).toContain("ROOT_NOT_OBJECT");
    } finally {
      cleanup();
    }
  });

  it("坏 JSON 保留 JSON_PARSE 与 fatal，不再显示成 0 错误 0 警告", async () => {
    const { dir, cleanup } = tempDir();
    try {
      writeFileSync(join(dir, "a.json"), JSON.stringify(raw()));
      writeFileSync(join(dir, "broken.json"), "{not json");

      const human = capture();
      expect(await runValidationBatch({ dir, log: human.log })).toBe(1);
      const text = human.lines.join("\n");
      expect(text).toContain("broken.json · 错误 1 · 警告 0 · 退出码 2");
      expect(text).toContain("JSON_PARSE");
      expect(text).toContain("JSON 解析失败");
      expect(text).toContain("共 2 份 · 通过 1 · 失败 1");

      const json = capture();
      expect(await runValidationBatch({ dir, json: true, log: json.log })).toBe(1);
      const parsed = parseObject(json.lines.join("\n"));
      const files: Array<unknown> = Array.isArray(parsed["files"]) ? parsed["files"] : [];
      const broken = files.find(
        (entry) => isRecord(entry) && String(entry["file"]).endsWith("broken.json"),
      );
      expect(isRecord(broken)).toBe(true);
      if (!isRecord(broken)) {
        throw new Error("坏 JSON 的逐份结果缺失");
      }
      expect(broken["code"]).toBe(2);
      expect(broken["fatal"]).toBe("JSON 解析失败");
      expect(broken["stats"]).toBeNull();
      expect(broken["issues"]).toEqual([
        expect.objectContaining({ level: "error", code: "JSON_PARSE" }),
      ]);
      const good = files.find(
        (entry) => isRecord(entry) && String(entry["file"]).endsWith("a.json"),
      );
      expect(isRecord(good) && !("fatal" in good)).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("读取失败保留 IO_READ 与底层原因，文件级 2 / 批级 1 不变", async () => {
    const { dir, cleanup } = tempDir();
    const unreadable = join(dir, "unreadable.json");
    const readText = (file: string) => {
      if (file === unreadable) {
        return Promise.reject(new Error("EACCES: permission denied"));
      }
      return Promise.resolve("");
    };
    try {
      writeFileSync(unreadable, JSON.stringify(raw()));
      const cap = capture();
      await expect(
        runValidationBatch({
          dir,
          log: cap.log,
          readText,
        }),
      ).resolves.toBe(1);
      const text = cap.lines.join("\n");
      expect(text).toContain("IO_READ");
      expect(text).toContain("文件读取失败");
      expect(text).toContain("EACCES: permission denied");
      expect(text).toContain("退出码 2");

      const json = capture();
      await expect(
        runValidationBatch({
          dir,
          json: true,
          log: json.log,
          readText,
        }),
      ).resolves.toBe(1);
      const parsed = parseObject(json.lines.join("\n"));
      const files = Array.isArray(parsed["files"]) ? parsed["files"] : [];
      expect(files).toHaveLength(1);
      expect(files[0]).toEqual(
        expect.objectContaining({
          code: 2,
          fatal: "文件读取失败",
          issues: [expect.objectContaining({ code: "IO_READ" })],
          stats: null,
        }),
      );
    } finally {
      cleanup();
    }
  });

  it("默认不递归；--recursive 才下钻子目录", async () => {
    const { dir, cleanup } = tempDir();
    try {
      const sub = join(dir, "sub");
      mkdirSync(sub);
      writeFileSync(join(sub, "inner.json"), JSON.stringify(raw()));
      /* 输出用现成的捕获器接住，不写返回 void 的简写箭头，也不留空函数。 */
      const ignored = capture();
      expect(await runValidationBatch({ dir, log: ignored.log })).toBe(2);
      const ignoredRecursive = capture();
      expect(await runValidationBatch({ dir, recursive: true, log: ignoredRecursive.log })).toBe(0);
    } finally {
      cleanup();
    }
  });

  it("空目录与不存在的目录都退 2，并说清是哪种", async () => {
    const { dir, cleanup } = tempDir();
    try {
      const empty = capture();
      expect(await runValidationBatch({ dir, log: empty.log })).toBe(2);
      expect(empty.lines.join("\n")).toContain("没有 JSON 文件");

      const missing = capture();
      expect(await runValidationBatch({ dir: join(dir, "nope"), log: missing.log })).toBe(2);
      expect(missing.lines.join("\n")).toContain("目录不存在");
    } finally {
      cleanup();
    }
  });

  it("--json 下目录级三态也是 JSON 文档（#6270）", async () => {
    const { dir, cleanup } = tempDir();
    try {
      const empty = capture();
      expect(await runValidationBatch({ dir, json: true, log: empty.log })).toBe(2);
      const emptyDoc = parseObject(empty.lines.join("\n"));
      expect(emptyDoc["dir"]).toBe(dir);
      expect(emptyDoc["fatal"]).toEqual(expect.objectContaining({ code: "NO_JSON_FILES" }));
      expect(emptyDoc["files"]).toEqual([]);
      expect(emptyDoc["summary"]).toEqual({ failed: 0, passed: 0, total: 0 });

      const missing = capture();
      expect(
        await runValidationBatch({ dir: join(dir, "nope"), json: true, log: missing.log }),
      ).toBe(2);
      expect(parseObject(missing.lines.join("\n"))["fatal"]).toEqual(
        expect.objectContaining({ code: "DIR_NOT_FOUND" }),
      );

      const notDir = join(dir, "plain.json");
      writeFileSync(notDir, JSON.stringify(raw()));
      const file = capture();
      expect(await runValidationBatch({ dir: notDir, json: true, log: file.log })).toBe(2);
      expect(parseObject(file.lines.join("\n"))["fatal"]).toEqual(
        expect.objectContaining({ code: "NOT_DIRECTORY" }),
      );
    } finally {
      cleanup();
    }
  });
});

const ROOT = resolve(import.meta.dirname, "..");

/** 真起一次 CLI（`--import tsx` 的入口与 `pnpm workflow:validate` 同一条）。 */
function runCli(args: Array<string>) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", join(ROOT, "scripts/devtools/workflow-validate.mjs"), ...args],
    { cwd: ROOT, encoding: "utf8", timeout: 60_000 },
  );
}

describe("workflow:validate CLI 出口（#6270）", () => {
  it("--help / -h 打印用法并退 0，不再把旗标当路径", () => {
    for (const flag of ["--help", "-h"]) {
      const got = runCli([flag]);
      expect(got.status, got.stderr).toBe(0);
      expect(got.stdout).toContain("用法：pnpm workflow:validate");
      expect(got.stderr).not.toContain("目录不存在");
    }
  });

  it("未知旗标退 2 并点名，不再落成「目录不存在」", () => {
    const got = runCli(["--jsno", "nope.json"]);
    expect(got.status).toBe(2);
    expect(got.stderr).toContain("不认识的参数：--jsno");
    expect(got.stderr).not.toContain("目录不存在");
  });

  it("单文件读不到且 --json：stdout 一份 JSON，带 IO_READ 与 fatal（#6274）", () => {
    const missing = join(tmpdir(), `workflow-validate-missing-${String(process.pid)}.json`);
    const got = runCli([missing, "--json"]);
    expect(got.status).toBe(2);
    const doc = parseObject(got.stdout);
    expect(doc["file"]).toBe(missing);
    expect(doc["fatal"]).toBe("文件读取失败");
    expect(doc["issues"]).toEqual([expect.objectContaining({ level: "error", code: "IO_READ" })]);
    expect(got.stderr).not.toContain("读不到文件");
  });
});
