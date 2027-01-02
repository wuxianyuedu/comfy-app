/**
 * `scripts/gates/check-read-side-effect-guard.cjs`（重副作用 GET 的防复发门禁）：
 * 起子进程 / 对外发请求 / 全仓扫描的 `GET` 路由必须过 `~/server/lib/read-side-effect-guard`
 * 的闸（跨站与无 Origin 的 `<img>` / 导航形态也拒、非回环拒、按端点限流）。
 * 硬闸：命中即退 1。与 `check-write-origin-gate.test.ts` 同款 —— 复制进一次性沙箱再跑。
 */
import { defineGateRepo, expectGateRan } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-read-side-effect-guard.cjs",
});

const PLAIN_GET = "export async function GET() {\n  return null;\n}\n";

test("重副作用 GET 但未过闸 → 红并点名文件", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'export async function GET() {\n  return spawn("python");\n}\n',
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/app/api/x/route.ts");
  expect(r.output).toContain("未过读端点闸");
});

test("过了合成出口的 GET → 绿", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectUnguardedSideEffectRead } from "~/server/lib/read-side-effect-guard";\n' +
      "export async function GET(req: Request) {\n" +
      '  const blocked = rejectUnguardedSideEffectRead(req, "x-read", 10);\n' +
      "  if (blocked !== null) {\n" +
      "    return blocked;\n" +
      "  }\n" +
      '  return spawn("python");\n' +
      "}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
  expect(r.output).toContain("重副作用 GET 1 个全部过闸");
});

test("只读 GET（无重副作用调用）不要求过闸", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", PLAIN_GET);
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
  expect(r.output).toContain("重副作用 GET 0 个");
});

test("注释里提到 spawn( 不算站点（不当成重副作用）", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    "// 这里以前会 spawn( 一个子进程，现在不做了\nexport async function GET() {\n  return null;\n}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
  expect(r.output).toContain("重副作用 GET 0 个");
});

test("委托给同目录模块里的重副作用同样算（模块没挂闸 → 红）", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { run } from "./scan";\nexport async function GET() {\n  return run();\n}\n',
  );
  repo.write(
    "src/app/api/x/scan.ts",
    "export function run() {\n  return safeFetch('http://x');\n}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/app/api/x/route.ts");
});

test("同目录模块自己挂了闸 → 绿（与写端点那条判据同形）", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { run } from "./scan";\nexport async function GET() {\n  return run();\n}\n',
  );
  repo.write(
    "src/app/api/x/scan.ts",
    'import { rejectCrossSiteRead } from "~/server/lib/read-side-effect-guard";\n' +
      "export function run(req: Request) {\n" +
      "  if (rejectCrossSiteRead(req) !== null) {\n" +
      "    return null;\n" +
      "  }\n" +
      "  return safeFetch('http://x');\n" +
      "}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
});
