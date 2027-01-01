import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 7 部分", () => {
  test("走 backoffDelayMs 的落点不再被 P45 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/comfyui/ws-reconnect-extra.ts",
      [
        'import { WS_RECONNECT, backoffDelayMs } from "~/lib/retry-policy";',
        "export function nextDelay(attempt: number): number {",
        "  return backoffDelayMs({ ...WS_RECONNECT, attempt });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("普通的平方运算不算退避（P45 只认「2 的幂」这个签名）", ({ repo }) => {
    repo.write(
      "src/lib/geometry.ts",
      "export const area = (r: number) => Math.PI * 2 * r;\nexport const square = (x: number) => x * x;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P46：手拼日期串（规范 §16.2.4.50）────────────────────────────── */

  test("手拼日期串直接阻断（规范 P46）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Day.tsx",
      [
        "export const day = (d: Date) => {",
        '  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P46");
  });

  test("走 formatDate 家族的落点不再被 P46 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Day.tsx",
      [
        'import { formatDate } from "~/lib/time-format";',
        "export const day = (d: Date) => formatDate(d);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("同天判定里的 getMonth()/getDate() 比较不被 P46 误伤（那不是「拼日期串」）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/SameDay.ts",
      [
        "export const same = (a: Date, b: Date) =>",
        "  a.getFullYear() === b.getFullYear() &&",
        "  a.getMonth() === b.getMonth() &&",
        "  a.getDate() === b.getDate();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P47：扩展名 ⇄ MIME 映射表（规范 §16.2.4.51）───────────────────
   *
   * 判据锚**映射表的形态**（`"image/x": "ext"` / `".ext": "image/x"`），
   * 不数单个 `?? "image/png"` 兜底 —— 那是调用处的域选择。 */

  test("自写扩展名 ⇄ MIME 映射表直接阻断（规范 P47）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      [
        "const MIME_BY_EXT: Record<string, string> = {",
        '  ".png": "image/png",',
        '  ".mp4": "video/mp4",',
        "};",
        "export const pick = (e: string) => MIME_BY_EXT[e];",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P47");
  });

  test("走 mime-ext 出口的落点不再被 P47 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      [
        'import { mimeForExt } from "~/lib/media/mime-ext";',
        "export const pick = (e: string) => mimeForExt(e);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("单个 MIME 兜底字面量不算 P47（那是调用处的域选择，不是一张表）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      ['export const fallback = (m: string | null) => m ?? "image/png";'].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P48：unknown 当宽松对象视图（规范 §16.2.4.52）─────────────────────
   *
   * 判据锚**转成视图**的那一处形态（`typeof X === "object" && X !== null`
   * 之后紧跟 `as Record<string, unknown>`，同一变量名）。刻意**不数**另外
   * 两种形态 —— 「就地读一个字段」与「取反早退守卫」，它们套出口只会更绕。 */

  test("自写 unknown → 宽松对象视图直接阻断（规范 P48）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function asThing(v: unknown): Record<string, unknown> | null {",
        '  return typeof v === "object" && v !== null',
        "    ? (v as Record<string, unknown>)",
        "    : null;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P48");
  });

  test("走 asRecord 出口的落点不再被 P48 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { asRecord } from "~/lib/is-record";',
        "export const name = (v: unknown) => asRecord(v)?.name;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("「就地读一个字段」（typeof + in 判据）不算 P48", ({ repo }) => {
    /* `typeof e === "object" && e !== null && "message" in e` 是就地读字段：
     * 套出口要写成 `asRecord(e)?.message` 再判类型，反而多一层。
     * 第一版判据把它算进来，一次报出 24 处，一半是它。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function msg(e: unknown): string {",
        '  if (typeof e === "object" && e !== null && "message" in e) {',
        "    return String((e as { message: unknown }).message);",
        "  }",
        '  return "";',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("「取反早退」的守卫不算 P48（收窄后立刻用掉，没有视图这回事）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function read(body: unknown): string | null {",
        '  if (typeof body !== "object" || body === null) return null;',
        '  return String((body as { detail?: unknown }).detail ?? "");',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P49：文件名安全化（规范 §16.2.4.53）─────────────────────────────
   *
   * 判据锚 `replace(/[^…]/g, "_")` 这一条替换形态 —— 精确到「把一批字符
   * 换成下划线」，不数别的 `replace`（`.` → `-`、空格归一都不在此列）。 */

  test("自写「非法字符换下划线」的文件名安全化直接阻断（规范 P49）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [String.raw`export const safe = (n: string) => n.replace(/[^\w.-]/g, "_");`].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P49");
  });

  test("走 safe-name 出口的落点不再被 P49 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        'import { safeFileNameSegment } from "~/lib/safe-name";',
        "export const safe = (n: string) => safeFileNameSegment(n);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("别的 replace（空格归一 / 去掉尾斜杠）不算 P49", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        String.raw`export const norm = (n: string) => n.replace(/\s+/g, " ").trim();`,
        String.raw`export const strip = (u: string) => u.replace(/\/+$/, "");`,
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P50：数字精度格式化（规范 §16.2.4.54）──────────────────────────
   *
   * 判据锚 `toFixed(` 这个 API 本身 —— 它是本条账唯一的签名
   *（`Math.round(v * 100) / 100` 那类写法里也必然有一个 `toFixed`）。 */

  test("自写数字精度格式化直接阻断（规范 P50）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      ["export const show = (v: number) => `${v.toFixed(2)}px`;"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P50");
  });

  test("走 number-format 出口的落点不再被 P50 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        'import { fixed } from "~/lib/number-format";',
        'export const show = (v: number) => `${fixed(v, 2) ?? ""}px`;',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("像素取整（Math.round / padStart）不算 P50（那是别的账）", ({ repo }) => {
    /* 判据太宽会逼人改坏代码：`Math.round(x)` 与 `String(n).padStart(2, "0")`
     * 在本仓库大量用在坐标取整与补零上，它们**不是**「按某档精度写数」。 */
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const snap = (v: number) => Math.round(v / 8) * 8;",
        'export const pad = (v: number) => String(v).padStart(2, "0");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P51：去重合并 / 区域设置排序（规范 §16.2.4.55）───────────────── */

  test("自写区域设置排序直接阻断（规范 P51）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const list = (xs: string[]) =>",
        "  [...new Set(xs)].sort((a, b) => a.localeCompare(b));",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P51");
  });

  test("走 ordered-set 出口的落点不再被 P51 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        'import { uniqueSorted } from "~/lib/ordered-set";',
        "export const list = (xs: string[]) => uniqueSorted(xs);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("数值比较器与不带比较器的 sort（码位序）不算 P51", ({ repo }) => {
    /* 「按当前区域设置」与「按字符串码位」是**两种判据**：后者在不带比较器
     * 的 `.sort()` 里是合法且另有所指的写法，数进来会逼人改坏代码。 */
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const byCount = (xs: number[]) => [...xs].sort((a, b) => b - a);",
        "export const byCode = (xs: string[]) => [...xs].sort();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P52：data URL（规范 §16.2.4.56）──────────────────────────────── */

  test("自拼 data URL 直接阻断（规范 P52）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        "export const inline = (b64: string, mime: string) =>",
        "  `data:${mime};base64,${b64}`;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("自切 data URL 载荷（indexOf 逗号）直接阻断（规范 P52）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      ["export const payload = (url: string) =>", '  url.slice(url.indexOf(",") + 1);'].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("更差的那种写法（split 逗号）也数得到 —— 与 data: 同现才计 P52", ({ repo }) => {
    /* 与 P13「只数合规的那种、漏掉更差的那种」同款：判据漏掉更差的写法，
     * 被拦下的就永远只是合规者。但 `split(",")` 另有 CSV 解析的用法，
     * 故要求与 `data:` 前缀同现。 */
    repo.write(
      "src/server/thing.ts",
      [
        "export const payload = (url: string) => {",
        '  if (!url.startsWith("data:")) return null;',
        '  return url.split(",")[1] ?? null;',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("CSV 解析里的 split 逗号不算 P52（同文件没有 data: 前缀）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      ["export const names = (raw: string) =>", '  raw.split(",").map((x) => x.trim());'].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});
