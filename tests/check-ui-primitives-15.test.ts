import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 15 部分", () => {
  test("P82 不误伤 <Hint> 与 <Tooltip render={<Button/>}>（两种合规出口）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <Hint label="删除当前节点" accessibleName>',
        "        <Button onClick={x}>⌫</Button>",
        "      </Hint>",
        "      <Tooltip>",
        "        <TooltipTrigger render={<Button onClick={x}>删除</Button>} />",
        "        <TooltipContent>删除当前节点</TooltipContent>",
        "      </Tooltip>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 注释里的 <Button title=> 不误报（stripComments 已剥掉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Comment.tsx",
      [
        "export function V() {",
        '  /* 说明：不要写 <Button title="原生提示">，改走 <Hint>。 */',
        '  // 同理：<Button title="另一处"> 也是反例。',
        "  return <Button onClick={x}>x</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 不误伤同前缀组件（<ButtonLink> / <ButtonGroup> 不算 <Button>）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82FalsePositive.tsx",
      [
        "export function V() {",
        "  return (",
        '    <ButtonLink href="/x" title="返回">',
        "      返回",
        "    </ButtonLink>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P83「屏级标题不走字阶档 / 在 h1 上硬写字号」（棘轮）差分回归 ──────
   * 见脚本 P83 注释：只管 h1（屏级），属性段必须出现 u-title-page / text-page 之一，且不得再叠 text-lg /
   * text-[ 34px ] 这类硬写字号。曾还放行 `u-title-hero`（首页欢迎区），ISSUE ＃1691 删掉那块后这一档连同
   * `--text-hero` 一起退役（零消费者）。下面「合规出口」少了它、**多了一条反例**（退役档不许再当出口）——
   * 两侧都判，才不会「档删了、判据还放行」的静默失效。 */
  test("P83 h1 各屏自写字号 → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P83MissingTier.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="font-title text-ink text-xl font-bold">历史记录</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
    expect(output).toContain("studio/P83MissingTier.tsx");
  });

  test("P83 已走档但再叠硬写字号 → 仍计（档位给数，调用点不补第二套）", ({ repo }) => {
    repo.write(
      "src/components/studio/P83DoubleSize.tsx",
      [
        "export function V() {",
        "  return (",
        // 候选名运行期拼：本文件也在 Tailwind 的扫描面里，写全一枚就多一条没人用的规则。
        `    <h1 className="u-title-page ${"text-" + "[34px]"}">首页</h1>`,
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 合规出口只有 `.u-title-page` 一条", ({ repo }) => {
    repo.write(
      "src/components/studio/P83Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h1 className="font-title u-title-page">模型库</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 不再认 `text-page` 那个出口：h1 只挂它 → 仍计", ({ repo }) => {
    /* 从前 P83 认两个出口（`.u-title-page` 与 `text-page`）。第二个是坑的入口：那颗 token 乘 `--font-scale`、只该经
     * `.u-title-page` 用，却因住在 `@theme` 里被 Tailwind 生成成 JSX 可用的类 —— 而 `cn()` 把不认识的 `text-<名字>`
     * 归进颜色组、吃掉同一行真正的状态色。token 移到 `:root` 后那个类不存在了，挂它的 h1 字号退回继承。与
     * `u-title-hero` 同一口径：**档不再是出口之后，判据不许还放行它**。 */
    repo.write(
      "src/components/studio/P83NoLongerExit.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="text-page">设置</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 退役档不再是出口：h1 只挂 u-title-hero → 仍计", ({ repo }) => {
    /* ISSUE ＃1691 把 `--text-hero` / `.u-title-hero` 连同首页欢迎区一起删了。
     * 这一条钉的是「删干净」的另一半：档退役之后，判据不许还把它当合规出口 ——
     * 否则下一个人挂一个已被删掉的类，P83 放行、而它根本没有样式（字号退回继承）。 */
    repo.write(
      "src/components/studio/P83RetiredTier.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="u-title-hero text-center">把创意变成成片</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 `sr-only` 的 h1 不计（读屏锚点不占视觉空间，也不该挂字阶档）", ({ repo }) => {
    /* ISSUE ＃1847：屏名已由常驻页签 / 顶栏给出时，视图里的 `h1` 退到 `sr-only` ——
     * 它不冒充可见标题、也不该挂 `u-title-page`（挂了也不生效）。判据认这个**形态**，
     * 不是给某个文件开白名单：同一份源码里可见的 h1 照旧要过档。 */
    repo.write(
      "src/components/studio/P83SrOnly.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="sr-only">工作流库</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 `sr-only` 豁免不收「既不 sr-only 又不走档」的 h1", ({ repo }) => {
    /* 反面：豁免只对 `sr-only` 生效 —— 同一份源码里另有一条可见的 h1 缺档时，
     * 判据必须照旧红（否则豁免会变成「这份文件里的 h1 全都放过」）。 */
    repo.write(
      "src/components/studio/P83SrOnlyMixed.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h1 className="sr-only">工作流库</h1>',
        '      <h1 className="font-title text-ink">另一个屏</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 数组 / cn(...) 形态的 className 要读得到档位（粗锚会在这里漏计）", ({ repo }) => {
    /* `className={[...].join("")}` 与 `cn("u-title-page", a > b ? … : …)` 里都有
     * `>`，用 `[^>]*` 那种粗锚会在表达式中间早停、把这行判成「没有档位要求」，
     * 于是判据在这里静默失效 —— 属性段必须平衡扫描（同 P82 的教训）。 */
    repo.write(
      "src/components/studio/P83ArrayAttrs.tsx",
      [
        "export function V({ n }: { n: number }) {",
        "  return (",
        "    <>",
        '      <h1 className={["u-title-page", n > 1 ? "mt-2" : ""].join(" ")}>列表</h1>',
        '      <h1 className={cn("u-title-page", n > 1 ? "text-ink" : "text-ink")}>另一屏</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 只管屏级标题：h2 / h3 的多档微排版不入本条", ({ repo }) => {
    /* 区块级标题刻意保留几档微排版，并成一档会压平层次；判据越界就会
     * 逼下一个人拆掉合理的排版去迎合机器。字号样本用已有档 `text-xs`：
     * P89 硬闸拦字面 `text-[ Npx ]`，拿一枚字面量当样本这行源码自己就会红
     *（Tailwind 的源扫描连 `tests/**` 一起读，口径见 03 §3.6.2）。 */
    repo.write(
      "src/components/studio/P83Sections.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h2 className="text-sm font-semibold">筛选</h2>',
        '      <h3 className="text-xs font-semibold tracking-wider">节点</h3>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P84「视图层手搓面包屑」/ P85「视图层手写 <table>」（硬闸）──────────
   * 判据见 scripts/gates/check-ui-primitives.cjs 里两条的注释。两条都是本批
   * （§16.2.4.72「零引用基元按形态复查」）随出口一起进硬闸的 ——
   * 「先让判据看得见存量，再冻结为 0」的反面：存量本就只有 1~2 处，
   * 同批清零后直接是硬闸（见 HARD_GATE_RULES 里 P84/P85 那段）。 */
  test("P84 手搓面包屑（`/` 分隔 span + 段数组 map）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P84Handroll.tsx",
      [
        "export function V({ segments }: { segments: { label: string }[] }) {",
        "  return (",
        "    <div>",
        "      {segments.map((seg, i) => {",
        "        const isLast = i === segments.length - 1;",
        "        return (",
        "          <span key={seg.label}>",
        '            {i > 0 && <span className="mx-1.5">/</span>}',
        "            <span>{seg.label}</span>",
        "          </span>",
        "        );",
        "      })}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P84");
    expect(output).toContain("P84Handroll.tsx");
  });

  test("P84 出口本身（breadcrumb-path / breadcrumb）不被算作手搓", ({ repo }) => {
    /* `ui/` 走 EXEMPT_DIRS 天然豁免（基元自身实现）；这一条同时钉住
     * 「判据不会把出口的 map + 分隔符算成违规」。 */
    repo.write(
      "src/components/ui/fixture-breadcrumb-path.tsx",
      [
        "export function BreadcrumbPath({ segments }) {",
        "  return (",
        "    <ol>",
        "      {segments.map((seg, i) => {",
        "        const isLast = i === segments.length - 1;",
        "        return (",
        "          <li key={seg.label}>",
        '            {i > 0 && <li className="mx-1.5">/</li>}',
        "            <span>{seg.label}</span>",
        "          </li>",
        "        );",
        "      })}",
        "    </ol>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P85 手写 <table> → 阻断；走 ui/table 基元不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P85RawTable.tsx",
      [
        "export function V() {",
        "  return (",
        "    <table>",
        "      <thead>",
        "        <tr><th>比例</th></tr>",
        "      </thead>",
        "      <tbody>",
        "        <tr><td>1:1</td></tr>",
        "      </tbody>",
        "    </table>",
        "  );",
        "}",
      ].join("\n"),
    );
    const blocked = repo.run();
    expect(blocked.code).toBe(1);
    expect(blocked.output).toContain("P85");
    expect(blocked.output).toContain("P85RawTable.tsx");

    repo.remove("src/components/studio/P85RawTable.tsx");
    repo.write(
      "src/components/studio/P85Primitive.tsx",
      [
        'import { Table, TableBody, TableRow, TableCell } from "~/components/ui/table";',
        "export function V() {",
        "  return (",
        "    <Table>",
        "      <TableBody>",
        "        <TableRow><TableCell>1:1</TableCell></TableRow>",
        "      </TableBody>",
        "    </Table>",
        "  );",
        "}",
      ].join("\n"),
    );
    const ok = repo.run();
    expect(ok.code, ok.output).toBe(0);
  });

  test("P85 不误伤同前缀标识符（tableData / Table 组件名）", ({ repo }) => {
    repo.write(
      "src/components/studio/P85NotATable.tsx",
      [
        "const tableData = { rows: 1 };",
        "const tableView = tableData.rows;",
        "export function V() {",
        "  return <div>{tableView}</div>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});
