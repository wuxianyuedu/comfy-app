import {
  demoteToRatchet,
  describe,
  expect,
  seedBaseline,
  test,
} from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 13 部分", () => {
  /* ── P73「视图层自闭合 <div> + border-X 是手搓分隔线」（硬闸）差分回归 ──
   * 见 scripts/gates/check-ui-primitives.cjs 里 P73 注释：合规出口
   * `~/components/ui/separator` 的 `<Separator>`；含子内容的卡片结构边框
   * 不算（那是容器的一部分）。 */
  test('P73 视图层自闭合 <div className="border-t"> → 阻断', ({ repo }) => {
    repo.write(
      "src/components/studio/P73Hr.tsx",
      [
        "export function V() {",
        '  return <div className="border-border h-px w-full border-t" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
    expect(output).toContain("studio/P73Hr.tsx");
  });

  test("P73 含子内容的卡片结构边框不误伤（那不是分隔线）", ({ repo }) => {
    repo.write(
      "src/components/studio/P73Footer.tsx",
      [
        "export function V() {",
        '  return <div className="border-border border-t px-4 py-3">footer 内容</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P73 自闭合 div + border-l 也拦（覆盖 {t|b|l|r} 四变体）", ({ repo }) => {
    repo.write(
      "src/components/studio/P73Vertical.tsx",
      [
        "export function V() {",
        '  return <div className="border-border self-stretch border-l" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
  });

  /* ── P75「视图层手搓空态卡」（棘轮）差分回归 ─────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P75 注释：三重条件（非自闭合 +
   * border-dashed + rounded-xl/2xl/3xl + 无 cursor-pointer + 无内部
   * onClick + 有子文本）· 合规出口 `<EmptyState>` / `<Empty>`。 */
  test("P75 手搓空态卡（border-dashed + rounded-xl + 内含文本）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Empty.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-border text-muted-foreground rounded-xl border border-dashed p-12 text-center">',
        "      还没有内容",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P75");
    expect(output).toContain("studio/P75Empty.tsx");
  });

  test("P75 有 cursor-pointer 的 dashed「添加占位」不误伤（是交互按钮、不是空态卡）", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P75AddTile.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-dashed rounded-xl cursor-pointer flex flex-col items-center justify-center gap-2.5 py-7">',
        "      <span>新建项目</span>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P75 内含 onClick 的 dashed 卡不误伤（同上是交互卡）", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Clickable.tsx",
      [
        "export function V({ onClick }) {",
        "  return (",
        '    <div className="border-dashed rounded-xl p-8" onClick={onClick}>',
        "      点我新建",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P75 自闭合虚线分隔线不误伤（那是 P73 的账 · 双判据互斥）", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Divider.tsx",
      [
        "export function V() {",
        '  return <div className="border-border flex-1 border-t border-dashed rounded-xl" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    /* 自闭合被 P73 拦、P75 不该同时报。 */
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
    expect(output).not.toMatch(/新增\s+P75/);
  });

  /* ── P76「视图层裸写 <select>」（棘轮）差分回归 ────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P76 注释：P68 拦住了裸
   * `<input>` / `<textarea>`、P69 拦住了裸 checkbox/radio；`<select>` 是同族
   * 漏项。合规出口有两个（`ui/native-select` 的 `<NativeSelect>` 或
   * `ui/select-menu` 的 `<SelectMenu>`），本判据只按形态数、不管选哪个。 */
  test("P76 视图层裸 <select> 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P76RawSelect.tsx",
      [
        "export function V() {",
        "  return (",
        "    <select defaultValue='a'>",
        "      <option value='a'>A</option>",
        "    </select>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P76");
    expect(output).toContain("studio/P76RawSelect.tsx");
  });

  test("P76 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（native-select 那条账的出口）", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/fixture-native-select.tsx",
      [
        "export function NativeSelect() {",
        "  return <select data-slot='native-select' />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P76 不误伤同前缀标识符与类名（selectedValue / select-none / onSelect 等）", ({ repo }) => {
    repo.write(
      "src/components/studio/P76FalsePositive.tsx",
      [
        "export function V({ selectedValue, onSelect }: { selectedValue: string; onSelect: (s: string) => void }) {",
        "  return <div className='select-none' data-value={selectedValue} onClick={() => onSelect('x')}>x</div>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P78「视图层裸写 <label>」（棘轮）差分回归 ────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P78 注释：与 P23 是同一族账的两层
   * （P23 数表单行组合形态、已清零；P78 数任意 <label 起始标签、含无控件的
   * 孤立 label）。合规出口：FormField / FieldLabel / Base UI Checkbox 的
   * children。锚点 `<label[\s/>]`，不误伤 labelClassName / label= 同前缀。 */
  test("P78 视图层裸 <label> 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P78RawLabel.tsx",
      ["export function V() {", "  return <label className='text-xs'>名称</label>;", "}"].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P78");
    expect(output).toContain("studio/P78RawLabel.tsx");
  });

  test("P78 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（label / field 两条出口）", ({ repo }) => {
    repo.write(
      "src/components/ui/fixture-label.tsx",
      ["export function Label() {", "  return <label htmlFor='x'>ok</label>;", "}"].join("\n"),
    );
    repo.write(
      "src/components/ui/fixture-field.tsx",
      ["export function FieldLabel() {", "  return <label htmlFor='y'>ok</label>;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P78 不误伤同前缀属性名（labelClassName / label='x' / <labeling），只数 <label 起始标签", ({
    repo,
  }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P78FalsePositive.tsx",
      [
        "export function V({ labelClassName }: { labelClassName: string }) {",
        "  return (",
        "    <div",
        "      label='text'",
        "      data-hint='<labeling not real tag'",
        "    >",
        "      <span className={labelClassName}>ok</span>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── 判据引入顺带解锁的 --update 逻辑：判据引入 vs 已有规则上升 ─────
   * 见 scripts/gates/check-ui-primitives.cjs 里 `before && after > before` 的分支重构。测试锁：旧基线里从没出现过的
   * rule id（新判据起点登记）→ `--update` 允许；旧基线里已有 rule id 上升 → 必须拒绝。步骤：造 P1 现场 →
   * `--update` 登记起点 → 再写第二个 P1 → 第二次必须拦下（从 1 涨到 2 是「已有 rule 上升」）。载体挑最朴素的
   * P1：P71/P78~P81 都在其他 PR 升硬闸、走不到「新判据起点登记」这条分支。 */
  test("--update 允许登记新判据起点、但拦下已有 rule id 的上升", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write(
      "src/components/studio/P1Seed.tsx",
      ["export function V() {", '  return <button type="button">seed</button>;', "}"].join("\n"),
    );
    /* 第一次 --update：P1 从未在旧基线出现过、这是判据引入的起点登记，
     * 允许通过。 */
    const { code: firstCode, output: firstOut } = repo.run(["--update"]);
    expect(firstCode, firstOut).toBe(0);
    /* 再写一个 P1 文件：after=2，基线里的 P1=1 已存在，此时上升就是"已有
     * rule 上升"、必须拒绝。 */
    repo.write(
      "src/components/studio/P1Regress.tsx",
      ["export function V() {", '  return <button type="button">regress</button>;', "}"].join("\n"),
    );
    const { code: secondCode, output: secondOut } = repo.run(["--update"]);
    expect(secondCode, secondOut).not.toBe(0);
    expect(secondOut).toContain("拒绝放宽基线");
    expect(secondOut).toMatch(/P1[^\n]*1 → 2/);
  });

  /* ── P77「视图层手写 aria-pressed」（棘轮）差分回归 ────────────
   * 见脚本 P77 注释：合规出口是 `~/components/ui/toggle-group` 的 `<ToggleGroup>` + `<ToggleGroupItem>`（Base UI 自动
   * 打 `aria-pressed` 与 `data-state`、给键盘导航与组内互斥带 `role="group"`）。视图里出现 `aria-pressed=` 字面量 =
   * 该文件在**手写一份「哪一个是选中」的状态契约**。 */
  test("P77 视图层手写 aria-pressed 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P77ManualToggle.tsx",
      [
        "import { Button } from '~/components/ui/button';",
        "export function V({ active, onClick }: { active: boolean; onClick: () => void }) {",
        "  return (",
        "    <Button aria-pressed={active} onClick={onClick}>",
        "      选项",
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P77");
    expect(output).toContain("studio/P77ManualToggle.tsx");
  });

  test("P77 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（toggle-group 那条账的出口）", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/fixture-toggle-group.tsx",
      [
        "export function ToggleGroupItem() {",
        "  return <button aria-pressed={true}>x</button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P77 无 aria-pressed 的普通 <Button> 不误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/P77NoToggle.tsx",
      [
        "import { Button } from '~/components/ui/button';",
        "export function V() {",
        "  return <Button onClick={() => {}}>纯动作按钮</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P79「视图层无 dark: 前缀的浅色原色板」（棘轮）差分回归 ──────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P79 注释：与 P71 是同一族账的两
   * 半（P71 数带 `dark:` 的、P79 数不带前缀的浅色版），例外块共用一份
   * `p71-allow`。锚点用 `(?!dark:)` 前瞻避免与 P71 双计。 */
  test("P79 视图层 bg-violet-500 无 dark: 前缀 → 计入棘轮", ({ repo }) => {
    repo.write(
      "src/components/studio/P79RawPalette.tsx",
      [
        "export function V() {",
        "  return <span className='bg-violet-500 text-fuchsia-700'>x</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P79");
    expect(output).toContain("studio/P79RawPalette.tsx");
  });

  test("P79 与 P71 分工：带 dark: 前缀的归 P71 管、不误伤 P79", ({ repo }) => {
    repo.write(
      "src/components/studio/P79OnlyDark.tsx",
      [
        "export function V() {",
        "  return <span className='dark:bg-violet-400 dark:text-fuchsia-300'>x</span>;",
        "}",
      ].join("\n"),
    );
    /* P71 / P79 都是硬闸（P71 本 PR 升 · P79 ＃1088 升）：strict run 会拦、
     * 但**只该**是 P71 报的（`dark:` 前缀归 P71 管、P79 的 `(?!dark:)`
     * 前瞻把它排掉了）。硬闸的命中行形态是 `P71 → path（N 处）`、不是
     * 棘轮的「新增 P71」。 */
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P71\s*→/);
    expect(output).not.toMatch(/P79\s*→/);
  });

  test("P79 不误伤语义 token（bg-primary / text-ink-muted / border-border-strong）", ({ repo }) => {
    repo.write(
      "src/components/studio/P79Semantic.tsx",
      [
        "export function V() {",
        "  return <span className='bg-primary text-ink-muted border-border-strong ring-primary/30'>x</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});
