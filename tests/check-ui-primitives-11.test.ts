import {
  BUTTON_VIEW,
  PORTAL_VIEW,
  SPIN_VIEW,
  demoteToRatchet,
  describe,
  expect,
  readBaseline,
  seedBaseline,
  test,
} from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 11 部分", () => {
  test("出口自身的实现（components/ui/use-reentrancy-lock.ts）不被 P66 计", ({ repo }) => {
    repo.write(
      "src/components/ui/use-reentrancy-lock.ts",
      [
        "export function useReentrancyLock() {",
        "  const lockedRef = useRef(false);",
        "  const tryEnter = () => {",
        "    if (lockedRef.current) return false;",
        "    lockedRef.current = true;",
        "    return true;",
        "  };",
        "  return { tryEnter };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("components/ui/use-reentrancy-lock.ts");
  });

  test("`onProgress` 写在别处的普通 setter 不算 P64（判据认的是订阅回调）", ({ repo }) => {
    repo.write(
      "src/components/studio/P64Plain.tsx",
      [
        "export const useUpload = () => {",
        "  const [pct, setPct] = useState(0);",
        "  const start = async () => {",
        "    setPct(0);",
        "    await upload({ onUploaded: () => setPct(100) });",
        "  };",
        "  return { pct, start };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P64 ");
    expect(output).not.toContain("studio/P64Plain.tsx");
  });

  test("lib 层的既有出口实现不被 P1~P38 误伤（只有逐条登记的判据扫 lib）", ({ repo }) => {
    /* 这是本批最容易踩的一脚：把 `src/lib` 直接加进扫描根，会让
     * `browser-io` / `dom-rect` / `file-io` 这些**出口自身的实现**被判违规
     *（它们本来就该做那件事）。试写一份「出口实现」的形态验一遍。 */
    repo.write(
      "src/lib/browser-io.ts",
      [
        "export async function copyText(text: string): Promise<boolean> {",
        "  await navigator.clipboard.writeText(text);",
        "  return true;",
        "}",
      ].join("\n"),
    );
    repo.write(
      "src/lib/file-io.ts",
      [
        "export async function readFileAsText(file: File): Promise<string> {",
        "  return await file.text();",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("ui/ 基元自身实现放行（Button 里本来就是 <button>）", ({ repo }) => {
    repo.write("src/components/ui/fixture-button.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("0 处");
  });

  test("studio/** 的业务目录不放行（豁免目录已按 §16.2.4 归还）", ({ repo }) => {
    /* `studio/ui/**` 与 `studio/shared/**` 曾整体豁免（它们是「待合并的
       第二套 UI kit」）。归并完成后豁免必须撤掉 —— 再留一条按目录的模糊
       放行，等于让那两处的新增自实现在这里悄悄溜过。 */
    repo.write("src/components/studio/workflow-form/D.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/workflow-form/E.tsx", PORTAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("workflow-form/D.tsx");
    expect(output).toContain("workflow-form/E.tsx");
  });

  test("<feature>/hooks/ 放行（§16.2.1 第②层是逻辑层，不是视图）", ({ repo }) => {
    repo.write("src/components/workshop/hooks/use-x.ts", SPIN_VIEW);
    const { code } = repo.run();
    expect(code).toBe(0);
  });

  test("测试文件放行（测试里的 DOM 与 mock 不算视图实现）", ({ repo }) => {
    repo.write("src/components/workshop/A.test.tsx", BUTTON_VIEW);
    repo.write("src/components/workshop/__tests__/B.tsx", PORTAL_VIEW);
    const { code } = repo.run();
    expect(code).toBe(0);
  });

  test("棘轮：已登记的存量放行，新增的仍阻断", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/workshop/Known.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    expect(repo.run().code).toBe(0);
    repo.write("src/components/workshop/Fresh.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("src/components/workshop/Fresh.tsx");
    expect(output).not.toContain("Known");
  });

  test("棘轮：同一文件处数上升也阻断（只许降不许升）", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/G.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/G.tsx", BUTTON_VIEW + BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("上升");
  });

  test("--update 拒绝放宽基线（不得用 --update 掩盖新增）", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/H.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/I.tsx", BUTTON_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("拒绝放宽基线");
  });

  test("治理后收紧：--strict 要求执行 --update，收紧后转绿", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/J.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/J.tsx", "export const J = 1;\n");
    const strict = repo.run(["--strict"]);
    expect(strict.code).toBe(1);
    expect(strict.output).toContain("--update");
    expect(repo.run(["--update"]).code).toBe(0);
    expect(repo.run(["--strict"]).code).toBe(0);
  });

  test("--report 只盘点不判失败", ({ repo }) => {
    repo.write("src/components/studio/K.tsx", BUTTON_VIEW + SPIN_VIEW);
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P1");
    expect(output).toContain("P3");
  });

  test("基线文件缺失时给可行动提示而不是静默通过", ({ repo }) => {
    // 「先有基线」只对棘轮成立：登记着存量才有可比的东西。
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/L.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("--update");
  });

  test("全是硬闸时，缺基线不再成为假前置（照样数得出命中）", ({ repo }) => {
    /* 反例形态：全部判据升硬闸之后，「基线缺失」如果仍然先决退出，那么删掉基线
     * 文件就能让门禁只报「先跑 --update」而不去数硬闸 —— 而 `--update` 此时又被
     * 硬闸拒收，门禁自己把自己锁死。硬闸的判据是「恒为 0」，与基线在不在无关。 */
    repo.write("src/components/studio/L2.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P1");
    expect(output).toContain("src/components/studio/L2.tsx");
    expect(output).not.toContain("基线文件缺失");
  });

  /* ── 注释里的 `<button>` 是说明，不是实现 ────────────────────────────────
   * 判据先剥注释：把一处手写按钮改成 `<Button>` 并顺手把理由（「原来是
   * `<button>` 手搓」）写进注释，是最自然不过的写法 —— 若不剥注释，该文件
   * 的计数会停在原地，棘轮永远降不下去，而代码其实已经合规。
   * 同款教训见 `check-theme-colors.cjs`（注释里的 `＃346` 被误判成色值）。 */
  test("注释里提到 <button> 不计入 P1", ({ repo }) => {
    repo.write(
      "src/components/studio/N.tsx",
      "/* 原来是 <button> 手搓，现改走 <Button>（ISSUE \u0023672） */\n" +
        "// 也见 <button> 的默认 type\n" +
        "export const N = () => <Button>ok</Button>;\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/N.tsx");
  });

  test("代码里（含字符串字面量）的 <button> 仍然计入 P1", ({ repo }) => {
    repo.write(
      "src/components/studio/O.tsx",
      'export const O = () => <button type="button">ok</button>;\n',
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("studio/O.tsx");
  });

  test("块注释跨多行时不会漏剥（<button> 落在中间那行）", ({ repo }) => {
    repo.write(
      "src/components/studio/P.tsx",
      "/*\n * 说明：\n * 这里渲染一个 <button\n * 但现在走基元\n */\nexport const P = 1;\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P.tsx");
  });

  test("写入的基线带 rules 说明与 total（清单不自证失效）", ({ repo }) => {
    demoteToRatchet(repo, "P1", "P2", "P3");
    repo.write("src/components/studio/M.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.total).toBe(1);
    expect(baseline.rules["P1"]).toBeTruthy();
    expect(baseline.rules["P2"]).toBeTruthy();
    expect(baseline.rules["P3"]).toBeTruthy();
  });

  /* ── P67：ui/ 层自造组件绕开 shadcn 基元（§16.2.3 / §12.18）────────
   * 与 P1~P66 的「视图层不自造原语」对偶：守的是 ui/ 层自己有没有基于已装基元二次封装。范围收窄到 ui/ 是因为
   * 视图层的 `WorkflowPickChip` / `ShotStatusBadge` 等业务包装消费 ui/ 基元后用同样命名不算轮子。Empty / Field
   * 两条子判据的前置「基元未装、先冻结起点」已不成立（都已装且被业务多处消费），本条现在是硬闸、须为 0。
   * （当年那句判断据是「`components.json` 里没有 empty」—— 而那个文件只记 aliases / registries。） */

  test("P67 a. Badge 绕开：ui/ 里 `export function X(Badge|Chip|Tag)` 未 import Badge → 阻断", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Badge.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyFancyBadge({ children }: { children: React.ReactNode }) {",
        "  return <span className={cn('inline-flex items-center rounded-full text-xs', className)}>{children}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Badge.tsx");
  });

  test("P67 a. 已 import Badge 的二次封装 → 合规者不误伤", ({ repo }) => {
    repo.write(
      "src/components/ui/P67BadgeOk.tsx",
      [
        'import { Badge } from "~/components/ui/badge";',
        "export function MyFancyBadge({ children }: { children: React.ReactNode }) {",
        '  return <Badge variant="secondary">{children}</Badge>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67BadgeOk.tsx");
  });

  test("P67 a. shadcn 基元内部的 `function XBadge`（非 export）不算轮子", ({ repo }) => {
    /* 复刻 shadcn avatar.tsx / combobox.tsx 内部 `function AvatarBadge` /
     * `function ComboboxChip` 的形态：不写 `export function`，而是内部
     * `function Foo` + 文件末尾 `export { ..., Foo }` 聚合导出。
     * 判据以 `export function` 为锚点即可精准避开——不用逐个基元走
     * EXEMPT_FILES。 */
    repo.write(
      "src/components/ui/P67ShadcnInner.tsx",
      [
        "function InternalBadge({ children }: { children: React.ReactNode }) {",
        "  return <span>{children}</span>;",
        "}",
        "export function Root() {",
        "  return <span>root</span>;",
        "}",
        "export { InternalBadge };",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67ShadcnInner.tsx");
  });

  test('P67 b. Progress 绕开：ui/ 里手写 `role="progressbar"` 未 import Progress → 阻断', ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Progress.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyProgress({ value }: { value: number }) {",
        "  return (",
        '    <div role="progressbar" aria-valuenow={value} className={cn("h-1 w-full")}>',
        "      <div style={{ width: `${value}%` }} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Progress.tsx");
  });

  test("P67 b. 已 import Progress 的二次封装 → 合规者不误伤", ({ repo }) => {
    repo.write(
      "src/components/ui/P67ProgressOk.tsx",
      [
        'import { Progress } from "~/components/ui/progress";',
        "export function MyProgress({ value }: { value: number }) {",
        "  return <Progress value={value} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67ProgressOk.tsx");
  });

  test('P67 c. Slider 绕开：ui/ 里原生 `<input type="range">` 未 import Slider → 阻断', ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Slider.tsx",
      [
        "export function MySlider({ v, on }: { v: number; on: (n: number) => void }) {",
        "  return (",
        '    <input type="range" min={0} max={100} value={v} onChange={(e) => on(+e.target.value)} />',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Slider.tsx");
  });

  test("P67 d. Empty 绕开：ui/ 里 `export function EmptyState` 未 import Empty → 阻断", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Empty.tsx",
      [
        "export function EmptyCustom() {",
        '  return <div className="border-dashed">空</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Empty.tsx");
  });
});
