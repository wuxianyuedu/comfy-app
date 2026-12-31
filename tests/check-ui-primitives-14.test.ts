import { describe, expect, seedBaseline, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 14 部分", () => {
  test("P79 与 P71 共享 p71-allow 例外块（§3.6.1 ANSI/装饰色一份标记管两条判据）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P79Allow.tsx",
      [
        "const PALETTE =",
        "  // p71-allow:start ANSI SGR 8 色是 §3.6.1 例外",
        "  { inside: 'bg-red-500 text-emerald-700' },",
        "  // p71-allow:end",
        ";",
        "export const outside = 'bg-amber-500';",
        "export function V() {",
        "  return <span className={PALETTE.inside}>{outside}</span>;",
        "}",
      ].join("\n"),
    );
    /* P79 是硬闸（＃1088 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败、再解析 P79 那一行：allow 块内的两处
     * `bg-red-500` / `text-emerald-700` 被剥、只有 outside 的 `bg-amber-500`
     * 计入 → 总数恰好 1、文件数 1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P79 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
  });

  /* p71-allow 支持 JSX 注释形态（`//` 前缀只能落 JS 表达式位；JSX 顶层兄弟
   * 节点位需要 `{/* p71-allow:start *\/}` 形式）。同一段里两形态混合声明，
   * 两处 allow 之外的 raw palette 才被计入。 */
  test("p71-allow 同时认 `//` 与 JSX 注释两形态（JSX 顶层位不再无处声明）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P79JsxAllow.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      {/* p71-allow:start brand gradient · 项目品牌色 */}",
        "      <div className='from-violet-500 to-fuchsia-500' />",
        "      {/* p71-allow:end */}",
        "      <div className='bg-amber-500'>外</div>",
        "      {true && (",
        "        // p71-allow:start ANSI SGR 终端色",
        "        <div className='bg-red-500 text-emerald-700' />",
        "        // p71-allow:end",
        "      )}",
        "      <div className='bg-sky-500'>外二</div>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P79 是硬闸（＃1088 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败。两处 allow 都生效：JSX 注释形态包住
     * from-violet/to-fuchsia（计 2 处 palette 但被剥）、`//` 形态包住
     * bg-red-500 与 text-emerald-700（计 2 处、被剥）；allow 之外两处
     * bg-amber-500 与 bg-sky-500 各计一次 → 总数 2。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P79 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 2 处 \/ 1 文件/);
  });

  /* ── P80「视图层 w-N 与 h-N 同值应换 size-N」（棘轮）差分回归 ────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P80 注释。合规出口是 tailwind 内建
   * 的 `size-N`（同一份 `w-N h-N` 的简写）。判据按 className 字符串解析、
   * 交集非空即计一处。 */
  test("P80 视图层同 className 里 w-8 + h-8 → 计入棘轮（阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P80EqualWH.tsx",
      ["export function V() {", "  return <div className='w-8 rounded-lg h-8' />;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P80");
    expect(output).toContain("studio/P80EqualWH.tsx");
  });

  test("P80 只有一侧（w-8 或 h-8）不误伤；不等值（w-8 h-9）也不算这条账", ({ repo }) => {
    repo.write(
      "src/components/studio/P80Asymmetric.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <div className='w-8' />",
        "      <div className='h-8' />",
        "      <div className='w-8 h-9' />",
        "      <div className='w-full h-14' />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P80 两个独立 className 各有一对 w-N h-N → 计 2 处（一处一处治理）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P80TwoSites.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <div className='w-8 h-8 rounded-full' />",
        "      <div className='h-3 w-3 bg-primary' />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P80 是硬闸（＃1022 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败，P80 那一行总数=2、文件数=1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P80 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 2 处 \/ 1 文件/);
  });

  /* ── P81「视图层 <Button> 直接子 icon 缺 data-icon」（棘轮）差分回归 ────
   * 见脚本 P81 注释与 `isP81IconName` 白名单：扫 `<Button[\s>][\s\S]*?</Button>` 块、按 tag 深度 1 取 icon-like
   * 起始标签（`Icon` / `svg` / 后缀 `Icon` / lucide 白名单），开括号里没 `data-icon=` 即计一处。合规出口是
   * `data-icon="inline-start"` 或 `"inline-end"` —— shadcn `buttonVariants` 的 `has-data-[icon=*]` 只吃直接子级。 */
  test("P81 Button 直接子 <Icon name> 无 data-icon → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P81Missing.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button>\n      <Icon name="settings" size={16} />\n      去配置\n    </Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P81");
    expect(output).toContain("studio/P81Missing.tsx");
  });

  test("P81 合规出口：data-icon=inline-start / inline-end 不再计", ({ repo }) => {
    repo.write(
      "src/components/studio/P81Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <Button>\n        <Plus data-icon="inline-start" /> 新建\n      </Button>',
        '      <Button>\n        删除 <Trash2 data-icon="inline-end" />\n      </Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P81 深层嵌套（icon 不在 Button 直接子级）不算这条账", ({ repo }) => {
    /* shadcn 的 `has-data-[icon=*]` 选择器只吃直接子级 —— 那种写法加了
     * data-icon 也不生效、不属本判据的治理面；判据必须显式**不计**它，
     * 否则逼下一个人把外层 span 拆掉去迎合机器（业务不该为判据让步）。 */
    repo.write(
      "src/components/studio/P81Nested.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button>\n      <span className="flex items-center gap-1">\n        <Plus />\n        Label\n      </span>\n    </Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P81 lucide 后缀 Icon 命名（ChevronLeftIcon 等）与项目自研 Icon/svg 一并算 icon-like", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P81IconSuffix.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <Button>",
        "        <ChevronLeftIcon />",
        "        Prev",
        "      </Button>",
        "      <Button>",
        '        <svg viewBox="0 0 24 24" />',
        "        画布",
        "      </Button>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    /* 两处：`ChevronLeftIcon` 命中 `*Icon` 后缀、`svg` 是原生内建。 */
    const line = output.split(/\r?\n/).find((l) => l.includes("] P81 "));
    expect(line ?? output).toMatch(/P81/);
    expect(output).toContain("P81IconSuffix.tsx");
  });

  /* ── P82「视图层 `<Button>` 原生 title=」（硬闸）差分回归 ─────────
   * 见脚本 P82 注释：合规出口是 `~/components/ui/hint` 的 `<Hint label=…>`。判据取「`<Button` 之后整段属性」：
   * `scanJsxAttrs()` 平衡扫描、`parseJsxProps()` 整名解析、`classifyTitleValue()` 分档；粗锚 `[^>]*` 会被箭头函数 /
   * `{a > b}` / 带引号值里的 `>` 截断（真实库数到 78、AST 复数 157）。另钉三件误报/漏报：`data-title=` 与
   * `aria-label="title="` 不算；`title=""` / `{undefined}` / `{null}` 不计；`{...props}` 归 unknown 人工抽查。 */
  test('P82 视图层 <Button title="x"> 直接阻断（硬闸命中行形态）', ({ repo }) => {
    repo.write(
      "src/components/studio/P82RawTitle.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button title="删除">x</Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P82\s*→/);
    expect(output).toContain("studio/P82RawTitle.tsx");
  });

  test('P82 多行 <Button\n  title="x"\n> 也计入（跨行属性段仍在开括号里）', ({ repo }) => {
    repo.write(
      "src/components/studio/P82Multiline.tsx",
      [
        "export function V() {",
        "  return (",
        "    <Button",
        '      variant="ghost"',
        '      title="删除节点"',
        "      onClick={onDelete}",
        "    >",
        "      ⌫",
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P82\s*→/);
    expect(output).toContain("studio/P82Multiline.tsx");
  });

  test("P82 计数不再被属性段里的 > 截断（粗锚曾漏计的三种形态现在全计到）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82ArrowFn.tsx",
      [
        "export function V({ count, a, b }: Props) {",
        "  return (",
        "    <>",
        '      <Button onClick={() => a > b} title="箭头函数在前">一</Button>',
        '      <Button disabled={count > 0} title="表达式里带比较">二</Button>',
        '      <Button aria-label="a>b" title="引号里带尖括号">三</Button>',
        '      <Button title="本来就能计到的">四</Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* 这四处**都带** title=、且 `title=` 排在 `>` 之后 —— 粗锚时代这条只数到
     * 1（被 `=>` 的 `>` 截断），平衡扫描后必须数到 4。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 4 处 \/ 1 文件/);
  });

  test("P82 data-title= / aria-label=title= 不算原生 title（整名匹配）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82NotTitle.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        /* 三处**都没有**原生 title= —— 旧判据 \btitle\s*= 会误报（`-` 是非词
         * 字符、`aria-label` 值里含 `title=`），整名匹配后都归 clean、不计违规。 */
        '      <Button data-title="提示">一</Button>',
        '      <Button aria-label="title=x">二</Button>',
        '      <Button mytitle="x">三</Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line).toMatch(/—— 0 处 \/ 0 文件/);
  });

  test("P82 空值归 empty、动态值归 dynamic，只有动态值计入违规", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Tiers.tsx",
      [
        "export function V({ label }: Props) {",
        "  return (",
        "    <>",
        /* 空值等同没写 → 不计违规（旧判据把这一档也当违规，是误报）。 */
        '      <Button title="">empty</Button>',
        "      <Button title={undefined}>empty</Button>",
        "      <Button title={null}>empty</Button>",
        /* 动态值是运行时的原生 tooltip → 计违规。 */
        "      <Button title={label}>dynamic</Button>",
        /* 干净的一处。 */
        "      <Button onClick={x}>clean</Button>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
    /* 真跑一次门禁：那 1 处 dynamic 要被硬闸拦下。 */
    const gate = repo.run();
    expect(gate.code, gate.output).not.toBe(0);
    expect(gate.output).toMatch(/P82\s*→/);
  });

  test("P82 {...props} 展开归 unknown，单列人工抽查、不计违规", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Spread.tsx",
      ["export function V(props: Props) {", "  return <Button {...props}>x</Button>;", "}"].join(
        "\n",
      ),
    );
    /* unknown 不进硬闸：门禁通过。 */
    const gate = repo.run();
    expect(gate.code, gate.output).toBe(0);
    /* 但 --report 里单列出这条 unknown 通道，人工抽查。 */
    const { output } = repo.run(["--report"]);
    const uk = output.split(/\r?\n/).find((l) => l.includes("P82-unknown"));
    expect(uk, output).toBeDefined();
    expect(uk).toMatch(/—— 1 处 \/ 1 文件/);
    expect(output).toContain("studio/P82Spread.tsx");
  });
});
