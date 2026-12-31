import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 6 部分", () => {
  test("走 onNextFrame 的落点不再被 P39 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/after-frame.ts",
      [
        'import { onNextFrame } from "~/lib/next-frame";',
        "export function recenter(el: HTMLElement) {",
        "  return onNextFrame(() => {",
        '    el.scrollIntoView({ block: "nearest" });',
        "  });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("裸调 copyText 而不接反馈出口直接阻断（规范 P40）", ({ repo }) => {
    repo.write(
      "src/components/studio/copy-all.tsx",
      [
        'import { copyText } from "~/lib/browser-io";',
        "export function CopyAll({ text }: { text: string }) {",
        "  return <Button onClick={() => void copyText(text)}>复制</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P40");
  });

  test("走 useCopyFeedback 的落点不再被 P40 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/copy-all.tsx",
      [
        'import { useCopyFeedback } from "~/components/ui/use-copy-feedback";',
        "export function CopyAll({ text }: { text: string }) {",
        '  const copy = useCopyFeedback({ onFailure: "silent" });',
        "  return <Button onClick={() => copy(text)}>复制</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("在 lib 层裸调 copyText 也计 P40（这条账横跨两侧）", ({ repo }) => {
    repo.write(
      "src/lib/media/upload-client.ts",
      [
        'import { copyText } from "~/lib/browser-io";',
        "export async function copyLink(url: string) {",
        "  await copyText(url);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P40");
  });

  test("REST 路由自己定义 isRecord 直接阻断（规范 P41）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "function isRecord(v: unknown): v is Record<string, unknown> {",
        '  return typeof v === "object" && v !== null;',
        "}",
        "export async function POST(req: Request) {",
        "  const body = await req.json();",
        "  if (!isRecord(body)) {",
        '    return NextResponse.json({ error: "请求体必须是对象" }, { status: 400 });',
        "  }",
        "  return NextResponse.json({ ok: true });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P41");
  });

  test("手写「取 JSON + 400 信封」但不定义 isRecord 也计 P41", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "export async function POST(req: Request) {",
        "  let body: unknown;",
        "  try {",
        "    body = await req.json();",
        "  } catch {",
        '    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });',
        "  }",
        "  return NextResponse.json({ ok: true });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P41");
  });

  test("走 readJsonRecord 的 REST 路由不再被 P41 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        'import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";',
        "export async function POST(req: Request) {",
        "  const body = await readJsonRecord(req);",
        "  if (isErrorResponse(body)) return body;",
        "  return NextResponse.json({ ok: true, kind: body.kind });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("catch 形参叫 error 但信封里没有 error 键，不算 P41（纯改名不判红）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "export async function POST(req: Request) {",
        "  try {",
        "    await req.json();",
        "    return NextResponse.json({ ok: true });",
        "  } catch (error) {",
        "    return NextResponse.json({",
        "      ok: false,",
        "      detail: String(error),",
        "    });",
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P42：错误文案的「动作前缀」（规范 §16.2.4.45）────────────────────
   *
   * 判据取「**动作前缀 + 冒号 + 紧跟一个错误取值动作**」这个签名。
   * 两个条件必须同时成立：只数冒号会把任何「标题：正文」的界面文案算上，
   * 只数 `String(` 会把日志里别的转换算上。 */

  test("自拼「动作前缀 + 错误详情」直接阻断（规范 P42）", ({ repo }) => {
    repo.write(
      "src/components/studio/workflow-library/hooks/use-import.ts",
      [
        "export function load() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    return "无法读取文件：" + errorMessage(e, "未知错误");',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P42");
  });

  test("`String(e)` 绕开取值出口的那一档同样计 P42（更差的那种也要数）", ({ repo }) => {
    /* 这条账里**更差**的一半正是这一档：`String(e)` 对 `new Error("")` 产出
     * `"Error"`、对 tRPC 投出的普通对象产出 `"[object Object]"`，
     * 而且绕过网络层翻译。判据只认「后面跟着一个错误取值动作」这个签名，
     * 两种写法都在内。 */
    repo.write(
      "src/components/studio/custom-nodes/hooks/use-settings.ts",
      [
        "export function save() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    setError("读取配置失败：" + String(e));',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P42");
  });

  test("走 errorText 的落点不再被 P42 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/workflow-library/hooks/use-import.ts",
      [
        'import { errorText } from "~/lib/error-message";',
        "export function load() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    return errorText(e, "无法读取文件");',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("「标题：正文」的普通界面文案不算 P42（判据太宽会逼人改坏文案）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Hint.tsx",
      ["export function Hint() {", '  return <p>{"导出失败：请检查磁盘空间"}</p>;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("动作名当 errorMessage 的 fallback 不算 P42（那一档结果本就正确）", ({ repo }) => {
    /* `errorMessage(e, "保存失败")` 的产物就是「保存失败」，没有拼前缀 ——
     * 它表达不了「动作 + 详情」两段式，但也不是这条账要消灭的写法。 */
    repo.write(
      "src/components/studio/panels/badge.ts",
      [
        'import { errorMessage } from "~/lib/error-message";',
        "export function text(e: unknown) {",
        '  return errorMessage(e, "保存失败");',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P43：复制失败的固定提示句（规范 §16.2.4.46）──────────────────────
   *
   * 这是 P40 的下一层：P40 管「成败说不说」，P43 管「说了什么」。
   * 判据取固定句的**语义内核**「剪贴板不可用」，而不取标题「复制失败」。 */

  test("手写「剪贴板不可用」那一句直接阻断（规范 P43）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        "export function CopyRow({ failed }: { failed: boolean }) {",
        '  return <span title={failed ? "复制失败：剪贴板不可用，请手动选中后复制" : "复制"} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P43");
  });

  test("走 copyFailureText 的落点不再被 P43 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        'import { copyFailureText } from "~/components/ui/use-copy-feedback";',
        'import { Hint } from "~/components/ui/hint";',
        "export function CopyRow({ failed }: { failed: boolean }) {",
        "  return (",
        "    <Hint label={failed ? copyFailureText() : '复制'}>",
        "      <span>{failed ? '复制失败' : '复制'}</span>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("只说标题「复制失败」不点出剪贴板原因的不算 P43（各面板本来就该说不一样）", ({ repo }) => {
    /* 判据太宽会逼人把每处标题都改成同一句 —— 而标题恰恰该保留面板自己的
     * 说法（与 `errorText` 同款：动作前缀是调用处的事）。 */
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "export function CopyRow({ failed }: { failed: boolean }) {",
        "  return (",
        "    <Hint label={failed ? '复制失败，请重试' : '复制'}>",
        "      <span>{failed ? '复制失败，请重试' : '复制'}</span>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P44：把一段文本按最大长度截断（规范 §16.2.4.48）──────────────────
   *
   * 这条账的**边界**最要紧：本仓库里 `slice(0, 8)` / `slice(0, 12)` 大量出现
   * 在「id / sha 短码」上，那些不是「文本被切了一刀」。判据取 **N ≥ 24**
   * 来分开这两档。 */

  test("手写文本截断（slice + 省略号）直接阻断（规范 P44）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Title.tsx",
      [
        "export function Title({ p }: { p: string }) {",
        "  return <span>{p.length > 40 ? `${p.slice(0, 40)}…` : p}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P44");
  });

  test("走 clampText 的落点不再被 P44 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Title.tsx",
      [
        'import { TITLE_MAX, clampText } from "~/lib/text-clamp";',
        "export function Title({ p }: { p: string }) {",
        "  return <span>{clampText(p, { maxLength: TITLE_MAX })}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("id / sha 短码的 slice(0, 8) 不被 P44 误伤（那是完整标识，不是「被切了」）", ({ repo }) => {
    /* 这是本条判据的**边界**：短码旁边的 `…` 是显示约定，不是「这段被截断」。
     * 判据取 N ≥ 24，就是为把它们分开 —— 太宽会把 20+ 处短码全算成违规。 */
    repo.write(
      "src/components/studio/panels/Ids.tsx",
      [
        "export const short = (id: string) => `${id.slice(0, 8)}…`;",
        "export const hash = (h: string) => `${h.slice(0, 12)}…`;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到截断不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Documented.tsx",
      "/* 这里此前是 `${p.slice(0, 40)}…`，已改走 text-clamp 的 clampText。 */\nexport const D = () => null;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P45：一个异步动作重试几次、退避多久（规范 §16.2.4.49）────────────
   *
   * 判据取**指数退避的算术** `* 2 ** …` —— 它在本仓库与「退避」一一对应。
   * 固定间隔一侧**不**做机器判据（`for (let i = 0; i < 5; i++)` 太常见，
   * 数它只会逼人把循环写成别的形状去迎合判据）。 */

  test("自写指数退避算术直接阻断（规范 P45）", ({ repo }) => {
    repo.write(
      "src/lib/comfyui/ws-reconnect-extra.ts",
      [
        "export function nextDelay(attempt: number): number {",
        "  return Math.min(1000 * 2 ** attempt, 15000);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P45");
  });
});
