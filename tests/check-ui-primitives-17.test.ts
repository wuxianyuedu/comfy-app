import { BUTTON_VIEW, SPIN_VIEW, describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 17 部分", () => {
  test("P90 也扫 ui/ 内部：<SelectPrimitive.Trigger title=…> → 阻断", ({ repo }) => {
    repo.write(
      "src/components/ui/P90UiTriggerTitle.tsx",
      [
        "export function V() {",
        '  return <SelectPrimitive.Trigger title="选择来源">全部</SelectPrimitive.Trigger>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90UiTriggerTitle.tsx");
  });

  test("P90 不误伤组件自有的 title prop（EmptyState / ConfirmDialog）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90OwnTitleProp.tsx",
      [
        "export function V() {",
        '  return <EmptyState icon="Terminal" title="暂无数据" />;',
        "}",
        "export function W() {",
        '  return <ConfirmDialog title="删除这条记录？" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P90 改用 <Hint label=…> 包装不计（出口侧）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90HintWrapped.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "",
        "export function V() {",
        "  return (",
        '    <Hint label="当前模型（始终可用）">',
        "      <Toggle>qwen3:14b</Toggle>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P91「纯图标 Button 误用文字档 size + 方形盒子」（硬闸，＃6235）──────
   * 文字档 size 自带 `has-data-[icon=inline-start]:pl-*`，与 `size-N` 方形盒子
   * 同用只会补左侧；合规出口是 `size="icon-sm"` 等方形档。 */
  test("P91 文字档 size + size-N + 直接子 data-icon → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P91TextSizeSquare.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button size="sm" className="size-7 p-0">',
        '      <List data-icon="inline-start" size={14} />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P91");
    expect(output).toContain("P91TextSizeSquare.tsx");
  });

  test("P91 size 缺省 = default 文字档，同样命中", ({ repo }) => {
    repo.write(
      "src/components/studio/P91DefaultSquare.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button className="size-6 p-0">',
        '      <X data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P91");
  });

  test("P91 方形档 size=icon-sm / 文字档非方形 / icon 非直接子级 / 动态 className 均不命中", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P91Negatives.tsx",
      [
        "export function A() {",
        "  return (",
        '    <Button size="icon-sm" className="size-7">',
        '      <List data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
        "export function B() {",
        "  return (",
        '    <Button size="sm">',
        '      <Plus data-icon="inline-start" /> 新建',
        "    </Button>",
        "  );",
        "}",
        "export function C() {",
        "  return (",
        '    <Button size="sm" className="size-7">',
        "      <span>",
        '        <Plus data-icon="inline-start" />',
        "      </span>",
        "    </Button>",
        "  );",
        "}",
        "export function D({ cls }: { cls: string }) {",
        "  return (",
        '    <Button size="sm" className={cls}>',
        '      <Plus data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 也扫 ui/ 内部：<Button title=…> → 阻断（\u00236117）", ({ repo }) => {
    repo.write(
      "src/components/ui/P82UiButtonTitle.tsx",
      ["export function V() {", '  return <Button title="关闭">x</Button>;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P82");
    expect(output).toContain("P82UiButtonTitle.tsx");
  });

  /* ── 分层（ISSUE ＃1747）：预计算层 + 判据分档 ────────────────────────
   * 两条机制都不是判据本身，但都会**静默**失效，所以各配正例：
   *   · 预计算层失效的形态是「算得更慢」（不报错）—— 只能靠行为断言钉住；
   *   · 分档自检失效的形态是「新判据没被分类」（照常阻断、只是不出现在分组里）。
   */

  test("预计算层：同一份文本只剥一次注释（同一份输入的重复计算被消掉）", ({ repo }) => {
    /* 断言的是**行为**不是实现：拿两份内容逐字相同的文件，把 `stripComments` 换成会自增计数的探针，看它是按
     * 「文本」还是按「判据 × 文件」被调用。为什么不能只断言「跑得动 / 退出码对不对」：缓存坏掉的表现是
     * **仍然全绿**（剥注释是纯函数，多算几遍结果一样）—— 一条把缓存整个删掉的改动能全绿通过，而它正是本层要守的。 */
    /* 探针打在**文本引擎**里（`stripComments` 住在 `ui-primitives-engine.cjs`，
     * ISSUE ＃1747 的分层把机器从判据里抽了出去）。
     *
     * 挂在 `process.on("exit")` 上而不是串在 `main()` 末尾：判据命中时会走
     * `process.exit(1)`，串在末尾的打印永远到不了（第一版这么写，什么都没输出）。 */
    const rel = "scripts/ui-primitives/ui-primitives-engine-parts.cjs";
    const src = repo.read(rel);
    /* 探针源码里的 `stripComments` 字面量**拆开写**：本文件自己也落在
     * `tests/strip-comments-single-source.test.ts` 的扫描面里，原样写着的
     * 被搜串会让本文件自匹配成「又抄了一份」（那条判据的第一个失效模式）。 */
    const defName = "func" + "tion stripComments(text) {";
    const probe = [
      "const STRIP_CALLS = { n: 0 };",
      "process.on('exit', () => console.error('[probe] stripCalls=' + STRIP_CALLS.n));",
      defName,
      "  STRIP_CALLS.n++;",
      "  return __STRIP_IMPL__(text);",
      "}",
      "",
    ].join("\n");
    const next = src.replace(defName, `${probe}function __STRIP_IMPL__(text) {`);
    expect(next, "stripComments 的声明没找到 —— 本用例的前提已变").not.toBe(src);
    repo.write(rel, next);
    /* 两份**内容相同**的文件 + 第三份不同内容的文件。 */
    repo.write("src/components/studio/A.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/A2.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/B.tsx", SPIN_VIEW);
    const { output } = repo.run();
    const m = /stripCalls=(?<stripCalls>\d+)/.exec(output);
    expect(m, output).toBeTruthy();
    const calls = Number(m?.groups?.["stripCalls"] ?? "");
    /* 上界：**唯一**文本数 × 1（缓存命中 ⇒ 与「多少条判据问过它」无关）。
     * 给一点余量：probe 自己与 `--report` 之外的分支各可能再问一次。
     * 关键判据是「远小于 判据数 × 文本数」（87 × 2 = 174）。 */
    expect(calls, output).toBeLessThan(30);
  });

  test("分档自检：新判据忘记登记档位时直接报错（不许有没档位的判据）", ({ repo }) => {
    /* 造一条「有 RULES 条目、但没登记档位」的判据 —— 这正是新加判据时最容易
     * 漏的一步。漏了不会红、只是它不出现在任何分组里，所以必须由自检拦。
     * `RULE_TIER_IDS` 在 `ui-primitives-scope.cjs`，而 `RULES` 已按 P 区间切进四份
     * `ui-primitives-rules-p*.cjs`（ISSUE \u00231811）—— `P86` 住在 p67-p86 那一份。 */
    const rel = "scripts/ui-primitives/ui-primitives-rules-p67-p86b.cjs";
    let src = repo.read(rel);
    const next = src.replace(
      "  P86: {",
      [
        "  P99: {",
        '    label: "探针判据（没有登记档位）",',
        "    count: () => 0,",
        "  },",
        "  P86: {",
      ].join("\n"),
    );
    expect(next, "P86 的声明没找到 —— 本用例的前提已变").not.toBe(src);
    src = next;
    repo.write(rel, src);
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("分档自检失败");
    expect(output).toContain("P99");
    expect(output).toContain("未登记档位");
  });

  test("分档自检：同一条判据登记两次时直接报错", ({ repo }) => {
    /* 重复登记的形态：一条 id 出现在两档里 —— 取哪一档都说不清，必须报错。 */
    const rel = "scripts/ui-primitives/ui-primitives-scope.cjs";
    const src = repo.read(rel);
    const next = src.replace('    "P75",', '    "P75", "P80",');
    expect(next, "P75 的登记项没找到 —— 本用例的前提已变").not.toBe(src);
    repo.write(rel, next);
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("分档自检失败");
    expect(output).toContain("P80");
    expect(output).toContain("同时登记在");
  });

  test("--report 按档分组输出（85 条一眼看得出响的是哪一层）", ({ repo }) => {
    /* 分组是这一层唯一的**用户可见**产出；它坏了的表现是「清单还出得来、
     * 只是又变成平铺」—— 退出码照样 0，所以只能断言输出形态。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    expect(output).toContain("── CORE（");
    expect(output).toContain("── SURFACE（");
  });
});
