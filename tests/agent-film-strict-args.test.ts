// agent-film CLI 严格参数解析的离线单测：未知旗标 / 缺值 / 非法取值一律是用法错误（退 2），
// 不再静默沿用默认值；旗标总表与三个解析器的 `case` 标签逐一对账。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { main } from "../scripts/platform/agent-film.mjs";
import { buildStartCall, parseArgs, validateArgs } from "../scripts/platform/agent-film-lib.mjs";
import {
  KNOWN_FLAGS,
  suggestFlag,
  takesValue,
} from "../scripts/platform/agent-film-options-lib.mjs";

const PLATFORM_DIR = path.resolve(import.meta.dirname, "../scripts/platform");
const PARSER_FILES = [
  "agent-film-lib.mjs",
  "agent-film-options-lib.mjs",
  "agent-film-review-lib.mjs",
];

/** 三个解析器源码里的 `case "…"` 标签：解析器真正认识的旗标（`-h` 一并收）。 */
function parserFlags(): Array<string> {
  const flags = new Set<string>();
  for (const file of PARSER_FILES) {
    const source = readFileSync(path.join(PLATFORM_DIR, file), "utf8");
    for (const match of source.matchAll(/case\s+["'](?<flag>-{1,2}[a-z0-9-]+)["']/g)) {
      const flag = match.groups?.["flag"];
      if (flag !== undefined) {
        flags.add(flag);
      }
    }
  }
  return [...flags].sort();
}

/** 驱动一次 main：出口全落进内存字符串、fetch 只记调用，不发真网络。 */
async function runCli(argv: Array<string>): Promise<{
  code: number;
  fetchCalls: number;
  stderr: string;
  stdout: string;
}> {
  const fetchFake = vi.fn(() => Promise.resolve(new Response("{}")));
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    fetch: fetchFake,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, fetchCalls: fetchFake.mock.calls.length, stdout, stderr };
}

describe("旗标总表是唯一出处", () => {
  it("KNOWN_FLAGS === 三个解析器 case 标签的集合（不多不少、无重复）", () => {
    expect(new Set(KNOWN_FLAGS).size).toBe(KNOWN_FLAGS.length);
    expect([...KNOWN_FLAGS].sort()).toEqual(parserFlags());
  });

  it("总表里的每个旗标 parseArgs 都认：不报未知旗标", () => {
    for (const flag of KNOWN_FLAGS) {
      const { argErrors } = parseArgs([flag, "探针值"]);
      expect(
        argErrors.some((message) => message.includes("未知旗标")),
        flag,
      ).toBe(false);
    }
    expect(parseArgs(["--totally-bogus-flag"]).unknown).toEqual(["--totally-bogus-flag"]);
  });

  it("「带不带值」与解析器实际行为一致：带值的吃掉下一个 token，开关不吃", () => {
    for (const flag of KNOWN_FLAGS) {
      const probe = "探针值";
      const consumed = !parseArgs([flag, probe]).unknown?.includes(probe);
      expect(takesValue(flag), flag).toBe(consumed);
      const alone = parseArgs([flag]).argErrors;
      expect(
        alone.some((message) => message.includes("需要一个值")),
        flag,
      ).toBe(consumed);
    }
  });
});

describe("未知旗标 / 未知参数", () => {
  it("拼错的旗标报用法错误并提示最接近的旗标，不再被静默忽略", () => {
    const opts = parseArgs(["--project", "proj_1", "--idea", "x", "--visual-bible", "bible.md"]);
    expect(opts.visualBibleFile).toBe("");
    expect(opts.argErrors).toHaveLength(1);
    expect(opts.argErrors[0]).toContain("未知旗标 --visual-bible");
    expect(opts.argErrors[0]).toContain("--visual-bible-file");
    expect(validateArgs(opts).some((message) => message.includes("未知旗标"))).toBe(true);
  });

  it("整条 main 退 2、一个请求都不发", async () => {
    const run = await runCli(["--project", "proj_1", "--idea", "x", "--visual-bible", "bible.md"]);
    expect(run.code).toBe(2);
    expect(run.fetchCalls).toBe(0);
    expect(run.stderr).toContain("未知旗标 --visual-bible");
    expect(run.stderr).toContain("--visual-bible-file");
  });

  it.for([
    ["--aproval", "--approval"],
    ["--timout", "--timeout"],
    ["--jsn", "--json"],
    ["--h", "--help"],
  ] as const)("suggestFlag(%s) → %s", ([token, expected]) => {
    expect(suggestFlag(token)).toBe(expected);
  });

  it("离谁都远的 token 不乱猜；位置参数也报错", () => {
    expect(suggestFlag("--totally-bogus-flag")).toBe(null);
    const far = parseArgs(["--totally-bogus-flag"]).argErrors[0];
    expect(far).toContain("未知旗标 --totally-bogus-flag");
    expect(far).not.toContain("你是不是想写");
    expect(parseArgs(["多余的位置参数"]).argErrors[0]).toContain("未知参数「多余的位置参数」");
  });
});

describe("缺值", () => {
  it("带值的旗标到末尾没值 → 用法错误", () => {
    const opts = parseArgs(["--project", "p", "--idea", "x", "--poll"]);
    expect(opts.argErrors).toEqual(["--poll 需要一个值（已到参数末尾）；取值见 --help"]);
  });

  it("带值的旗标后面紧跟另一个旗标 → 用法错误，且后一个旗标不被吃掉", () => {
    const opts = parseArgs(["--project", "p", "--idea", "x", "--poll", "--json"]);
    expect(opts.argErrors[0]).toContain("--poll 需要一个值");
    expect(opts.argErrors[0]).toContain("--json");
    expect(opts.json).toBe(true);
    expect(opts.pollMs).toBe(3000);
  });

  it("开关旗标不吃值：--json --status 各自生效", () => {
    const opts = parseArgs(["--json", "--status"]);
    expect(opts.argErrors).toEqual([]);
    expect(opts.json).toBe(true);
    expect(opts.status).toBe(true);
  });
});

describe("取值校验", () => {
  it("--approval 只认 auto|stage|shot：拼错退 2 并列出三个值，不发请求", async () => {
    const opts = parseArgs(["--project", "p", "--idea", "x", "--approval", "shto"]);
    expect(opts.argErrors[0]).toContain("auto|stage|shot");
    expect(opts.argErrors[0]).toContain("shto");
    const run = await runCli(["--project", "p", "--idea", "x", "--approval", "shto"]);
    expect(run.code).toBe(2);
    expect(run.fetchCalls).toBe(0);
    for (const value of ["auto", "stage", "shot"]) {
      expect(parseArgs(["--approval", value]).approval).toBe(value);
    }
  });

  it.for(["abc", "0", "-5", "1.5", ""] as const)("--poll %s 不是正整数毫秒 → 用法错误", (value) => {
    const opts = parseArgs(["--poll", value]);
    expect(opts.argErrors[0]).toContain(`--poll 需要正整数毫秒（如 3000），收到「${value}」`);
    expect(opts.pollMs).toBe(3000);
  });

  it("--poll 500 / --timeout 60000 正常落值；--timeout abc 报错", () => {
    expect(parseArgs(["--poll", "500", "--timeout", "60000"])).toMatchObject({
      pollMs: 500,
      timeoutMs: 60_000,
      argErrors: [],
    });
    expect(parseArgs(["--timeout", "abc"]).timeoutMs).toBe(30 * 60 * 1000);
    expect(parseArgs(["--timeout", "abc"]).argErrors[0]).toContain("--timeout 需要正整数毫秒");
  });

  it.for(["banana", "16", "016:9", "1234:1", "16:0", "a:b"] as const)(
    "--size %s 不是 W:H → 用法错误",
    (value) => {
      const opts = parseArgs(["--size", value]);
      expect(opts.sizeRatio).toBe("");
      expect(opts.argErrors[0]).toContain(`--size 要写成 W:H`);
      expect(opts.argErrors[0]).toContain(`收到「${value}」`);
    },
  );

  it("--size 合法时原样落值并进 run.start 的 size.ratio", () => {
    for (const value of ["16:9", "9:16", "1:1", "999:100"]) {
      const opts = parseArgs(["--project", "p", "--idea", "x", "--size", value]);
      expect(opts.argErrors).toEqual([]);
      expect(buildStartCall(opts).body).toMatchObject({ json: { size: { ratio: value } } });
    }
  });

  it("--clarity 不分大小写并归一成档位名（2K → 2k、4m → 4M）", () => {
    const cases: Array<[string, string]> = [
      ["1k", "1k"],
      ["2K", "2k"],
      ["4k", "4k"],
      ["1M", "1M"],
      ["2m", "2M"],
      ["4M", "4M"],
    ];
    for (const [given, expected] of cases) {
      const opts = parseArgs(["--clarity", given]);
      expect(opts.clarity, given).toBe(expected);
      expect(opts.argErrors, given).toEqual([]);
    }
  });

  it("--clarity banana → 用法错误，请求体里不带 size", async () => {
    const opts = parseArgs(["--project", "p", "--idea", "x", "--clarity", "banana"]);
    expect(opts.argErrors[0]).toContain("1k|2k|4k|1M|2M|4M");
    expect(buildStartCall(opts).body).toEqual({
      json: { projectId: "p", goal: "x", approvalMode: "auto", source: "cli" },
    });
    const run = await runCli(["--project", "p", "--idea", "x", "--clarity", "banana"]);
    expect(run.code).toBe(2);
    expect(run.fetchCalls).toBe(0);
  });

  it("--mode 只认 gacha|reprompt：非法值退 2，不回落 gacha 去重出", async () => {
    const argv = ["--session", "s1", "--regenerate-shot", "shot_1", "--mode", "banana"];
    const opts = parseArgs(argv);
    expect(opts.argErrors[0]).toContain("gacha|reprompt");
    expect(opts.regenMode).toBe("gacha");
    const run = await runCli(argv);
    expect(run.code).toBe(2);
    expect(run.fetchCalls).toBe(0);
    expect(
      parseArgs(["--session", "s1", "--regenerate-shot", "shot_1", "--mode", "reprompt"]).regenMode,
    ).toBe("reprompt");
  });
});

describe("缺 --project 的提示按模式分叉", () => {
  it("控制动词 / --status 不提 --new（它们与 --new 互斥）", () => {
    for (const argv of [["--pause"], ["--resume"], ["--approve"], ["--cancel"], ["--status"]]) {
      const hint = validateArgs(parseArgs(argv)).find((message) =>
        message.includes("缺少 --project"),
      );
      expect(hint, argv.join(" ")).toContain("--list-projects");
      expect(hint, argv.join(" ")).not.toContain("--new");
    }
  });

  it("发起模式仍提示可以用 --new 自建", () => {
    const hint = validateArgs(parseArgs([])).find((message) => message.includes("缺少 --project"));
    expect(hint).toContain("--new");
  });
});
