/**
 * 函数长度门禁自检：把 `scripts/gates/check-function-length.cjs` 当黑盒跑在临时工作区，验证它真能认出「超长函数」并阻断。
 * 为什么：文件行数有 R5 守着、**函数**没有 —— 2186 行的 `SettingsPageView` 一路合法，拆不拆没有任何机器信号。
 * ISSUE #570 第 7 项补齐另一半：无名块体（IIFE / 回调 / 闭包）同受约束 —— 否则「300 行塞进 IIFE」能绕过（`lifecycle.ts` 约 288 行 IIFE）。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineGateRepo, describe, type GateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-function-length.cjs",
  dirs: ["src"],
  /* 增量档（`--staged`）要读**暂存区**，所以工作区得是个真的 git 检出（#5821）。
   * 沙箱默认不起 git ⇒ 这里补上 `init` + 身份 + 禁签名，并提交一颗种子（让暂存区
   * 有东西可与 HEAD 比）。 */
  setup: (repo) => {
    repo.git("init", "-q", "-b", "master", ".");
    repo.git("config", "user.email", "gate@example.com");
    repo.git("config", "user.name", "gate");
    repo.git("config", "commit.gpgsign", "false");
    repo.write("seed.txt", "seed\n");
    repo.git("add", ".");
    repo.commit("chore: seed");
  },
});

/** 造一个函数体 `bodyLines` 行的模块。 */
function writeFunction(
  repo: GateRepo,
  rel: string,
  name: string,
  bodyLines: number,
  opts: { asConst?: boolean; async?: boolean } = {},
): string {
  const body = Array.from({ length: bodyLines }, (_, i) => `  const v${i} = ${i};`).join("\n");
  const kw = opts.async === true ? "export async function" : "export function";
  const decl =
    opts.asConst === true
      ? `export const ${name} = (x: number) => {`
      : `${kw} ${name}(x: number) {`;
  const src = `${decl}\n${body}\n  return x;\n}\n`;
  repo.write(rel, src);
  return src;
}

describe("check-function-length.cjs（函数长度门禁）", () => {
  test("小函数放行（硬闸不需要任何基线）", ({ repo }) => {
    writeFunction(repo, "src/a.ts", "short", 5);
    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("超过 300 行的函数 0 个");
  });

  test("硬闸阈值 300：299 行不进清单、300 行进清单（边界）", ({ repo }) => {
    writeFunction(repo, "src/edge299.ts", "edge299", 296); // 299 行
    writeFunction(repo, "src/edge300.ts", "edge300", 297); // 300 行
    const { output } = repo.run(["--report"]);
    expect(output).toContain("src/edge300.ts");
    expect(output).not.toContain("src/edge299.ts");
  });

  test("超阈值函数进拆分候选清单（--report 列名字与行号）", ({ repo }) => {
    writeFunction(repo, "src/big.ts", "huge", 450);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("src/big.ts:1");
    expect(output).toContain("huge");
    expect(output).toContain("453 行");
  });

  test("小函数不进清单（阈值防噪音）", ({ repo }) => {
    writeFunction(repo, "src/small.ts", "tiny", 20);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("[ok] 函数长度");
  });

  test("任何巨型函数都阻断（无「已登记的存量」这一档）", ({ repo }) => {
    writeFunction(repo, "src/ok.ts", "fine", 20);
    writeFunction(repo, "src/new.ts", "grew", 500);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("巨型函数");
    expect(output).toContain("src/new.ts");
  });

  test("同一文件里第二个巨型函数也阻断", ({ repo }) => {
    writeFunction(repo, "src/one.ts", "first", 450);
    const src = repo.read("src/one.ts");
    repo.write("src/one.ts", src + writeFunctionBody("second", 450));
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("src/one.ts");
  });

  /* 硬闸：没有基线、也没有 --update 通道 —— 巨型函数的存量已清零后，棘轮那两层
   * （基线文件 + 收紧）只剩开销，还留了一个「手改基线把新巨型函数登记成已知存量」
   * 的口子。这条钉住「退出通道真的没了」。 */
  test("硬闸：--update 不写任何基线文件", ({ repo }) => {
    writeFunction(repo, "src/big.ts", "huge", 450);
    repo.run(["--update"]);
    expect(existsSync(join(repo.dir, "scripts", ".function-length-baseline.json"))).toBe(false);
  });

  test("测试文件不扫（用例之间雷同、个别用例长是正常的）", ({ repo }) => {
    writeFunction(repo, "src/big.test.ts", "hugeCase", 500);
    const { code } = repo.run();
    expect(code).toBe(0);
  });

  /* 增量档（`--staged`，#5795）：本地默认档（D0）现在跑这一条，而它只判**这次改动
   * 的那几份文件** —— 函数长度是单文件内部的性质（全仓存量已清零），按文件收窄
   * 不漏判，却让每次提交只付 0.3s 上下（此前那一档扫全库 1.5s）。这一组钉住两件事：
   * ① 增量档仍能抓到这次改动里写长的函数；② 没碰扫描面时它跳过（而不是扫全库）。 */
  test("增量档（--staged）：只判这次暂存改动里的文件，长的那个照拦", ({ repo }) => {
    writeFunction(repo, "src/kept.ts", "fine", 20);
    repo.git("add", "src/kept.ts");
    writeFunction(repo, "src/grew.ts", "grew", 500);
    repo.git("add", "src/grew.ts");

    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(1);
    expect(output).toContain("src/grew.ts");
    expect(output).not.toContain("src/kept.ts");
  });

  test("增量档（--staged）：暂存面没碰扫描面就跳过（不扫全库）", ({ repo }) => {
    repo.write("docs/readme.md", "# 文档\n");
    repo.git("add", "docs/readme.md");

    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(0);
    expect(output).toContain("跳过");
  });

  test("增量档（--staged）：只判暂存面里的那几份，没被暂存的长文件不判", ({ repo }) => {
    writeFunction(repo, "src/unstaged.ts", "huge", 500);
    repo.write("src/touched.ts", "export const x = 1;\n");
    repo.git("add", "src/touched.ts");

    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(0);
    expect(output).toContain("本次改动的 1 个文件");
    expect(output).not.toContain("src/unstaged.ts");
  });

  test("字符串与模板里的括号不参与配对（否则函数尾会找错）", ({ repo }) => {
    const rel = "src/strings.ts";
    /* 每行都塞进不平衡的括号（放在字符串与模板里）—— 若脚本按字符流硬数
     * 括号，函数尾会找错，这个用例就会漏报。 */
    const body = Array.from(
      { length: 450 },
      (_, i) => `  const s${i} = "} { ) ( " + String(${i}) + ' ) }';`,
    ).join("\n");
    repo.write(rel, `export function braces(x: number) {\n${body}\n  return x;\n}\n`);
    const { output } = repo.run(["--report"]);
    // 括号在字符串里被忽略 → 仍应认出这个函数
    expect(output).toContain("src/strings.ts:1");
    expect(output).toContain("braces");
  });

  test("同文件里有小函数混着时，只报超阈值的那个", ({ repo }) => {
    const rel = "src/mixed.ts";
    repo.write(
      rel,
      `export function small(x: number) {\n  return x;\n}\n\n` +
        `export function bigFn(x: number) {\n${Array.from({ length: 450 }, (_, i) => `  const v${i} = ${i};`).join("\n")}\n  return x;\n}\n`,
    );
    const { output } = repo.run(["--report"]);
    expect(output).toContain("bigFn");
    expect(output).not.toContain("  small");
  });
});

describe("匿名块体（IIFE / 回调 / 闭包）同受约束（ISSUE #570 第 7 项）", () => {
  /** 造一个含「匿名块体」的模块：外层具名函数只占 `outerBody` 行，
   *  超长的那段挂在 `head` 打开的匿名块体里。 */
  function writeAnonymous(
    repo: GateRepo,
    rel: string,
    head: string,
    bodyLines: number,
    outerBody = 5,
  ): void {
    const body = Array.from({ length: bodyLines }, (_, i) => `    const v${i} = ${i};`).join("\n");
    const outer = Array.from({ length: outerBody }, (_, i) => `  const o${i} = ${i};`).join("\n");
    repo.write(
      rel,
      `export function outer(x: number) {\n${outer}\n${head}\n${body}\n  });\n  return x;\n}\n`,
    );
  }

  test("模块级 IIFE 超阈值 → 认出（否则「塞进 IIFE」= 绕过门禁）", ({ repo }) => {
    const rel = "src/mod-iife.ts";
    const body = Array.from({ length: 450 }, (_, i) => `  const v${i} = ${i};`).join("\n");
    repo.write(rel, `(() => {\n${body}\n})();\n`);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("src/mod-iife.ts:1");
    expect(output).toContain("(匿名块体)");
  });

  test("具名函数里的 IIFE 超阈值 → 外层与匿名两条都报", ({ repo }) => {
    writeAnonymous(repo, "src/inner-iife.ts", "  st.starting = (async () => {", 430);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("outer");
    expect(output).toContain("(匿名块体)");
  });

  test('回调体（`on("data", (d) => { … })`）超阈值 → 认出', ({ repo }) => {
    writeAnonymous(repo, "src/callback.ts", '  child.on("data", (d: string) => {', 430);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("(匿名块体)");
  });

  test("`cacheJson(k, ttl, async () => { … })` 这类闭包参数 → 认出", ({ repo }) => {
    writeAnonymous(
      repo,
      "src/closure-arg.ts",
      "  const p = cacheJson(k, 30_000, async () => {",
      430,
    );
    const { output } = repo.run(["--report"]);
    expect(output).toContain("(匿名块体)");
  });

  test("巨型匿名块体同样阻断（塞进 IIFE 不能绕过门禁）", ({ repo }) => {
    writeFunction(repo, "src/ok.ts", "fine", 20);
    writeAnonymous(repo, "src/grew.ts", "  queue(() => {", 450);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("src/grew.ts");
    expect(output).toContain("(匿名块体)");
  });

  test("大对象字面量不被误认成函数体（没有 `=>` / `function`）", ({ repo }) => {
    const rel = "src/object.ts";
    const body = Array.from({ length: 450 }, (_, i) => `  key${i}: ${i},`).join("\n");
    repo.write(rel, `export const CONFIG = {\n${body}\n};\n`);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("[ok] 函数长度");
  });

  test("注释与模板字符串里的 `() => {` 不算函数体", ({ repo }) => {
    const rel = "src/in-strings.ts";
    const lines = [
      "export function f(x: number) {",
      "  /* 注释里的 () => {  不该被认成函数体 */",
      "  const s = `模板里的 () => { 也不算`;",
      ...Array.from({ length: 450 }, (_, i) => `  const v${i} = ${i};`),
      "  return x;",
      "}",
    ];
    repo.write(rel, lines.join("\n"));
    const { output } = repo.run(["--report"]);
    // 只应报具名的 f 一条，没人被注释/字符串里那两处误导成匿名块体
    expect(output).toContain("  f");
    expect(output).not.toContain("(匿名块体)");
  });
});

describe("新代码目标值与存量函数增长棘轮（两把尺）", () => {
  /** 把当前工作树提交为基线（沙箱无 origin ⇒ 判据 resolveBaseRef 回落 HEAD）。 */
  function commitBase(repo: GateRepo): void {
    repo.git("add", "-A");
    repo.commit("chore: base");
  }

  test("新写的函数 201 行 → 阻断并点名（目标值 200）", ({ repo }) => {
    writeFunction(repo, "src/fresh.ts", "fresh", 198); // 声明 + 198 + return + } = 201 行
    repo.git("add", "src/fresh.ts");
    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(1);
    expect(output).toContain("新函数超目标值");
    expect(output).toContain("fresh");
    expect(output).toContain("201 行");
  });

  test("新写的函数 200 行整 → 放行（边界）", ({ repo }) => {
    writeFunction(repo, "src/edge.ts", "edge", 197); // 200 行
    repo.git("add", "src/edge.ts");
    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(0);
    expect(output).not.toContain("新函数超目标值");
  });

  test("基线 250 行的函数改到 251 行 → 增长棘轮阻断", ({ repo }) => {
    writeFunction(repo, "src/ratchet.ts", "legacy", 247); // 250 行
    commitBase(repo);
    writeFunction(repo, "src/ratchet.ts", "legacy", 248); // 251 行
    repo.git("add", "src/ratchet.ts");
    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(1);
    expect(output).toContain("函数增长棘轮");
    expect(output).toContain("基线 250 行");
    expect(output).toContain("当前 251 行");
  });

  test("没被改到的 250 行存量函数 → 不红（只判改动到的函数）", ({ repo }) => {
    writeFunction(repo, "src/untouched.ts", "oldBig", 247); // 250 行
    commitBase(repo);
    const src = repo.read("src/untouched.ts");
    repo.write("src/untouched.ts", `${src}\n// 配套改动不碰函数体\n`);
    repo.git("add", "src/untouched.ts");
    const { code, output } = repo.run(["--staged"]);
    expect(output).not.toContain("函数增长棘轮");
    expect(code).toBe(0);
  });
});

/** 追加用的第二段函数体（与 writeFunction 同形，不写文件）。 */
function writeFunctionBody(name: string, bodyLines: number): string {
  const body = Array.from({ length: bodyLines }, (_, i) => `  const w${i} = ${i};`).join("\n");
  return `\nexport function ${name}(x: number) {\n${body}\n  return x;\n}\n`;
}
