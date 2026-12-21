/**
 * `scripts/gates/check-write-rate-limit.cjs`（写端点限流覆盖的防复发门禁）：带写方法
 * （POST/PUT/DELETE/PATCH）的 REST 路由必须挂滑动窗口，或在豁免台账里登记带理由的
 * 豁免。硬闸：命中即退 1。与 `check-write-origin-gate.test.ts` 同款 —— 复制进一次性
 * 沙箱再跑，绝不往真 `src/` 种文件（并行会话共用检出）。
 */
import { defineGateRepo, expectGateRan } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-write-rate-limit.cjs",
});

const WRITE_ONLY = "export async function POST() {\n  return null;\n}\n";

test("带写方法但未挂限流 → 红并点名文件", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", WRITE_ONLY);
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/app/api/x/route.ts");
  expect(r.output).toContain("限流");
});

test("挂了 REST 薄出口的写路由 → 绿", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";\n' +
      "export async function POST(req: Request) {\n" +
      '  const limited = rejectOverRateLimit(req, "x-write", 20);\n' +
      "  if (limited !== null) {\n" +
      "    return limited;\n" +
      "  }\n" +
      "  return null;\n" +
      "}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
});

test("只读路由（仅 GET）不要求挂闸", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", "export async function GET() {\n  return null;\n}\n");
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
});

test("登记了理由的豁免 → 绿；理由写成占位说法 → 红", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", WRITE_ONLY);
  repo.write(
    "scripts/gates/.write-rate-limit-exempt.json",
    JSON.stringify([{ path: "src/app/api/x/route.ts", why: "本机健康探针，前端每秒轮询一次" }]),
  );
  const ok = repo.run();
  expectGateRan(ok);
  expect(ok.code).toBe(0);

  repo.write(
    "scripts/gates/.write-rate-limit-exempt.json",
    JSON.stringify([{ path: "src/app/api/x/route.ts", why: "历史遗留" }]),
  );
  const bad = repo.run();
  expectGateRan(bad);
  expect(bad.code).toBe(1);
  expect(bad.output).toContain("理由");
});

test("源码已经挂闸却还留着豁免 → 红（台账与事实对账）", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";\n' +
      "export async function POST(req: Request) {\n" +
      '  const limited = rejectOverRateLimit(req, "x-write", 20);\n' +
      "  if (limited !== null) {\n" +
      "    return limited;\n" +
      "  }\n" +
      "  return null;\n" +
      "}\n",
  );
  repo.write(
    "scripts/gates/.write-rate-limit-exempt.json",
    JSON.stringify([{ path: "src/app/api/x/route.ts", why: "本机健康探针，前端每秒轮询一次" }]),
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("豁免该撤");
});
