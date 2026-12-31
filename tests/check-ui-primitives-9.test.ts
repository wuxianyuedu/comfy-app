import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 9 部分", () => {
  test("结算助手（finish / settle / done）写法的超时也计入 P58", ({ repo }) => {
    /* `waitForDetachMediator` 把「这一轮结束」收成 `finish()`，定时器到点调它 ——
     * 只看 `resolve(` 会漏掉这一档。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function wait(child: { once: (e: string, f: () => void) => void }) {",
        "  return new Promise<number | null>((resolve) => {",
        "    let settled = false;",
        "    const finish = (v: number | null) => { if (settled) return; settled = true; resolve(v); };",
        "    child.once('exit', () => finish(0));",
        "    const timer = setTimeout(() => finish(null), 5000);",
        "    return timer;",
        "  }).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });

  test("走 with-timeout 出口的落点不再被 P58 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { withTimeout } from "~/lib/with-timeout";',
        "export const w = <T,>(p: Promise<T>, ms: number) =>",
        "  withTimeout(p, ms, { message: '慢' });",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("两路来源抢跑（Promise.race 但无 setTimeout）不算 P58（那不是超时）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export const fastest = async (a: Promise<number>, b: Promise<number>) => {",
        "  const w = await Promise.race([a, b]);",
        "  return w;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("看门狗 / 防抖（setTimeout 到点做事、不结算 Promise）不算 P58", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function arm(kick: () => void, ms: number) {",
        "  const timer = setTimeout(() => {",
        "    void kick();",
        "  }, ms);",
        "  return timer;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P59：数值夹取（规范 §16.2.4.63）─────────────────────────────── */

  test("手写 Math.min / Math.max 嵌套的夹取直接阻断（规范 P59）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function pick(page: number, total: number) {",
        "  return Math.min(Math.max(1, page), total);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P59");
  });

  test("两种参数顺序都计入 P59（它们类型上不可分辨）", ({ repo }) => {
    /* `clamp(x, min, max)` 与 `clamp(min, max, x)` 都是
     * `(number, number, number) => number` —— 传反了不会报错。
     * 手写版的两种顺序同样都该被数到。 */
    repo.write(
      "src/lib/a.ts",
      "export const a = (z: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, z));\n",
    );
    repo.write(
      "src/lib/b.ts",
      "export const b = (z: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, z));\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("src/lib/a.ts");
    expect(output).toContain("src/lib/b.ts");
  });

  test("多行写法与取整混入都计入 P59", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export const snap = (v: number, m: number) =>",
        "  Math.max(",
        "    MIN,",
        "    Math.min(MAX, Math.round(v / m) * m),",
        "  );",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P59");
  });

  test("走 clamp 出口的落点不再被 P59 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { clamp } from "~/lib/clamp";',
        "export const pick = (page: number, total: number) =>",
        "  clamp(page, 1, total);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("同一种 Math 的嵌套（max 里包 max）不算 P59（那是取值不是夹取）", ({ repo }) => {
    /* `Math.max(1, 1 / Math.max(zoom, 0.01))` 是取值 —— 只数
     * 「两种不同」的 Math 函数嵌套。 */
    repo.write(
      "src/lib/thing.ts",
      "export const s = (zoom: number) => Math.max(1, 1 / Math.max(zoom, 0.01));\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("半个夹取（Math.max(0, x) 只有一个边界）不算 P59", ({ repo }) => {
    /* 那表达的是「不许为负」，不是「放进区间」—— 换成
     * `clamp(x, 0, Infinity)` 只会更绕。 */
    repo.write(
      "src/lib/thing.ts",
      "export const i = (n: number, len: number) => Math.max(0, len - n);\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/clamp.ts）不被 P59 计", ({ repo }) => {
    repo.write(
      "src/lib/clamp.ts",
      [
        "export function clamp(v: number, min: number, max: number) {",
        "  if (Number.isNaN(v)) return min;",
        "  if (v < min) return min;",
        "  return Math.min(max, Math.max(min, v));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P60：大写归一（规范 §16.2.4.64）─────────────────────────────── */

  test('`(x ?? "").toUpperCase()` 形态直接阻断（规范 P60）', ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode?: string) => (mode ?? '').toUpperCase();\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P60");
  });

  test("`.trim().toUpperCase()` 形态也计入 P60（同一条账的另一种写法）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode: string) => mode.trim().toUpperCase();\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P60");
  });

  test("两面都写的形态只计一次（不重复计）", ({ repo }) => {
    /* `(x ?? "").trim().toUpperCase()` 同时命中两个子形态，
     * 去重后应按 1 处记 —— 否则「收紧基线」会把同一行数两遍。 */
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode?: string) => (mode ?? '').trim().toUpperCase();\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toMatch(/thing\.ts（1 处）/);
  });

  test("走 upper-token 出口的落点不再被 P60 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { upperToken } from "~/lib/upper-token";',
        "export const t = (mode?: string) => upperToken(mode);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("裸 `x.toUpperCase()`（x 是已知值、只作大写展示）不算 P60", ({ repo }) => {
    /* 那不是「归一外来串」而是「把已知值画成大写」。数进来会逼人改坏代码
     *（`log-store` 的行内级别、`StyleSwitcher` 的档名展示都是这一档）。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export const chip = (type: string) => {",
        "  const t = type.toUpperCase();",
        "  return t;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/upper-token.ts）不被 P60 计", ({ repo }) => {
    repo.write(
      "src/lib/upper-token.ts",
      "export const upperToken = (v: unknown) => typeof v === 'string' ? v.trim().toUpperCase() : '';\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P61：应用事件（规范 §16.2.4.65）─────────────────────────────── */

  test("自建 CustomEvent 直接阻断（规范 P61）", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const fire = () => {",
        "  window.dispatchEvent(",
        "    new CustomEvent('canvas:produce', { detail: { id: 'n1' } }),",
        "  );",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  test("订阅带命名空间冒号的事件名也计入 P61", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const useIt = () => {",
        "  useEffect(() => {",
        "    window.addEventListener('comfyapp:canvas-store-changed', () => {});",
        "  }, []);",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  test("走 app-events 出口的落点不再被 P61 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        'import { emitAppEvent } from "~/lib/app-events";',
        "export const fire = () => emitAppEvent('canvas:produce', { id: 'n1', resultPath: '/a' });",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("DOM 原生事件（click / resize）不算 P61（没有命名空间冒号）", ({ repo }) => {
    /* 本条账只认「应用事件」—— `addEventListener('click')` 是 DOM 事件，
     * 换了出口也没地方换。 */
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const useIt = () => {",
        "  useEffect(() => {",
        "    window.addEventListener('click', () => {});",
        "  }, []);",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/app-events.ts）不被 P61 计", ({ repo }) => {
    repo.write(
      "src/lib/app-events.ts",
      [
        "export const emitAppEvent = (name: string, detail?: unknown) => {",
        "  window.dispatchEvent(detail === undefined ? new Event(name) : new CustomEvent(name, { detail }));",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("src/config 也在扫描范围内（应用事件的派发侧在那里）", ({ repo }) => {
    /* `custom-nodes:updated` 的派发侧住在 `src/config/custom-nodes.ts` ——
     * 只扫前四条根会让这条事件的一半落在扫描面之外。 */
    repo.write(
      "src/config/thing.ts",
      "export const fire = (count: number) => window.dispatchEvent(new CustomEvent('custom-nodes:updated', { detail: { count } }));\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  /* ── P62：事件值 → 值回调的改写样板（规范 §16.2.4.66）───────────── */

  test("自写 `e => setX(e.target.value)` 阻断（规范 P62）", ({ repo }) => {
    repo.write(
      "src/components/studio/P62Value.tsx",
      [
        "export const Thing = ({ q, setQ }: { q: string; setQ: (v: string) => void }) => (",
        "  <input value={q} onChange={(event) => setQ(event.target.value)} />",
        ");",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P62");
  });

  test("自写 `e => setX(e.target.checked)` 同样阻断（同一条账的另一半）", ({ repo }) => {
    repo.write(
      "src/components/studio/P62Checked.tsx",
      'export const Thing = ({ on }: { on: (v: boolean) => void }) => (\n  <input type="checkbox" onChange={(e) => on(e.target.checked)} />\n);\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P62");
  });
});
