/**
 * 提交门槛自测：`scripts/gates/check-cn-lost-classes.cjs` 真会拦下「类串被 cn() 吃掉」
 * （规范 16 §16.2.3.3，ISSUE #6230）。
 *
 * 判据的对照面是**真的 `button.tsx` + 真的 `cn` 包**（两者都在临时仓库里放一份），
 * 不在这里抄一份基类 —— 抄了就会与基元漂开，而漂开的形态正是这条判据要抓的东西。
 *
 * 夹具只写 `fixture-*` 名字的视图（ISSUE #2830：写真实业务路径会被「按路径引用」档
 * 算成那些文件的消费方）。`button.tsx` 必须用真名真路径（判据自己按那个路径读），
 * 它的内容原样从本仓库拷。
 */
import { cpSync } from "node:fs";
import { join } from "node:path";

import { defineGateRepo, describe, type GateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-cn-lost-classes.cjs",
  dirs: ["src/components/fixture", "src/app"],
  copy: [
    /* 基元与它的实现都按相对路径读/解析，这里给沙箱一份**真源**。 */
    { from: "src/components/ui/button.tsx", to: "src/components/ui/button.tsx" },
    { from: "src/lib/utils.ts", to: "src/lib/utils.ts" },
    /* 剥注释走共享件（§12.18）：判据按仓库相对路径读它，沙箱里少这一份就答「判不了」。 */
    { from: "tests/helpers/strip-comments.ts", to: "tests/helpers/strip-comments.ts" },
  ],
  files: {
    /* `loadCn()` 要求 `src/lib/utils.ts` **原样转出** `cn` —— 拷真源正是这个形状。 */
    "package.json": '{"name":"fixture","private":true,"type":"module"}\n',
  },
});

/** 视图夹具：一个 `<Button variant="ghost" className="…">`。 */
const view = (className: string): string =>
  `export function V() {\n  return (\n    <Button variant="ghost" className="${className}">\n      ok\n    </Button>\n  );\n}\n`;

/** 跑一次判据（临时仓库里 `node_modules` 没有 cn —— 借宿主那份，见下）。 */
function run(repo: GateRepo, args: Array<string> = []) {
  return repo.run(args, { env: { NODE_PATH: join(process.cwd(), "node_modules") } });
}

/**
 * 判据要 `cn` 包：把宿主那一份**真装**进临时仓库（整目录拷，不是建空壳）。
 *
 * `installDep` 只建最小 `package.json`，那是给「声明了却解析不到」那一档用的 ——
 * 这里要的是**能真跑**的合并器，否则 `cn()` 一调就抛、判据会答「判不了」。
 */
function withCn(repo: GateRepo): void {
  const host = join(process.cwd(), "node_modules", "cn");
  cpSync(host, join(repo.dir, "node_modules", "cn"), { recursive: true, dereference: true });
}

describe("check-cn-lost-classes.cjs（提交门槛，规范 16 §16.2.3.3）", () => {
  test("调用处写的字号被同组档顶掉 ⇒ 阻断（ISSUE #6230 的现场）", ({ repo }) => {
    withCn(repo);
    /* `text-2xs` 与 `text-xs` 同组 —— 同一处写两个，后者赢、前者消失。 */
    repo.write("src/components/fixture/A.tsx", view("text-2xs text-xs px-2 py-1"));
    const { code, output } = run(repo);
    expect(output).toContain("text-2xs");
    expect(code).toBe(1);
  });

  test("同一处两个 padding 轴同组 ⇒ 阻断（自冲突）", ({ repo }) => {
    withCn(repo);
    repo.write("src/components/fixture/B.tsx", view("px-2 p-4 text-xs"));
    const { code, output } = run(repo);
    expect(code).toBe(1);
    expect(output).toContain("px-2");
  });

  test("每一族只有一个值时放行（没有同组冲突就没什么可吞）", ({ repo }) => {
    withCn(repo);
    repo.write(
      "src/components/fixture/C.tsx",
      view("text-ink-muted px-2 py-1 text-xs font-medium hover:bg-subtle"),
    );
    const { code, output } = run(repo);
    expect(code, output).toBe(0);
  });

  test("重要标记 ! 是显式覆盖，不进账", ({ repo }) => {
    withCn(repo);
    repo.write("src/components/fixture/D.tsx", view("text-2xs! text-xs"));
    const { code, output } = run(repo);
    expect(code, output).toBe(0);
  });

  test("无 cn 包时判不了 ⇒ 退 2（不冒充「没有丢类」）", ({ repo }) => {
    repo.write("src/components/fixture/E.tsx", view("text-2xs text-xs"));
    /* `NODE_PATH` 必须**清掉**：不设它时临时仓库旁边没有 `cn`，`loadCn()` 才真的
     * 解析不到 —— 设着它（别的用例都设）会从宿主捡来一份，「判不了」这一档永远测不到。 */
    const { code, output } = repo.run([], { env: { NODE_PATH: undefined } });
    expect(code, output).toBe(2);
    expect(output).toContain("判不了");
  });

  test("`--report` 只出清单，恒退 0", ({ repo }) => {
    withCn(repo);
    repo.write("src/components/fixture/F.tsx", view("text-2xs text-xs"));
    const { code, output } = run(repo, ["--report"]);
    expect(code, output).toBe(0);
    expect(output).toContain("text-2xs");
  });
});
