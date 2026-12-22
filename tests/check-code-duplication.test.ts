/**
 * 跨文件重复门禁自检：把 `scripts/gates/check-code-duplication.cjs` 当黑盒跑在临时工作区，验证它真拦下「同一份实现被复制成两份」。规范 §12.12。
 * 为什么：重复代码在 review 里最易放行 —— 单看每份都没毛病，并排比才看出（`api-channel.server.ts` 与 `server/workshop/api-channel.ts` 84% 相同；`test-usage` 两路由密钥解析各一份）。
 * 用子进程而非 import：pre-commit 以 `node scripts/xxx.cjs` 调用，脚本内部用 `process.cwd()` 定位扫描根；同一调用方式才等价于真实门禁。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineGateRepo, describe, type GateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-code-duplication.cjs",
  dirs: ["src"],
});

/** 造一个 `lines` 行的模块（每行都不同，避免被当成互相重复的样板）。 */
function writeModule(repo: GateRepo, rel: string, lines: number, prefix: string): void {
  const body = Array.from({ length: lines }, (_, i) => `const ${prefix}_${i} = ${i};`);
  repo.write(rel, `${body.join("\n")}\n`);
}

/** 把一份实现复制成「孪生」：**逐行相同**，只是换个文件名/头部注释 ——
 *  这正是历史上那两对孪生的形态（整段复制，注释里写着「复刻 xxx」）。 */
function writeTwin(repo: GateRepo, rel: string, source: string, header = "// twin\n"): void {
  repo.write(rel, header + repo.read(source));
}

describe("check-code-duplication.cjs（跨文件重复门禁）", () => {
  test("干净工作区（无孪生）放行（硬闸不需要任何基线）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "a");
    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("[ok] 跨文件重复块");
  });

  test("两份逐行相同的实现被识别为孪生对（--report 出清单）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    writeTwin(repo, "src/b.ts", "src/a.ts");
    const { output } = repo.run(["--report"]);
    expect(output).toContain("src/a.ts");
    expect(output).toContain("src/b.ts");
    // 改名后行文本一致 → 比例应是 100%
    expect(output).toContain("100.0%");
  });

  test("任何一对孪生都阻断（无「已登记的存量」这一档）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    writeTwin(repo, "src/b.ts", "src/a.ts");
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("跨文件孪生");
    expect(output).toContain("src/a.ts");
  });

  test("结构相似但逐行不同不报（阈值挡住误报）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    writeModule(repo, "src/b.ts", 80, "y"); // 行文本完全不同
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("（无）");
  });

  test("小文件不进比较（5 行的样板工具「全都一样」没有意义）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 10, "x");
    writeTwin(repo, "src/b.ts", "src/a.ts");
    const { output } = repo.run(["--report"]);
    expect(output).toContain("（无）");
  });

  test("测试文件不算重复源（用例之间大量雷同是正常的）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    writeTwin(repo, "src/a.test.ts", "src/a.ts");
    const { output } = repo.run(["--report"]);
    expect(output).toContain("（无）");
  });

  test("注释与缩进差异不算差异（归一化后仍判为孪生）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    // 同一份实现：加注释、改缩进、加空行
    const src = repo.read("src/a.ts");
    const decorated = src
      .split("\n")
      .map((l) => `// 说明\n  ${l}\n`)
      .join("");
    repo.write("src/b.ts", decorated);
    const { output } = repo.run(["--report"]);
    expect(output).toContain("100.0%");
  });

  /* ── `--candidates`：孪生阈值**够不到**那一档（ISSUE #5446 B）────────────────
   *
   * 要抓的形状是「同一件事被两处各写一份，而且写得还不太一样」—— 逐行重合落在
   * 35%~75% 之间。这一档**只出候选、恒退 0**：候选带天然带误报，定性归人
   * （与 `pnpm doc:stale-scan` 同一条纪律，§12.18 末句）。 */
  /* 真实的候选形态（实测照 `src/app/loading.tsx` ⇄ `src/app/workspace/loading.tsx`
   * 那一对：47% 逐行重合、69% 标识符重合）：**同一套词汇与骨架，排布换了**。
   * 这形状够不到硬闸的 75%，所以它是硬闸的盲区 —— 候选面必须看得见它。
   * 夹具行数不能压到 20 行以下：那是候选面的入场门槛（`CANDIDATE_MIN_LINES`）。 */
  const CANDIDATE_A = `import { TaskPanel } from "~/components/task/TaskPanel";

const TASK_QUEUED = "queued";
const TASK_RUNNING = "running";
const TASK_FAILED = "failed";
const TASK_PENDING = "pending";
const TASK_DONE = "done";

export default function TaskA({ taskId }) {
  return (
    <TaskPanel taskId={taskId}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <span className="text-muted-foreground text-xs">{TASK_QUEUED}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <div className="border-border-strong bg-panel-deep rounded-2xl border p-3">
          {TASK_RUNNING}
        </div>
      </div>
      {TASK_FAILED}
    </TaskPanel>
  );
}
`;
  const CANDIDATE_B = `import { TaskPanel } from "~/components/task/TaskPanel";

const TASK_QUEUED = "排队中";
const TASK_RUNNING = "进行中";
const TASK_FAILED = "失败";
const TASK_SUCCEEDED = "成功";
const TASK_SKIPPED = "跳过";

export default function TaskB({ taskId }) {
  return (
    <TaskPanel taskId={taskId}>
      <div className="bg-panel-deep flex min-h-0 flex-1 flex-col gap-3 rounded-2xl border p-3">
        <span className="text-muted-foreground text-xs">{TASK_RUNNING}</span>
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2 px-3">
        {TASK_QUEUED}
      </div>
      {TASK_FAILED}
      {TASK_SUCCEEDED}
      {TASK_SKIPPED}
    </TaskPanel>
  );
}
`;

  test("--candidates：同一套领域词、排布换了 ⇒ 进候选清单，但不判红", ({ repo }) => {
    repo.write("src/queue-a.tsx", CANDIDATE_A);
    repo.write("src/queue-b.tsx", CANDIDATE_B);
    const hard = repo.run([]);
    expect(hard.code).toBe(0); // 硬闸阈值够不到（<75%）：这一档正是它的盲区
    const soft = repo.run(["--candidates"]);
    expect(soft.code).toBe(0); // 候选档恒退 0
    expect(soft.output).toContain("src/queue-a.tsx");
    expect(soft.output).toContain("src/queue-b.tsx");
    expect(soft.output).toContain("标识符重合");
  });

  test("--candidates：零命中不报错、不判红（不是「没有候选」的反面证明）", ({ repo }) => {
    writeModule(repo, "src/a.ts", 30, "alpha");
    writeModule(repo, "src/b.ts", 30, "beta");
    const { code, output } = repo.run(["--candidates"]);
    expect(code).toBe(0);
    expect(output).toContain("（无）");
    expect(output).toContain("不判红");
  });

  test("--candidates：story 文件不进候选面（两份 story 结构相同不是「同一件事被重写」）", ({
    repo,
  }) => {
    const shared = ["CanvasShell", "StoryObj", "Meta", "Button", "title", "component"];
    const build = (mark: string) =>
      `${shared.map((id, i) => `const ${id}${mark}${i} = ${i};`).join("\n")}\n`;
    repo.write("src/x.stories.tsx", build("X"));
    repo.write("src/y.stories.tsx", build("Y"));
    const { output } = repo.run(["--candidates"]);
    expect(output).toContain("（无）");
  });

  test("--candidates 不进钩子的判红路径：两者同时在场时 --candidates 优先且不判红", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    writeTwin(repo, "src/b.ts", "src/a.ts");
    const both = repo.run(["--report", "--candidates"]);
    expect(both.code).toBe(0);
    expect(both.output).toContain("不判红");
  });

  /* 硬闸：没有基线、也没有 --update / --strict 通道 —— 孪生对的存量已清零后，
   * 棘轮那两层只剩开销，还留了一个「手改基线把新孪生对登记成已知存量」的口子。 */
  test("硬闸：--update 不写任何基线文件", ({ repo }) => {
    writeModule(repo, "src/a.ts", 80, "x");
    expect(repo.run(["--update"]).code).toBe(0);
    expect(existsSync(join(repo.dir, "scripts", ".code-duplication-baseline.json"))).toBe(false);
  });
});

/* ── 候选面的第二条排除：shadcn 原件之间的天然相似 ────────────────────────
 *
 * base-ui 版的 `dropdown-menu` / `context-menu` / `menubar` 本就是同一套 menu
 * 原语的三份官方封装、`hover-card` / `popover` / `tooltip` 同源 —— 它们互相像到
 * 45%~70% 是上游形态，不是「同一件事被写了两遍」。登记在
 * `scripts/gates/.ui-primitive-registry.json`（`ui/` 基元登记）的 `shadcn` 列里，
 * 候选清单按它排除这一族，好让真正的「两份协议实现」显眼。
 * 排除**只在候选面**、只在两边都是原件时生效：硬闸一字不动。 */
describe("check-code-duplication.cjs —— 候选面按基元登记排除 shadcn 原件对", () => {
  /** 造一件「shadcn 原件形状」的文件：共用骨架 + 各自那几行差异（落在候选带里）。 */
  function writePrimitive(repo: GateRepo, name: string, mark: string): void {
    const shared = [
      'import * as React from "react";',
      'import { cn } from "~/lib/utils";',
      'import { Menu as MenuPrimitive } from "@base-ui/react/menu";',
      "type MenuProps = React.ComponentProps<typeof MenuPrimitive.Item>;",
      "const MenuItem = (props: MenuProps) => {",
      '  return <MenuPrimitive.Item data-slot="menu-item" {...props} />;',
      "};",
      "const MenuGroup = (props: MenuProps) => {",
      '  return <MenuPrimitive.Group data-slot="menu-group" {...props} />;',
      "};",
      "const MenuSeparator = (props: MenuProps) => {",
      '  return <MenuPrimitive.Separator data-slot="menu-separator" {...props} />;',
      "};",
      "export const Menu = MenuItem;",
      "export const Group = MenuGroup;",
      "export const Separator = MenuSeparator;",
    ];
    /* 各自独有的那几行（10 行）—— 拉开到「像但不一样」的候选带（~60% 逐行可对应）。 */
    const own = Array.from(
      { length: 10 },
      (_, i) => `const ${name.replaceAll("-", "")}_${mark}_${String(i)} = ${String(i)};`,
    );
    repo.write(`src/components/ui/${name}.tsx`, `${[...shared, ...own].join("\n")}\n`);
  }

  function writeRegistry(repo: GateRepo, shadcn: Array<string>): void {
    repo.write(
      "scripts/gates/.ui-primitive-registry.json",
      JSON.stringify({ local: [], shadcn }, null, 2),
    );
  }

  test("两件都在 shadcn 登记里 ⇒ 不进候选清单（原件之间的相似不是重复债）", ({ repo }) => {
    writePrimitive(repo, "dropdown-menu", "A");
    writePrimitive(repo, "menubar", "B");
    writeRegistry(repo, ["dropdown-menu", "menubar"]);
    const { code, output } = repo.run(["--candidates"]);
    expect(code).toBe(0);
    expect(output).toContain("（无）");
  });

  test("只有一件在登记里（或都不在）⇒ 照旧报出来（业务件与原件长得像仍值得看一眼）", ({ repo }) => {
    writePrimitive(repo, "dropdown-menu", "A");
    writePrimitive(repo, "biz-picker", "B");
    writeRegistry(repo, ["dropdown-menu"]);
    const { code, output } = repo.run(["--candidates"]);
    expect(code).toBe(0);
    expect(output).toContain("src/components/ui/biz-picker.tsx");
    expect(output).toContain("src/components/ui/dropdown-menu.tsx");
  });

  test("登记文件读不到 ⇒ 不排除（退化回旧读数，不让 --candidates 崩）", ({ repo }) => {
    writePrimitive(repo, "dropdown-menu", "A");
    writePrimitive(repo, "menubar", "B");
    const { code, output } = repo.run(["--candidates"]);
    expect(code).toBe(0);
    expect(output).toContain("src/components/ui/menubar.tsx");
  });

  test("排除只在候选面生效：原件之间真成孪生（≥75%）照旧被硬闸拦下", ({ repo }) => {
    /* 两份逐行相同、各 70 行的原件（够硬闸的行数下限）—— 登记在册也照拦。 */
    const body = Array.from({ length: 70 }, (_, i) => `const m${String(i)} = ${String(i)};`).join(
      "\n",
    );
    repo.write("src/components/ui/dropdown-menu.tsx", `${body}\n`);
    repo.write("src/components/ui/menubar.tsx", `${body}\n`);
    writeRegistry(repo, ["dropdown-menu", "menubar"]);
    const { code, output } = repo.run([]);
    expect(code).toBe(1);
    expect(output).toContain("跨文件孪生");
  });
});
