/**
 * oxfmt 格式判据的**点名面档**（`check-format.cjs --files <路径…>`）契约判据。
 *
 * 它补的是 `pnpm verify:changed --changed <名单>` 的那一格：显式名单档的 format
 * 早先**整档静默跳过**（仍以 `code: 0` 计入合计、整体退 0，看起来像「format 过了」），
 * 于是脏文件本地绿、到平台才红。现在这一档的面就是那份名单，判决实现与 `--changed`
 * 逐字同一份（同一个 `isChangedFaceFile` + `collectUnformattedFiles`），只换「面从哪来」。
 *
 * 为什么另起一份文件而不是塞进 `tests/check-format.test.ts`：那份 731 行 > R5 推荐规模
 * （500），收缩棘轮判「不得增长」（12 §12.6 R5），新用例只能落在新文件里。
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineGateRepo, describe, expectGateRan } from "./helpers/gate-repo";
import { vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** 真实仓里 oxfmt 的入口（沙箱用例通过 `COMFYAPP_OXFMT_ENTRY` 借给它）。 */
const OXFMT_ENTRY = join(
  dirname(createRequire(join(process.cwd(), "noop.js")).resolve("oxfmt/package.json")),
  "bin",
  "oxfmt",
);

const { test, expect } = defineGateRepo({
  script: "gates/check-format.cjs",
  dirs: ["src/lib"],
  env: { COMFYAPP_OXFMT_ENTRY: OXFMT_ENTRY },
});

/** 脏内容：多余空格 + 多余空行，oxfmt 一定会改它。 */
const DIRTY = "export const PROBE={a:1,\n\n\n  b:2};\n";
/** 干净形态。 */
const CLEAN = "export const PROBE = { a: 1, b: 2 };\n";

describe("oxfmt 格式判据 --files 点名面档", () => {
  /* 判据本体钉「点名面里有未过格式的文件 ⇒ 阻断」—— 这一格正是 ISSUE 现场：
   * 名单从 argv 来，判据必须真扫它，且失败时点名那份文件。 */
  test("点名面里有未过格式的文件 → 阻断，并指出是哪个文件", ({ repo }) => {
    repo.write("src/lib/fresh.ts", DIRTY);
    const r = repo.run(["--files", "src/lib/fresh.ts"]);
    expectGateRan(r);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
    expect(r.output).toContain("点名面");
  });

  /* 负控：判据不是「有 --files 就红」，面内干净时必须给绿。 */
  test("点名面的文件全干净 → 通过（真扫了才给绿）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("src/lib/fresh.ts", DIRTY);
    const r = repo.run(["--files", "src/lib/keep.ts"]);
    expectGateRan(r);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("[ok] oxfmt 格式");
  });

  /* 面外的脏文件不该被点名面这一档带进来（面是「点名的那批」，不是全库）。 */
  test("面外（不在 GLOBS）的点名文件不进判面，混着时报「未触及扫描面」", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    const only = repo.run(["--files", "docs/probe.txt"]);
    expectGateRan(only);
    expect(only.code).toBe(0);
    expect(only.output).toContain("未触及扫描面");
    const mixed = repo.run(["--files", "src/lib/keep.ts", "docs/fresh.txt"]);
    expectGateRan(mixed);
    expect(mixed.code, mixed.output).toBe(0);
  });

  /* 「没点名任何路径」= 判据没跑成，不是「未触及扫描面」：空清单若判绿，
   * 调用方传空名单就会被读成「format 过了」。 */
  test("--files 后面没给路径 → exit 2（不冒充「未触及扫描面」）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run(["--files"]);
    expectGateRan(r);
    expect(r.code, r.output).toBe(2);
    expect(r.output).toContain("没给任何路径");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  /* 删除项（工作区已无该文件）不进判面 —— 与 `--changed` 点名档同一口径，且要念出来。 */
  test("点名的文件是已删除的 ⇒ 不进判面，余下的照判", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run(["--files", "src/lib/keep.ts", "src/lib/gone.ts"]);
    expectGateRan(r);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("不进格式判面");
  });
});
