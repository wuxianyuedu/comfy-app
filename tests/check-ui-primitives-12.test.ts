import { describe, expect, seedBaseline, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 12 部分", () => {
  test("P67 e. Field 绕开：ui/ 里手拼 `<label htmlFor>` + JS 对象键 `aria-describedby` → 阻断", ({
    repo,
  }) => {
    /* 与 form-field.tsx 的实际写法对齐：a11y 通过 `{ "aria-describedby": id }`
     * 对象透传，不是 JSX 属性 aria-describedby="…"。判据必须吃这一形态，
     * 否则真轮子会漏检。 */
    repo.write(
      "src/components/ui/P67Field.tsx",
      [
        "export function MyFormField({ id, err }: { id: string; err?: string }) {",
        "  const a11y = {",
        "    id,",
        '    ...(err ? { "aria-describedby": `${id}-err` } : {}),',
        "  };",
        "  return (",
        "    <div>",
        "      <label htmlFor={id}>标签</label>",
        "      <input {...a11y} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Field.tsx");
  });

  test("P67 e. shadcn form.tsx 用 `<Label htmlFor>` 大写组件（非 `<label>`）→ 不误伤", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67FormOk.tsx",
      [
        'import { Label } from "~/components/ui/label";',
        "export function FormLabelShadcn({ id }: { id: string }) {",
        '  const a11y = { "aria-describedby": `${id}-desc` };',
        "  return (",
        "    <div>",
        "      <Label htmlFor={id}>标签</Label>",
        "      <input {...a11y} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67FormOk.tsx");
  });

  test("P67 范围收窄：视图层里同样命名的业务包装不算轮子（UI_ONLY 短路生效）", ({ repo }) => {
    /* UI_ONLY_RULES 的意义：P67 只在 ui/ 层跑，视图层同样的命名形态
     * 是消费基元的业务包装、不该被算进本条账。少了这层收窄，
     * WorkflowPickChip / ShotStatusBadge 等一片会被误伤。
     * **刻意不 import Badge**——否则 sub-signal 内部的 import 短路自己
     * 就命中合规分支，测不到范围收窄本身。 */
    repo.write(
      "src/components/studio/P67ViewChip.tsx",
      [
        "export function FeatureStatusChip({ tone }: { tone: string }) {",
        "  return <span className={`chip-${tone}`}>feature</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P67ViewChip.tsx");
  });

  test("P67 基线冻结 8 处，再新增一处 ui/ 轮子 → 阻断（棘轮只许降）", ({ repo }) => {
    /* 直接跑（不带 --report / --update），main 会把新命中当"新增 P67"
     * 报出来并阻断——这是治理前 P67 起点已经在真仓库锁死的直接体现。 */
    seedBaseline(repo);
    repo.write(
      "src/components/ui/P67Sneak.tsx",
      "export function SneakyBadge() { return <span>b</span>; }\n",
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Sneak.tsx");
  });

  /* ── P68/P69：视图层 raw <input> / <textarea> / <input type=checkbox|radio>
   * 判据（§16.2.3 / §12.18 · settings/ 目录 9 处治理之后加，冻结剩余视图层
   * 落点为棘轮起点）。P67 是 ui/ 层判据（UI_ONLY_RULES），P68/P69 是视图层
   * 判据（默认作用域：view + app + server；ui/、hooks/、lib/ 走原有 EXEMPT_DIRS
   * 短路）。 */

  test("P68 视图层手写 <input type=text> 阻断（规范 P68）", ({ repo }) => {
    repo.write(
      "src/components/studio/P68RawInput.tsx",
      [
        "export function SearchBox() {",
        '  return <input type="text" placeholder="搜" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P68");
    expect(output).toContain("studio/P68RawInput.tsx");
  });

  test("P68 视图层手写 <textarea> 同样阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P68RawTextarea.tsx",
      ["export function NotesBox() {", "  return <textarea rows={4} />;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P68");
    expect(output).toContain("studio/P68RawTextarea.tsx");
  });

  test("P68 已 import ui/input 的落点不再被计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P68OkInput.tsx",
      [
        'import { Input } from "~/components/ui/input";',
        "export function SearchBox() {",
        '  return <Input type="text" placeholder="搜" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P68OkInput.tsx");
  });

  test("P68 ui/ 基元自身实现放行（`ui/file-picker.tsx` 里的 <input type=file> 不算视图轮子）", ({
    repo,
  }) => {
    /* ui/ 层默认被 EXEMPT_DIRS 豁免（P68 不在 UI_ALSO_SCANNED 也不在
     * UI_ONLY_RULES），基元自身的 raw input 不该被算进视图层账。 */
    repo.write(
      "src/components/ui/P68PrimitiveFilePicker.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyFilePicker() {",
        '  return <input type="file" className={cn("hidden")} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P68PrimitiveFilePicker.tsx");
  });

  test("P69 视图层手写 <input type=checkbox> 阻断（规范 P69）", ({ repo }) => {
    repo.write(
      "src/components/studio/P69RawCheckbox.tsx",
      ["export function Toggle() {", '  return <input id="x" type="checkbox" />;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P69");
    expect(output).toContain("studio/P69RawCheckbox.tsx");
  });

  test("P71 视图层手写 dark:palette 色计入棘轮（规范 §4.11.1 / P71）", ({ repo }) => {
    repo.write(
      "src/components/studio/P71DarkPalette.tsx",
      [
        "export function V() {",
        '  return <span className="text-red-700 dark:text-red-400">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P71");
    expect(output).toContain("studio/P71DarkPalette.tsx");
  });

  test("P71 语义 token（含 dark: 但不带 palette 色名）不误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/P71Semantic.tsx",
      [
        "export function V() {",
        '  return <span className="text-ink-muted dark:text-ink-bright">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P71 只计 p71-allow 块外的 dark:palette（§3.6.1 ANSI 例外靠标记生效）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P71Allow.tsx",
      [
        "const ANSI = {",
        "  // p71-allow:start ANSI SGR 终端色是 §3.6.1 例外",
        '  inside: "dark:text-red-400",',
        "  // p71-allow:end",
        '  outside: "dark:text-rose-400",',
        "};",
        "export function V() {",
        "  return <span>{ANSI.inside}{ANSI.outside}</span>;",
        "}",
      ].join("\n"),
    );
    /* P71 已升硬闸（本 PR · 与 P79 同批清零）· `--update` 会被「未清零」
     * 直接拒绝；改用 `--report` 只出清单不判失败。allow 块内那一处被剥、
     * 块外那一处计入 → 总数恰好 1、文件数 1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P71 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
  });

  /* ── P72「模态无可访问名」（硬闸）差分回归 ─────────────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P72 注释与规范 §16.2.3 /
   * shadcn composition.md「Dialog/Sheet always need a Title」。
   * 判据按标签块扫 `<DialogContent>` / `<SheetContent>`，块内既无
   * 对应 Title 组件又无 aria-label/aria-labelledby 即计 1。 */
  test("P72 DialogContent 无 Title/aria-label → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P72BareDialog.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent>",
        "        <h2>模型适配器</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72BareDialog.tsx");
  });

  test("P72 SheetContent 无 SheetTitle/aria-label → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P72BareSheet.tsx",
      [
        "import { Sheet, SheetContent } from '~/components/ui/sheet';",
        "export function V() {",
        "  return (",
        "    <Sheet open>",
        "      <SheetContent side='right'>",
        "        <div>面板</div>",
        "      </SheetContent>",
        "    </Sheet>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72BareSheet.tsx");
  });

  test("P72 有 DialogTitle 放行（可以是 sr-only）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithDialogTitle.tsx",
      [
        "import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent>",
        "        <DialogTitle className='sr-only'>模型适配器</DialogTitle>",
        "        <h2 aria-hidden>模型适配器</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 有 aria-label 放行（本仓库自绘 header 的主用写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithAriaLabel.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent aria-label='模型选择'>",
        "        <h3 className='u-title'>模型选择</h3>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 有 aria-labelledby 放行（confirm-dialog 类内联 titleId 的写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithLabelledBy.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V({ titleId }: { titleId: string }) {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent aria-labelledby={titleId}>",
        "        <h2 id={titleId}>确认</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 一个文件里多个 DialogContent 各计一次（多模态叠加要逐个补 aria）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P72Multi.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <>",
        "      <Dialog open><DialogContent><div>a</div></DialogContent></Dialog>",
        "      <Dialog open><DialogContent aria-label='ok'><div>b</div></DialogContent></Dialog>",
        "      <Dialog open><DialogContent><div>c</div></DialogContent></Dialog>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P72 是硬闸：`--update` 会被「未清零」直接拒绝（这是判据应有的表现，
     * 别拿它当"冻结现状"的通道）。这里只用严格 repo.run() 断言：
     * ① 阻断；② 输出里点名这一文件；③ 计到 2 处（同文件两段各计一次）。 */
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72Multi.tsx");
    expect(output).toMatch(/P72[^\n]*2\s*处|P72Multi\.tsx（2\s*处）/);
  });
});
