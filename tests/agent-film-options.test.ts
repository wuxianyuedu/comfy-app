// agent:film 成片参数 CLI 单测：新旗标解析 / run.start 请求体 / 目标 500 字上限 / 文件读取 / 帮助与指南旗标对账。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { HELP, loadInputFiles } from "../scripts/platform/agent-film.mjs";
import {
  buildStartCall,
  describeHttpFailure,
  parseArgs,
  validateArgs,
} from "../scripts/platform/agent-film-lib.mjs";

describe("agent:film 成片参数旗标", () => {
  it("parseArgs 认得视觉圣经 / 负面 / 风格 / 画幅 / 帧率 / 剧本文件", () => {
    const opts = parseArgs([
      "--project",
      "proj_1",
      "--idea",
      "一句话",
      "--visual-bible-file",
      "bible.md",
      "--negative-extra",
      "no neon",
      "--style",
      "anime",
      "--skill",
      "anime-cel-tv",
      "--size",
      "16:9",
      "--clarity",
      "2k",
      "--fps",
      "24",
      "--script-file",
      "script.md",
      "--episode",
      "ep_1",
    ]);
    expect(opts.visualBibleFile).toBe("bible.md");
    expect(opts.negativeExtra).toBe("no neon");
    expect(opts.styleSlug).toBe("anime");
    expect(opts.skillSlug).toBe("anime-cel-tv");
    expect(opts.sizeRatio).toBe("16:9");
    expect(opts.clarity).toBe("2k");
    expect(opts.fps).toBe(24);
    expect(opts.scriptFile).toBe("script.md");
    expect(opts.episodeId).toBe("ep_1");
  });

  it("buildStartCall 只在给了新参数时带上对应键，且形状与 run.start 入参一致", () => {
    const base = buildStartCall(
      parseArgs(["--project", "proj_1", "--idea", "x", "--episode", "ep_1"]),
    );
    expect(base.body).toEqual({
      json: {
        projectId: "proj_1",
        goal: "x",
        approvalMode: "auto",
        source: "cli",
        episodeId: "ep_1",
      },
    });

    const full = buildStartCall({
      ...parseArgs([
        "--project",
        "proj_1",
        "--idea",
        "x",
        "--negative-extra",
        "no neon",
        "--style",
        "anime",
        "--skill",
        "anime-cel-tv",
        "--size",
        "16:9",
        "--clarity",
        "2k",
        "--fps",
        "24",
      ]),
      visualBible: "冷蓝夜景",
      scriptMarkdown: "# 剧本",
    });
    expect(full.body).toEqual({
      json: {
        projectId: "proj_1",
        goal: "x",
        approvalMode: "auto",
        source: "cli",
        visualBible: "冷蓝夜景",
        negativeExtra: "no neon",
        styleSlug: "anime",
        skillSlug: "anime-cel-tv",
        size: { ratio: "16:9", clarity: "2k" },
        fps: 24,
        scriptMarkdown: "# 剧本",
      },
    });
  });
});

describe("agent:film 成片参数校验", () => {
  it("--idea 超过 500 字符在本地报可读错误；500 字整通过", () => {
    const ok = parseArgs(["--project", "p", "--idea", "字".repeat(500)]);
    expect(validateArgs(ok)).toEqual([]);
    const tooLong = parseArgs(["--project", "p", "--idea", "字".repeat(501)]);
    const errors = validateArgs(tooLong);
    expect(errors.some((e: string) => e.includes("500"))).toBe(true);
  });

  it("--script-file 可替代 --idea；两者都没有才报缺 --idea", () => {
    expect(validateArgs(parseArgs(["--project", "p", "--script-file", "s.md"]))).toEqual([]);
    const none = validateArgs(parseArgs(["--project", "p"]));
    expect(none.some((e: string) => e.includes("--idea"))).toBe(true);
  });

  it("--fps 必须是正整数；视觉圣经超过 8000 字符被拦", () => {
    expect(
      validateArgs(parseArgs(["--project", "p", "--idea", "x", "--fps", "0"])).length,
    ).toBeGreaterThan(0);
    expect(validateArgs(parseArgs(["--project", "p", "--idea", "x", "--fps", "24"]))).toEqual([]);
    const tooBig = {
      ...parseArgs(["--project", "p", "--idea", "x"]),
      visualBible: "字".repeat(8001),
    };
    expect(validateArgs(tooBig).some((e: string) => e.includes("8000"))).toBe(true);
  });
});

describe("agent:film 文件入参读取", () => {
  it("读到视觉圣经与剧本文件内容；缺失 / 空文件给可读错误", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "agent-film-options-"));
    try {
      const biblePath = path.join(dir, "bible.md");
      const scriptPath = path.join(dir, "script.md");
      writeFileSync(biblePath, "冷蓝夜景，道场暖黄顶灯");
      writeFileSync(scriptPath, "# 场景1\nΔ 动作");
      const opts = parseArgs([
        "--project",
        "p",
        "--visual-bible-file",
        biblePath,
        "--script-file",
        scriptPath,
      ]);
      expect(loadInputFiles(opts)).toEqual([]);
      expect(opts.visualBible).toBe("冷蓝夜景，道场暖黄顶灯");
      expect(opts.scriptMarkdown).toBe("# 场景1\nΔ 动作");

      const missing = parseArgs([
        "--project",
        "p",
        "--visual-bible-file",
        path.join(dir, "missing.md"),
      ]);
      const errors = loadInputFiles(missing);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("读不到视觉圣经文件");

      const emptyPath = path.join(dir, "empty.md");
      writeFileSync(emptyPath, "   \n");
      const empty = parseArgs(["--project", "p", "--script-file", emptyPath]);
      expect(loadInputFiles(empty).some((e: string) => e.includes("剧本文件为空"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const PLATFORM_DIR = path.resolve(import.meta.dirname, "../scripts/platform");
const PARSER_FILES = [
  "agent-film-lib.mjs",
  "agent-film-options-lib.mjs",
  "agent-film-review-lib.mjs",
];

/** parseArgs 实际认识的 `--` 旗标：收齐三个解析器里的 `case "--..."`。 */
function parserFlags(): Array<string> {
  const flags = new Set<string>();
  for (const file of PARSER_FILES) {
    const src = readFileSync(path.join(PLATFORM_DIR, file), "utf8");
    for (const match of src.matchAll(/case\s+["'](?<flag>--[a-z0-9-]+)["']/g)) {
      if (match.groups?.["flag"] !== undefined) {
        flags.add(match.groups["flag"]);
      }
    }
  }
  return [...flags].sort();
}

describe("agent:film 帮助与指南旗标对账", () => {
  it("HELP 里出现的 `--旗标` 集合 === parseArgs 认识的旗标集合", () => {
    const helpFlags = [
      ...new Set([...HELP.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/g)].map((match) => match[0])),
    ].sort();
    expect(helpFlags).toEqual(parserFlags());
  });

  it("使用指南里点名的旗标集合 === parseArgs 认识的旗标集合", () => {
    const guide = readFileSync(
      path.resolve(import.meta.dirname, "../docs/guides/agent-film-cli.md"),
      "utf8",
    );
    const guideFlags = [
      ...new Set(
        [...guide.matchAll(/`(?<flag>--[a-z][a-z0-9-]*)`/g)].map(
          (match) => match.groups?.["flag"] ?? "",
        ),
      ),
    ]
      .filter((flag) => flag !== "")
      .sort();
    expect(guideFlags).toEqual(parserFlags());
  });
});

describe("describeHttpFailure", () => {
  it("从 tRPC 错误信封取完整可行动消息，不被正文长度截断", () => {
    const longMessage =
      "无法启动自主执行：缺少图类工作流（imageWorkflowId）；缺少视频类工作流（videoWorkflowId）。" +
      "请先到「工作流库」导入并启用对应工作流，再到项目设置的「默认工作流」里选择。";
    const text = JSON.stringify({ error: { json: { message: longMessage } } });
    expect(describeHttpFailure(400, text)).toBe(`HTTP 400: ${longMessage}`);
  });

  it("非 JSON 正文回落压缩后的前 500 字", () => {
    expect(describeHttpFailure(502, "  bad   gateway\n")).toBe("HTTP 502: bad gateway");
    expect(describeHttpFailure(500, "")).toBe("HTTP 500: 请求失败");
  });
});
