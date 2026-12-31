import {
  BUTTON_VIEW,
  CARET_ONLY_VIEW,
  CHIP_POPOVER_VIEW,
  CLIPBOARD_VIEW,
  DASH_FALLBACK_VIEW,
  DECL_RE,
  DETAILS_VIEW,
  DOWNLOAD_VIEW,
  FILE_INPUT_VIEW,
  MODAL_OVERLAY_VIEW,
  PORTAL_VIEW,
  ROLE_BUTTON_TOGGLE_VIEW,
  SCROLLBAR_VIEW,
  SEARCH_NEEDLE_VIEW,
  SEARCH_TRIM_ONLY_VIEW,
  SET_INTERVAL_VIEW,
  SPIN_VIEW,
  defineGateRepo,
  describe,
  expect,
  parseBaseline,
  readBaseline,
  seedBaseline,
  test,
} from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3）", () => {
  test("视图里手写 <button> 会被阻断（规范 P1）", ({ repo }) => {
    repo.write("src/components/workshop/A.tsx", BUTTON_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/workshop/A2.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P1");
    expect(output).toContain("src/components/workshop/A2.tsx");
  });

  test("视图里自建 createPortal 浮层会被阻断（规范 P2）", ({ repo }) => {
    repo.write("src/components/studio/B.tsx", PORTAL_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/studio/B2.tsx", PORTAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P2");
  });

  test("视图里自写 animate-spin / animate-pulse 会被阻断（规范 P3）", ({ repo }) => {
    repo.write("src/components/studio/C.tsx", SPIN_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/studio/C2.tsx", SPIN_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P3");
  });

  /* ── P7 / P8：口径是「必须为 0」的硬闸 ──────────────────────────────────
   * P1~P3 起初是「先冻结存量、逐批降」的计数棘轮，存量清零后与本批一并升为
   * 硬闸 —— 现在这个文件里没有一条判据允许「基线上调」。 */
  test("视图里自写「隐藏 file input + 手工触发」直接阻断（规范 P7）", ({ repo }) => {
    repo.write("src/components/workshop/F.tsx", FILE_INPUT_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P7");
    expect(output).toContain("src/components/workshop/F.tsx");
  });

  test("可见的 <input type=file> 不计入 P7（是另一种形态）", ({ repo }) => {
    /* FilmStudio 的 BGM 选择器是**用户可见的表单字段**（靠 `file:` 伪元素
     * 美化、就地显示已选文件名）—— 它不欠 file-picker 的契约。判据若把它
     * 也算上，唯一的修法是把可见输入框硬改成隐藏 input + 按钮，那是**改坏
     * 外观**去迎合判据。 */
    repo.write(
      "src/components/workshop/G.tsx",
      'export const G = () => <input type="file" className="file:bg-violet-500/20" />;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写「值不存在显示 —」直接阻断（规范 P8）", ({ repo }) => {
    repo.write("src/components/workshop/H.tsx", DASH_FALLBACK_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P8");
  });

  test("用了 displayValue 的地方不含占位符字面量，自然不被 P8 计", ({ repo }) => {
    repo.write(
      "src/components/workshop/I.tsx",
      'import { displayValue } from "~/lib/display-value";\nexport const I = ({ v }: { v?: string }) => <span>{displayValue(v)}</span>;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P7/P8 未清零时 --update 拒绝更新基线", ({ repo }) => {
    repo.write("src/components/studio/J.tsx", FILE_INPUT_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("视图里自绘模态浮层直接阻断（规范 P9）", ({ repo }) => {
    /* P9 是「按形态」的判据：P2 只数 `createPortal(`，而这批落点**一处 portal
       都没有**（把遮罩写成一个普通 div）—— 所以它们在 P2 全库清零后依然漏过。
       锚点取 `overlayClass(`：本项目顶层浮层定位的唯一出口，视图里出现它 =
       这个文件在自绘浮层容器。 */
    repo.write("src/components/workshop/Modal.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P9");
    expect(output).toContain("src/components/workshop/Modal.tsx");
  });

  test("`overlayClass` 只出现在基元里时不被计（判据够不着工具生成的浮层容器）", ({ repo }) => {
    /* `ui/fullscreen-dialog` 自己也调 `overlayClass`，但它在 `ui/` 豁免目录里；
       视图调用处走的是**基元组件**（`<FullScreenLayer>` / `<Dialog>`），
       不出现这次调用 —— 否则每个用基元的文件都会被误判成「自绘」。 */
    repo.write(
      "src/components/workshop/UsesPrimitive.tsx",
      'import { FullScreenLayer } from "~/components/studio/fullscreen/FullScreenLayer";\nexport const U = () => <FullScreenLayer zClass="z-modal">x</FullScreenLayer>;\n',
    );
    repo.write("src/components/ui/local-overlay.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到 overlayClass 不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/workshop/Documented.tsx",
      '/* 这里此前是 `overlayClass("modal", …)` 自绘的浮层，已改走 ui/dialog。 */\nexport const Doc = () => null;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P9 未清零时 --update 拒绝更新基线", ({ repo }) => {
    repo.write("src/components/studio/ModalUpdate.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("P9 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P9"]).toBeUndefined();
  });

  test("P7/P8 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P7"]).toBeUndefined();
    expect(baseline.rules["P8"]).toBeUndefined();
  });

  /* ── 12 条 0 值棘轮升为硬闸（P1/P2/P3/P44~P46/P65~P69/P83）──────────────
   * 升闸的实际收益**不是**「新增会红」—— 棘轮对没在基线里记过账的规则同样红
   * （`新增 Pn → 文件` 那条分支）。真正的区别在 `--update`：棘轮可以把新增量
   * 登记成「起点」，硬闸连登记都拒。此前 P44/P45/P46/P65/P66 的段头与规范标题
   * 都写着「硬闸」而判据其实是棘轮 —— 那 5 处名实不符由本批消掉。 */
  test("升硬闸的 12 条不进基线，且有存量时 --update 直接拒绝、不写盘", ({ repo }) => {
    seedBaseline(repo);
    const baselinePath = "scripts/gates/.ui-primitives-baseline.json";
    const before = repo.read(baselinePath);
    const rules = parseBaseline(before).rules;
    for (const id of [
      "P1",
      "P2",
      "P3",
      "P44",
      "P45",
      "P46",
      "P65",
      "P66",
      "P67",
      "P68",
      "P69",
      "P83",
    ]) {
      expect(rules[id], `${id} 不该留在棘轮记账里`).toBeUndefined();
    }

    // 手写 <button>：判据必须数得到（正例），否则「0」只是扫描器瞎了。
    repo.write("src/components/workshop/Promoted.tsx", BUTTON_VIEW);
    const updated = repo.run(["--update"]);
    expect(updated.code).toBe(1);
    expect(updated.output).toContain("拒绝更新基线");
    expect(repo.read(baselinePath)).toBe(before);
    const blocked = repo.run();
    expect(blocked.code).toBe(1);
    expect(blocked.output).toContain("P1");
  });

  test("全部判据都是硬闸：棘轮集为空时基线只剩记账壳，不静默放行", ({ repo }) => {
    /* 这一条守的是「机制本身还在」：如果哪天 `ratchetOnly` 或 `HARD_GATE_RULES`
     * 写错，让某条判据既不进硬闸也不进棘轮，它会**两边都不判** —— 静默失效。 */
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    /* 条数**不写成字面量**：那条判据守的是「硬闸集覆盖了脚本里每一条判据」
     * 这个机制，不是某一个数字。写死数字的后果是每加一条判据都要来这里改一次，
     * 而改的人只会把数字对上、不会去想机制还在不在（ISSUE \u00231668 的 P86 就是
     * 「表里占了编号、脚本里没有实现」那一族的实例）。
     * 判据 = 输出的条数与脚本里 `HARD_GATE_RULES` 的规模自洽。 */
    const declared = DECL_RE.exec(repo.read("scripts/ui-primitives/ui-primitives-scope.cjs"))
      ?.groups?.["rules"];
    expect(declared, "读不到 HARD_GATE_RULES 的声明").toBeTruthy();
    const size = (declared ?? "").match(/"P\d+"/g)?.length ?? 0;
    expect(size, "HARD_GATE_RULES 里一条判据都没有").toBeGreaterThan(0);
    expect(output).toContain(`硬闸判据 ${size} 条`);
    expect(output).toContain("0 处命中");
  });

  test("视图里自写 ::-webkit-scrollbar 外观直接阻断，不进棘轮（规范 P4）", ({ repo }) => {
    /* P4 与 P1~P3 不同：它不是「先冻结存量」的棘轮，而是**硬闸** ——
       自绘滚动条外观的唯一出口是 globals.css（`.custom-scrollbar` /
       `.soft-scrollbar`）。所以基线里没有这一条，第一处新增就直接断。 */
    repo.write("src/components/workshop/E.tsx", SCROLLBAR_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P4");
    expect(output).toContain("src/components/workshop/E.tsx");
  });

  test("P4 未清零时 --update 拒绝更新基线（硬闸不能靠放水绕过）", ({ repo }) => {
    seedBaseline(repo);
    repo.write("src/components/studio/F.tsx", SCROLLBAR_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("视图里自写剪贴板写入直接阻断，不进棘轮（规范 P5）", ({ repo }) => {
    /* 与 P4 同性质：`~/lib/browser-io` 的 copyText 是唯一出口（含降级链路），
       所以第一处自写就断，不存在「先冻结存量」的中间态。 */
    repo.write("src/components/studio/G.tsx", CLIPBOARD_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P5");
    expect(output).toContain("src/components/studio/G.tsx");
  });

  test("视图里自写 Blob 下载直接阻断，不进棘轮（规范 P6）", ({ repo }) => {
    repo.write("src/components/studio/H.tsx", DOWNLOAD_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P6");
  });

  test("P5/P6 未清零时 --update 拒绝更新基线", ({ repo }) => {
    seedBaseline(repo);
    repo.write("src/components/studio/I.tsx", CLIPBOARD_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("P5/P6 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P5"]).toBeUndefined();
    expect(baseline.rules["P6"]).toBeUndefined();
  });

  test("P4 的计数不进棘轮基线（P4 只在 HARD_GATE_RULES 里判空）", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P4"]).toBeUndefined();
  });

  /* ── P10 / P11 / P12：本批三条硬闸（规范 16 §16.2.4.13 ~ §16.2.4.15）──
   *
   * 三条都按**形态**取锚点，不按 API —— 这正是前几批反复踩到的坑：
   * P2 数 `createPortal` 漏掉 16 个自绘模态；P10 若数「用了哪个组件」会漏掉
   * 「用另一种方式做同一件事」。所以这里逐个钉住「正面命中 + 反面不误伤」。 */
  test("视图里原生 <details> 折叠块直接阻断（规范 P10）", ({ repo }) => {
    repo.write("src/components/workshop/Accordion.tsx", DETAILS_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P10");
    expect(output).toContain("src/components/workshop/Accordion.tsx");
  });

  test("视图里自绘 role=button + ▸/▾ 折叠开关直接阻断（规范 P10）", ({ repo }) => {
    repo.write("src/components/studio/Toggle.tsx", ROLE_BUTTON_TOGGLE_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P10");
  });

  test("只有装饰性 ▾、没有 role=button / PopoverTrigger 时两条都不误伤", ({ repo }) => {
    /* 这是两条判据的**边界**：`▾` 在 chip / 下拉 / 弹窗触发器上都会出现，
     * 单看它会把「打开面板」误判成「折起来」（P10）或「手搓浮层」（P11）。
     * 所以 P10 要求 `role="button"` 与标记**同时**出现，P11 要求
     * `PopoverTrigger` 与标记**同时**出现。 */
    repo.write("src/components/studio/Caret.tsx", CARET_ONLY_VIEW);
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到 <details> 不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/workshop/DocumentedToggle.tsx",
      "/* 这里此前是原生 `<details>` + `<summary>`，已改走 ui/disclosure。 */\nexport const D = () => null;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里手搓 chip 浮层（PopoverTrigger + ▾）直接阻断（规范 P11）", ({ repo }) => {
    repo.write("src/components/workshop/MyChip.tsx", CHIP_POPOVER_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P11");
    expect(output).toContain("src/components/workshop/MyChip.tsx");
  });

  test("只用 PopoverTrigger 而自己画 ▾ 之外的东西：不被 P11 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/PlainPopover.tsx",
      "export function P() {\n  return (\n    <Popover>\n      <PopoverTrigger>打开</PopoverTrigger>\n      <PopoverContent>x</PopoverContent>\n    </Popover>\n  );\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写 setInterval 轮询直接阻断（规范 P12）", ({ repo }) => {
    repo.write("src/components/studio/Poller.tsx", SET_INTERVAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P12");
    expect(output).toContain("src/components/studio/Poller.tsx");
  });

  test("服务端路由里的 setInterval 不算「视图轮询」（P12 豁免 app/api/**）", ({ repo }) => {
    repo.write(
      "src/app/api/tasks/[id]/stream/route.ts",
      "export async function GET() {\n  const hb = setInterval(() => {}, 15000);\n  return new Response(String(hb));\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P13 / P14 / P15：本批三条硬闸（规范 16 §16.2.4.16 ~ §16.2.4.18）──
   * 与 P10~P12 同款：判据按**形态**取锚点，且**两条边界都要有用例** —— 太宽会逼下一个人改坏代码去迎合它。
   *   · P13 必须同时看见「只 trim 不折小写」那种写法（更差的那种）；
   *   · P14 不能把「在跑标记」这类非折叠语义的 Record 算进来；P15 不能把普通的 `useState(false)` 弹窗开关算进来。 */
  test("视图里自写搜索归一化（trim + 折小写）直接阻断（规范 P13）", ({ repo }) => {
    repo.write("src/components/studio/Searchable.tsx", SEARCH_NEEDLE_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P13");
    expect(output).toContain("src/components/studio/Searchable.tsx");
  });

  test("只 trim 不折小写也算（更差的那种写法不能漏，规范 P13）", ({ repo }) => {
    /* 这是本批最值得记的一条：`AttributeMultiSelect` 收口前只写了 `trim()`，
     * 候选值含拉丁字母时大小写敏感。它**不含** `.trim().toLowerCase()` ——
     * 判据若只数那一种，被拦下的永远只是合规者。 */
    repo.write("src/components/studio/TrimOnly.tsx", SEARCH_TRIM_ONLY_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P13");
  });

  test("无关的去空白（不是搜索词）不被 P13 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/Cleanup.tsx",
      "export const clean = (line: string) => line.trim();\nexport const key = (s: string) => s.trim();\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("服务端路由的参数归一化不算「视图搜索框」（P13 豁免 app/api/**）", ({ repo }) => {
    repo.write(
      "src/app/api/things/route.ts",
      'export async function GET(req: Request) {\n  const q = new URL(req.url).searchParams.get("q")?.trim().toLowerCase();\n  return Response.json({ q });\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});

describe("UI 基元复用棘轮 --staged 输入面跳过（ISSUE \u00231747）", () => {
  /* 这一组要真 git（`--staged` 读的是暂存区），所以单独搭一个带 `git init` 的工作区。 */
  const { test: gitTest, expect: gitExpect } = defineGateRepo({
    script: "gates/check-ui-primitives.cjs",
    dirs: ["src/components/studio", "src/app", "src/lib"],
    workdir: "ui-primitives-staged",
    setup: (repo) => {
      repo.git("init", "-q");
      repo.git("config", "user.email", "t@local");
      repo.git("config", "user.name", "t");
      repo.git("config", "commit.gpgsign", "false");
    },
  });

  gitTest("暂存文件全在扫描根下 → 真扫（违规照旧阻断）", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.write(
      "src/components/studio/Probe.tsx",
      'export function V() {\n  return <button type="button">x</button>;\n}\n',
    );
    repo.git("add", "src/components/studio/Probe.tsx");
    const r = repo.run(["--staged"]);
    gitExpect(r.output).not.toContain("未触及扫描面");
    gitExpect(r.code).toBe(1);
  });

  gitTest("暂存文件全在扫描根之外 → 跳过", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.git("add", "-A");
    repo.git("commit", "-m", "baseline");
    repo.write("scripts/probe.cjs", "module.exports = 1\n");
    repo.git("add", "scripts/probe.cjs");
    const r = repo.run(["--staged"]);
    gitExpect(r.code).toBe(0);
    gitExpect(r.output).toContain("未触及扫描面");
  });

  gitTest("无暂存改动 → 跳过", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.git("add", "-A");
    repo.git("commit", "-m", "baseline");
    const r = repo.run(["--staged"]);
    gitExpect(r.code).toBe(0);
    gitExpect(r.output).toContain("未触及扫描面");
  });
});
