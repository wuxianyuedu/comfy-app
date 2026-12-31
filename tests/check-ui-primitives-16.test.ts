import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 16 部分", () => {
  /* ── P86「视图层手搓屏级页头」（硬闸）─────────────────────────────────
   * 见脚本 P86 注释。这条编号此前**占了位置却没实现**（规范 16 表里写着 P86、脚本里最大到 P85），本批把两边
   * 对齐：判据落成实现 + 唯一存量（`app/(main)/models/page.tsx`）同批迁到 `ui/page-header` 后清零、进硬闸。
   * 正例喂的是**收口前的真实形状**（连同 `text-muted-foreground` 色类）—— 若把色类也写进判据，这条正例会绿着
   * 通过而判据在真实仓库数出 0（「等式为 0 的判据若正则写漂会永远绿」）。 */
  test("P86 手搓屏级页头（`.u-title-page` + `mt-1 text-sm` 副说明）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P86Handroll.tsx",
      [
        "export function V() {",
        "  return (",
        "    <div>",
        '      <div className="mb-6 flex items-end justify-between gap-4">',
        "        <div>",
        '          <h1 className="u-title-page">模型库</h1>',
        '          <p className="text-muted-foreground mt-1 text-sm">',
        "            直接调用本机已安装的模型，文件名即契约。",
        "          </p>",
        "        </div>",
        '        <ButtonLink href="/workspace" size="sm">去创作</ButtonLink>',
        "      </div>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P86");
    expect(output).toContain("P86Handroll.tsx");
  });

  test("P86 走 ui/page-header 的 PageHeader 不计（出口侧）", ({ repo }) => {
    /* `ui/` 走豁免（基元自身实现），而**调用点**是这条账真正要数的位置：
     * 一个视图引入了 `<PageHeader>`、副说明交给基元渲染，文件里不该再有
     * `mt-1 text-sm` —— 所以也不该被算上。 */
    repo.write(
      "src/components/studio/P86Primitive.tsx",
      [
        'import { PageHeader } from "~/components/ui/page-header";',
        "export function V() {",
        "  return (",
        "    <PageHeader",
        '      title="模型库"',
        '      description="直接调用本机已安装的模型。"',
        "    />",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：只有 `.u-title-page` 的裸标题（三处刻意不迁的形态）不计", ({ repo }) => {
    /* `FilmStudioTopBar` / `WorkflowLibraryHeader` / `WorkshopHeader` /
     * `ProjectHomePage` / `SettingsShell` 都是这个形状：只有屏级标题档、
     * **没有**那一行 `mt-1 text-sm` 副说明（实测这五个文件的 `mt-1 text-sm`
     * 命中数全是 0）。判据若把它们也算上，就等于逼着工具条形态的页头去套
     * 文档型结构 —— 那是 §16.2.4.73「三处刻意不迁」明确不要的。 */
    repo.write(
      "src/components/studio/P86ToolbarHeader.tsx",
      [
        "export function V() {",
        "  return (",
        '    <header className="flex items-center gap-3 border-b px-4 py-2">',
        '      <h1 className="font-title u-title-page shrink-0">工作流库</h1>',
        '      <div className="ml-auto flex items-center gap-2">',
        "        <Button>新建</Button>",
        "      </div>",
        "    </header>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：副说明不是 `mt-1` 那一档（`mt-2` / `mt-3`）不计", ({ repo }) => {
    /* `src/app/error.tsx` 是真实的反向样本：`h1.u-title-page` 后面跟的是
     * `text-muted-foreground mt-2 max-w-md` —— 那是错误页的说明段、不是页头
     * 副说明那一档（规范 03 §3.10 给「新增一个屏时」写死的是 `mt-1`）。
     * 副说明的**档位**是判据的锚，宽一档就不该算。 */
    repo.write(
      "src/components/studio/P86WrongSpacing.tsx",
      [
        "export function V() {",
        "  return (",
        "    <div>",
        '      <h1 className="u-title-page">页面出错了</h1>',
        '      <p className="text-muted-foreground mt-2 max-w-md">',
        "        发生了一个意外错误，你可以重试。",
        "      </p>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：无标题档的一行副说明（`ProjectGate` 那种小卡片）不计", ({ repo }) => {
    /* 副说明那一行**单独存在**（挂在卡片里的说明段）不是「手搓页头」——
     * 锚的两件必须同现。只数 `mt-1 text-sm` 会把库内多处说明行一网打尽。 */
    repo.write(
      "src/components/studio/P86CardHint.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-border bg-panel rounded-2xl border p-6">',
        '      <h2 className="font-title text-lg font-bold">先创建项目</h2>',
        '      <p className="text-ink-muted mt-1 text-sm">',
        "        画布、工坊与成片都在同一个项目里创作。",
        "      </p>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P87「整块容器自带 backdrop-blur」（硬闸，ISSUE ＃2031 · 规范 03 §3.13）──
   * 判据见 scripts/ui-primitives/ui-primitives-rules-p87.cjs 里 P87 的注释。
   * 收紧后（ISSUE ＃5269）锚点是两道闸：一行里出现 `backdrop-blur` 后，
   * ① 必须「两条对边贴齐」（inset-x-0 / inset-y-0 / inset-0，或 top-0+bottom-0 /
   *    left-0+right-0）—— 单独一个 `fixed` 不再放行；② 贴边条底色不得带
   *    /85~95 高不透明半透档。两道任一不满足即判红。
   * 正反两侧覆盖：卡片整块 / 纯 fixed 浮层 / 贴边+半透三条判红；
   * 贴边条 / 注释里不算 / dialog-overlay 遮罩三条放行。
   */

  test("P87 卡片/弹窗自己带 backdrop-blur → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P87Card.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="bg-panel/90 rounded-xl border p-4 shadow-2xl backdrop-blur-md">',
        "      x",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87Card.tsx");
  });

  test("P87 纯 fixed 浮层（无两条对边贴齐）带 blur → 阻断", ({ repo }) => {
    /* ISSUE ＃5269：`fixed` 只说明脱文档流，不能单独短路放行。带 blur 的浮层
     * 若没有第二条对边贴齐，就是整块容器那一档（早先有浮层凭一个 fixed 漏过）。 */
    repo.write(
      "src/components/studio/P87FixedOnly.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="bg-panel-deep fixed top-3 right-3 rounded-xl p-4 backdrop-blur-xl">',
        "      x",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87FixedOnly.tsx");
  });

  test("P87 贴边条 + bg-*/95 半透 + blur → 阻断", ({ repo }) => {
    /* ISSUE ＃5269：贴边条「留模糊、去半透」—— 高不透明半透档 + 模糊是同一笔
     * 合成税的两半（BrowserStatusBar 曾以 bg-panel/95 + blur 漏过）。 */
    repo.write(
      "src/components/studio/P87EdgeTranslucent.tsx",
      [
        "export function V() {",
        "  return (",
        '    <footer className="bg-panel/95 fixed inset-x-0 bottom-0 flex h-10 items-center backdrop-blur-sm">',
        "      x",
        "    </footer>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87EdgeTranslucent.tsx");
  });

  test("P87 贴边条（两条对边贴齐、底色不带半透）放行", ({ repo }) => {
    /* 顶栏 / 页脚 / 状态栏这一档是模糊唯一有意义的位置：内容从条底下滚过。
     * 形态判据是「两条对边贴齐」（inset-x-0 / inset-y-0 / inset-0 / 上下或
     * 左右各归零）+ 底色不带 /85~95 半透，不是白名单 —— 新增一屏的顶栏
     * 不必登记就该过。 */
    repo.write(
      "src/components/studio/P87EdgeBar.tsx",
      [
        "export function V() {",
        "  return (",
        '    <header className="border-border-subtle bg-panel fixed inset-x-0 top-0 flex h-12 items-center border-b backdrop-blur-md">',
        "      x",
        "    </header>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P87 注释里提到 backdrop-blur 不计（剥注释那一层的回归钉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P87Comment.tsx",
      [
        "export function V() {",
        "  /* 这里曾经是 bg-panel/90 + backdrop-blur-md，已按扁平规范撤掉 */",
        '  return <div className="bg-panel rounded-xl border p-4">x</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P87 dialog-overlay 遮罩（inset-0 + bg-scrim、无半透）放行", ({ repo }) => {
    /* ISSUE ＃5269 收紧后仍豁免：`ui/dialog-overlay` 的遮罩铺满视口、bg-scrim
     * 不带 /85~95 半透，两道闸都过（规范 03 §3.13 明确豁免）。 */
    repo.write(
      "src/components/ui/fixture-dialog-overlay.ts",
      [
        "export function dialogBackdropClass(className?: string): string {",
        '  return `fixed top-title-bar inset-0 z-modal bg-scrim duration-100 supports-backdrop-filter:backdrop-blur-xs ${className ?? ""}`;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P88「视图层 host 元素用原生 `title=`」（硬闸，ISSUE ＃3681 · 规范 16 §16.2.4.77）
   * 与 P82《Button title=》同一条治理线的宿主面。判据锚点是**小写 host 标签**，
   * 五档与 P82 同口径；capitalized 组件（EmptyState title= 这类）是组件 prop，
   * 不计；SVG <title> 与 iframe/object/embed 的 title 是无障碍落点，也不计。
   */

  test("P88 host 元素（span）带原生 title= → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P88HostTitle.tsx",
      [
        "export function V() {",
        '  return <span className="text-ink-soft" title="行内提示">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P88");
    expect(output).toContain("P88HostTitle.tsx");
  });

  test("P88 改用 <Hint label=…> 包装不计（出口侧）", ({ repo }) => {
    repo.write(
      "src/components/studio/P88HostHint.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "",
        "export function V() {",
        "  return (",
        '    <Hint label="行内提示">',
        '      <span className="text-ink-soft">x</span>',
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 capitalized 组件的 title= 是组件 prop，不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P88CapitalizedProp.tsx",
      [
        "export function V() {",
        '  return <EmptyState icon="Terminal" title="暂无数据" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 iframe 的 title= 是无障碍强制项，不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P88IframeA11y.tsx",
      [
        "export function V() {",
        '  return <iframe src="https://example.com" title="预览" className="h-full w-full" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 注释里提到 title= 不计（剥注释那一层的回归钉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P88Comment.tsx",
      [
        "export function V() {",
        '  /* 这里曾经是 <span title="行内提示">，已迁 <Hint> */',
        '  return <span className="text-ink-soft">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P90「本仓基元组件用原生 `title=`」（硬闸，ISSUE ＃6117）
   * P82 只认 `<Button>`、P88 只认小写 host 标签，中间的基元组件层
   * （`<Toggle>` / `<Badge>` / `<PopoverTrigger>` / `<FieldLabel>` / `<Textarea>` …）
   * 此前没有判据。锚点是**逐个列出的** `TITLE_PRIMITIVE_TAGS`，不是按
   * capitalization 前缀猜 —— 所以组件自有的 `title` prop（EmptyState / ConfirmDialog）
   * 必须不被误伤。
   */

  test("P90 基元组件 <Toggle title=…> → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P90ToggleTitle.tsx",
      [
        "export function V() {",
        '  return <Toggle title="当前模型（始终可用）">qwen3:14b</Toggle>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90ToggleTitle.tsx");
  });

  test("P90 <ListBadge title=…> → 阻断（它曾把 title 透传给 <Badge>）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90ListBadgeTitle.tsx",
      [
        "export function V() {",
        '  return <ListBadge title="没有可执行内容">无可执行内容</ListBadge>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90ListBadgeTitle.tsx");
  });
});
