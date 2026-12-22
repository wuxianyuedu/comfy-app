/**
 * `scripts/gates/check-write-origin-gate.cjs`（#4723 的防复发门禁）：带写方法
 * （POST/PUT/DELETE/PATCH）的 REST 路由必须过 `~/server/lib/same-origin` 的
 * 统一同源出口。硬闸：命中即退 1。同 `check-ui-logic-separation`：复制进一次性
 * workspace 再跑，绝不往真 `src/` 种文件（并行会话共用检出）。
 */
import { defineGateRepo, expectGateRan } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-write-origin-gate.cjs",
});

test("带写方法但未过同源闸 → 红并点名文件", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", "export async function POST() {\n  return null;\n}\n");
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/app/api/x/route.ts");
  expect(r.output).toContain("同源闸");
});

test("过闸的写路由 → 绿", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectCrossOriginWrite } from "~/server/lib/same-origin";\n' +
      "export async function POST(req: Request) {\n" +
      "  const crossOrigin = rejectCrossOriginWrite(req);\n" +
      "  if (crossOrigin !== null) {\n" +
      "    return crossOrigin;\n" +
      "  }\n" +
      "  return null;\n" +
      "}\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
});

test("只读路由（仅 GET）不要求过闸", ({ repo }) => {
  repo.write("src/app/api/x/route.ts", "export async function GET() {\n  return null;\n}\n");
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
});

test("再导出写方法但未过闸 → 红（负控）", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'const handler = (req: Request) => new Response("ok");\n' +
      "export { handler as GET, handler as POST };\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/app/api/x/route.ts");
  expect(r.output).toContain("未过同源闸");
});

test("再导出写方法且已过闸 → 绿", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectCrossOriginWrite } from "~/server/lib/same-origin";\n' +
      "const handler = (req: Request) => {\n" +
      "  const crossOrigin = rejectCrossOriginWrite(req);\n" +
      "  if (crossOrigin !== null) return crossOrigin;\n" +
      '  return new Response("ok");\n' +
      "};\n" +
      "export { handler as GET, handler as POST };\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
  expect(r.output).toContain("含写方法 1 份");
});

test("const 导出写方法且已过闸 → 绿", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    'import { rejectCrossOriginWrite } from "~/server/lib/same-origin";\n' +
      "const handlers = { GET: (req: Request) => new Response('ok'), POST: (req: Request) => new Response('ok') };\n" +
      "export const GET = handlers.GET;\n" +
      "export const POST = (req: Request) => {\n" +
      "  const crossOrigin = rejectCrossOriginWrite(req);\n" +
      "  if (crossOrigin !== null) return crossOrigin;\n" +
      "  return handlers.POST(req);\n" +
      "};\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(0);
  expect(r.output).toContain("含写方法 1 份");
});

test("写方法字样存在但导出形态未识别 → 红并提示人工确认", ({ repo }) => {
  repo.write(
    "src/app/api/x/route.ts",
    "const METHODS = { POST: true };\nexport default METHODS;\n",
  );
  const r = repo.run();
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("需人工确认");
});
