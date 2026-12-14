/**
 * 环境变量契约判据自测（ISSUE #5424）。
 *
 * 判据本体是纯函数（`evaluateContract` / `parseEnvSchema` / `nextPublicReads`），
 * 用例直接喂源码文本 —— 不搭临时仓库也能覆盖「哪一面漂了」的每一种形状。
 * 末尾一条集成用例跑真脚本：它判的是**本仓现在这一刻**的三面一致，改了
 * `src/env.js` 或 `.env.example` 却漏了另一边，那一条会当场红。
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

type Read = { file: string; key: string; line: number };
type EnvContractGate = {
  ENV_EXAMPLE_EXEMPT: Map<string, string>;
  envExampleKeys: (source: string) => Set<string>;
  evaluateContract: (input: { envSource: string; exampleSource: string; reads: Array<Read> }) => {
    problems: Array<string>;
    schema: { clientKeys: Array<string>; runtimeEnvKeys: Array<string>; serverKeys: Array<string> };
  };
  nextPublicReads: (source: string, file: string) => Array<Read>;
  parseEnvSchema: (source: string) => {
    clientKeys: Array<string>;
    runtimeEnvKeys: Array<string>;
    serverKeys: Array<string>;
  };
};

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/gates/check-env-contract.cjs");
const requireCjs = createRequire(import.meta.url);

/**
 * `.cjs` 判据没有类型：出口形状在这里做运行时守卫，不走 `as` 断言
 * （与 `tests/eslint-exemption-staleness.test.ts` 同一写法）。
 */
function isEnvContractGate(value: unknown): value is EnvContractGate {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const keys = new Set(Object.keys(value));
  return (
    ["envExampleKeys", "evaluateContract", "nextPublicReads", "parseEnvSchema"] as const
  ).every((key) => keys.has(key));
}

const loadedGate: unknown = requireCjs(SCRIPT);
if (!isEnvContractGate(loadedGate)) {
  throw new Error(
    "环境变量契约判据的出口形状不对（缺 envExampleKeys/evaluateContract/nextPublicReads/parseEnvSchema）",
  );
}
const gate = loadedGate;

const GREEN_ENV = `
import { createEnv } from "@t3-oss/env-nextjs";

export const env = createEnv({
  server: {
    BETTER_AUTH_SECRET: z.string(),
    DATABASE_URL: z.url(),
    NODE_ENV: z.enum(["development", "test"]).default("development"),
    LOG_LEVEL: z.enum(["info"]).default("info"),
  },
  client: {
    NEXT_PUBLIC_PERF_COLLECT: z.enum(["0", "1"]).optional(),
  },
  runtimeEnv: {
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    LOG_LEVEL: process.env.LOG_LEVEL,
    NEXT_PUBLIC_PERF_COLLECT: process.env.NEXT_PUBLIC_PERF_COLLECT,
  },
  emptyStringAsUndefined: true,
});
`;

const GREEN_EXAMPLE = `
BETTER_AUTH_SECRET=""
DATABASE_URL="file:./db.sqlite"
LOG_LEVEL="info"
# NEXT_PUBLIC_PERF_COLLECT="1"
`;

const GREEN_READS: Array<Read> = [
  { file: "src/lib/perf/runtime-collector.ts", key: "NEXT_PUBLIC_PERF_COLLECT", line: 169 },
];

describe("check-env-contract", () => {
  it("从 env.js 里取到 server / client / runtimeEnv 三段的键", () => {
    const schema = gate.parseEnvSchema(GREEN_ENV);
    expect(schema.serverKeys).toEqual([
      "BETTER_AUTH_SECRET",
      "DATABASE_URL",
      "NODE_ENV",
      "LOG_LEVEL",
    ]);
    expect(schema.clientKeys).toEqual(["NEXT_PUBLIC_PERF_COLLECT"]);
    expect(schema.runtimeEnvKeys).toHaveLength(5);
  });

  it("`.env.example` 的注释形态也算文档化", () => {
    const keys = gate.envExampleKeys(GREEN_EXAMPLE);
    expect(keys.has("DATABASE_URL")).toBe(true);
    expect(keys.has("NEXT_PUBLIC_PERF_COLLECT")).toBe(true);
    expect(keys.has("NODE_ENV")).toBe(false);
  });

  it("member 与字符串下标两种读取形态都能抓出行号", () => {
    const reads = gate.nextPublicReads(
      'const a = process.env.NEXT_PUBLIC_A;\nconst b = process.env["NEXT_PUBLIC_B"];\n',
      "src/a.ts",
    );
    expect(reads).toEqual([
      { file: "src/a.ts", key: "NEXT_PUBLIC_A", line: 1 },
      { file: "src/a.ts", key: "NEXT_PUBLIC_B", line: 2 },
    ]);
  });

  it("三面一致时零问题", () => {
    const { problems } = gate.evaluateContract({
      envSource: GREEN_ENV,
      exampleSource: GREEN_EXAMPLE,
      reads: GREEN_READS,
    });
    expect(problems).toEqual([]);
  });

  it("runtimeEnv 漏一个 schema 键 ⇒ 红", () => {
    const broken = GREEN_ENV.replace("    LOG_LEVEL: process.env.LOG_LEVEL,\n", "");
    const { problems } = gate.evaluateContract({
      envSource: broken,
      exampleSource: GREEN_EXAMPLE,
      reads: GREEN_READS,
    });
    expect(problems.some((p) => p.includes("runtimeEnv 缺少 LOG_LEVEL"))).toBe(true);
  });

  it("runtimeEnv 多出一个没人声明的键 ⇒ 红", () => {
    const broken = GREEN_ENV.replace(
      "    LOG_LEVEL: process.env.LOG_LEVEL,",
      "    LOG_LEVEL: process.env.LOG_LEVEL,\n    GHOST: process.env.GHOST,",
    );
    const { problems } = gate.evaluateContract({
      envSource: broken,
      exampleSource: GREEN_EXAMPLE,
      reads: GREEN_READS,
    });
    expect(problems.some((p) => p.includes("runtimeEnv 多出 GHOST"))).toBe(true);
  });

  it("schema 有、示例没有 ⇒ 红；NODE_ENV 的豁免不误报", () => {
    const exampleMissingLogLevel = GREEN_EXAMPLE.replace('LOG_LEVEL="info"\n', "");
    const { problems } = gate.evaluateContract({
      envSource: GREEN_ENV,
      exampleSource: exampleMissingLogLevel,
      reads: GREEN_READS,
    });
    expect(problems.some((p) => p.includes("LOG_LEVEL") && p.includes(".env.example"))).toBe(true);
    expect(problems.some((p) => p.includes("NODE_ENV"))).toBe(false);
  });

  it("读取了未声明的 NEXT_PUBLIC 键 ⇒ 红并给文件:行", () => {
    const { problems } = gate.evaluateContract({
      envSource: GREEN_ENV,
      exampleSource: GREEN_EXAMPLE,
      reads: [{ file: "src/x.ts", key: "NEXT_PUBLIC_GHOST", line: 7 }],
    });
    expect(problems.some((p) => p.includes("src/x.ts:7") && p.includes("NEXT_PUBLIC_GHOST"))).toBe(
      true,
    );
  });

  it("真仓库当前三面一致（跑真脚本，退出 0）", () => {
    const output = execFileSync(process.execPath, [SCRIPT], {
      cwd: path.resolve(import.meta.dirname, ".."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(output).toContain("环境变量契约一致");
  });
});
