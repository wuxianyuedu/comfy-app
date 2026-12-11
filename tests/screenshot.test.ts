import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  BLANK_PROBE_ATTEMPTS,
  DEFAULT_HEIGHT,
  DEFAULT_SETTLE_MS,
  DEFAULT_WIDTH,
  SCREENSHOT_DIR,
  clickSelector,
  envProblemHint,
  isMsysMangledRoute,
  main,
  normalizeRoute,
  outputPathFor,
  parseArgs,
  probeBlankState,
  settleBlankProbe,
  shouldDetachServer,
  renderViewNameRejection,
  slugForRoute,
  themeList,
  usage,
} from "../scripts/devtools/screenshot.mjs";
import { viewNameVerdict } from "../scripts/screenshot-view-routes.mjs";

/**
 * `scripts/devtools/screenshot.mjs` 的判据（ISSUE #3780）：截图这件事此前**没有入口** ——
 * 本仓的截图能力其实早就有（`@playwright/test` + chromium + e2e 那 20 多份 spec），
 * 缺的只是「把某一屏拍下来」这一格，于是每次 UI 改动都以「当前无可用的图形化运行与
 * 截图环境」收场。这条用例钉住入口的**形状**：参数怎么读、图落哪、主题怎么取。
 */
describe("screenshot 参数解析", () => {
  it("缺省：路由 /、明暗两态、1440×900、自己起应用", () => {
    const args = parseArgs([]);
    expect(args.route).toBe("/");
    expect(args.theme).toBe("both");
    expect(args.width).toBe(DEFAULT_WIDTH);
    expect(args.height).toBe(DEFAULT_HEIGHT);
    expect(args.fullPage).toBe(false);
    expect(args.settleMs).toBe(DEFAULT_SETTLE_MS);
    expect(args.startServer).toBe(true);
    expect(args.help).toBe(false);
  });

  it("路由是第一个裸参数；带值的旗标不吃掉它", () => {
    expect(parseArgs(["/settings"]).route).toBe("/settings");
    expect(parseArgs(["/settings", "--theme", "dark"]).route).toBe("/settings");
    expect(parseArgs(["--theme", "dark", "/settings"]).route).toBe("/settings");
    expect(parseArgs(["--width", "800", "/settings"]).route).toBe("/settings");
    expect(parseArgs(["--out", String.raw`D:\tmp\a.png`, "/settings"]).route).toBe("/settings");
    /* 旗标的**值**不是路由（这条错了就会把 "dark" 当成路由去截）。 */
    expect(parseArgs(["--theme", "dark"]).route).toBe("/");
    expect(parseArgs(["--settle", "500"]).route).toBe("/");
  });

  it("主题档位只认 light / dark / both，其余回落 both", () => {
    expect(parseArgs(["--theme", "light"]).theme).toBe("light");
    expect(parseArgs(["--theme", "dark"]).theme).toBe("dark");
    expect(parseArgs(["--theme", "both"]).theme).toBe("both");
    expect(parseArgs(["--theme", "DARK"]).theme).toBe("dark");
    expect(parseArgs(["--theme", "neon"]).theme).toBe("both");
  });

  it("--no-server 表示「应用已经在跑，别自己起」", () => {
    expect(parseArgs(["--no-server"]).startServer).toBe(false);
    expect(parseArgs([]).startServer).toBe(true);
  });

  it("非法尺寸回落缺省值（不静默变成 0 宽）", () => {
    expect(parseArgs(["--width", "0"]).width).toBe(DEFAULT_WIDTH);
    expect(parseArgs(["--width", "abc"]).width).toBe(DEFAULT_WIDTH);
    expect(parseArgs(["--width", "1200"]).width).toBe(1200);
  });

  it("--click 读成选择器，且它的值不吃掉路由（ISSUE #5867）", () => {
    expect(parseArgs([]).click).toBeNull();
    expect(parseArgs(["--click", "nav button"]).click).toBe("nav button");
    expect(parseArgs(["--click", "nav button", "/settings"]).route).toBe("/settings");
    expect(parseArgs(["/settings", "--click", "nav button"]).click).toBe("nav button");
  });

  it("--allow-blank 缺省关着（骨架图不许静默当成功，ISSUE #6470）", () => {
    expect(parseArgs([]).allowBlank).toBe(false);
    expect(parseArgs(["--allow-blank"]).allowBlank).toBe(true);
    /* 它不带值 ⇒ 不许吃掉后面的路由。 */
    expect(parseArgs(["--allow-blank", "/history"]).route).toBe("/history");
  });
});

describe("screenshot 落点与主题", () => {
  it("路由 → 文件名片段（/ → home）", () => {
    expect(slugForRoute("/")).toBe("home");
    expect(slugForRoute("/settings")).toBe("settings");
    expect(slugForRoute("/project/abc")).toBe("project-abc");
  });

  it("缺省落点：log/screenshots/<路由>-<主题>.png（log/ 不进库）", () => {
    const out = outputPathFor({ root: "/repo", route: "/settings", theme: "dark", out: null });
    expect(out).toBe(path.resolve("/repo", SCREENSHOT_DIR, "settings-dark.png"));
    expect(out).toContain(path.join("log", "screenshots"));
  });

  it("给了 --out 就用它（绝对路径原样、相对路径按仓库根解析）", () => {
    /* ⚠️ 绝对路径的判据是**平台相关**的（`path.isAbsolute`）⇒ 用当前平台的绝对路径
     * 来断言，别把 Windows 的盘符形态写死进用例 —— 那在 Linux runner 上必然红
     * （`D:\…` 在 POSIX 上不是绝对路径，会被解析成仓库根下的相对路径）。 */
    const absolute = path.resolve(path.sep, "tmp", "a.png");
    expect(outputPathFor({ root: "/repo", route: "/", theme: "light", out: absolute })).toBe(
      absolute,
    );
    expect(outputPathFor({ root: "/repo", route: "/", theme: "light", out: "out/a.png" })).toBe(
      path.resolve("/repo", "out/a.png"),
    );
  });

  it("both 的取法：先暗后亮（暗色是本仓默认档）", () => {
    expect(themeList("both")).toEqual(["dark", "light"]);
    expect(themeList("dark")).toEqual(["dark"]);
    expect(themeList("light")).toEqual(["light"]);
  });
});

describe("screenshot 帮助文本", () => {
  it("把入口、落点与上传命令写出来（下一位读者只靠这段就能用）", () => {
    const text = usage();
    expect(text).toContain("pnpm screenshot");
    expect(text).toContain("--theme");
    expect(text).toContain("--click");
    expect(text).toContain("cnb issues upload-image");
    /* --repo 必须显式在提示里：cli 的 --repo 缺省回落 CNB_REPO_SLUG，本检出通常
     * 没设它，缺了会报误导性的 Resource not found（ISSUE #4162）。 */
    expect(text).toContain("--repo moon-read/comfy-app-t3");
    expect(text).toContain("log/screenshots");
    /* 骨架态不许静默成功（#6470）：放行旗标得在帮助里能被找到，否则读者只会
     * 反复撞「这张图不算成功」却不知道出口在哪。 */
    expect(text).toContain("--allow-blank");
  });

  it("把两条一次性前置写进帮助（缺 .env / 缺浏览器二进制，ISSUE #6395）", () => {
    const text = usage();
    /* 干净容器里最先撞到的两道：`pnpm env:init` 与那件 headless shell 二进制。
     * 只写「去装浏览器」不够 —— 无头档走的不是 `chromium` 那一份（两个下载物）。 */
    expect(text).toContain("pnpm env:init");
    expect(text).toContain("pnpm exec playwright install chromium chromium-headless-shell");
    expect(text).toContain("chromium-headless-shell");
  });
});

describe("envProblemHint —— 起应用前先判 .env（ISSUE #6395）", () => {
  it("缺 .env 时给出可行动提示，且点名 pnpm env:init", () => {
    /* 判据复用 env-preflight（与 pnpm dev / 编排器同一份），这里只判「它被念出来了」。 */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shot-env-"));
    try {
      const hint = envProblemHint(dir, {});
      expect(hint).not.toBeNull();
      expect(hint).toContain("pnpm env:init");
      expect(hint).toContain(".env");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it(".env 齐全（三枚必填非空）时返回 null —— 不误报", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shot-env-"));
    try {
      fs.writeFileSync(
        path.join(dir, ".env"),
        [
          `BETTER_AUTH_SECRET=${"a".repeat(64)}`,
          "BETTER_AUTH_GITHUB_CLIENT_ID=placeholder",
          "BETTER_AUTH_GITHUB_CLIENT_SECRET=placeholder",
          "",
        ].join("\n"),
        "utf8",
      );
      expect(envProblemHint(dir, {})).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("normalizeRoute —— Git Bash 的 MSYS 路径转换恢复（ISSUE #4161）", () => {
  it("被转换的形状（盘符冒号开头）从 MSYS 安装根标记后恢复", () => {
    expect(normalizeRoute("D:/Program Files/Git/settings")).toBe("/settings");
    expect(normalizeRoute("C:/Git/settings")).toBe("/settings");
    expect(normalizeRoute("D:/PortableGit/settings")).toBe("/settings");
    /* 用户路由恰好以 /git 开头：first-match 落在安装根上，仍完整恢复。 */
    expect(normalizeRoute("D:/Program Files/Git/git/settings")).toBe("/git/settings");
  });

  it("用户只传了「/」被翻成安装根 → 缺省路由", () => {
    expect(normalizeRoute("D:/Program Files/Git")).toBe("/");
    expect(normalizeRoute("C:/Git")).toBe("/");
  });

  it("恢复不了的改写保持原样（run() 据此给指向 MSYS_NO_PATHCONV 的报错）", () => {
    expect(normalizeRoute("D:/tools/msys64/settings")).toBe("D:/tools/msys64/settings");
    expect(isMsysMangledRoute("D:/tools/msys64/settings")).toBe(true);
  });

  it("缺斜杠 / 双斜杠 / 空值 / 正常路由", () => {
    expect(normalizeRoute("settings")).toBe("/settings");
    expect(normalizeRoute("//settings")).toBe("/settings");
    expect(normalizeRoute("/settings")).toBe("/settings");
    expect(normalizeRoute("")).toBe("/");
    expect(normalizeRoute("/")).toBe("/");
    expect(isMsysMangledRoute("/settings")).toBe(false);
  });

  it("parseArgs 的路由出口经过同一份归一化", () => {
    expect(parseArgs(["D:/Program Files/Git/settings"]).route).toBe("/settings");
    expect(parseArgs(["settings"]).route).toBe("/settings");
    expect(parseArgs(["//settings"]).route).toBe("/settings");
  });
});

/**
 * #4816：截图收尾只杀单进程、留 next dev 孤儿的那条链。核心修复在「起应用时自建进程组」——
 * POSIX 上不 detached 的话，dev.mjs 与截图脚本同组，`killProcessTree` 的防自杀判据会拒绝走
 * 组路径、退化成单杀 leader，子进程成孤儿占端口，下次截图「复用」到僵尸应用卡 120s 超时。
 */
describe("startDevServer —— 起应用自建进程组（ISSUE #4816）", () => {
  it("POSIX 自建进程组、Windows 不建（detached 是整树回收的前提）", () => {
    // 平台作为形参传入，两侧都测得到（真机只跑一半判据的老问题在这里收掉）。
    expect(shouldDetachServer("linux")).toBe(true);
    expect(shouldDetachServer("darwin")).toBe(true);
    expect(shouldDetachServer("freebsd")).toBe(true);
    expect(shouldDetachServer("win32")).toBe(false);
  });
});

/** #5867：sidebar view 不是路由 —— 点击走 locator().first()，容纳同名多项。 */
describe("clickSelector —— 点击后再截（ISSUE #5867）", () => {
  it("按 selector 取第一项并点击", async () => {
    let clicked = false;
    const page = {
      locator: (selector: string) => {
        expect(selector).toBe("nav button");
        return {
          first: () => ({
            click: async () => {
              clicked = true;
              await Promise.resolve();
            },
          }),
        };
      },
    };
    await clickSelector(page, "nav button");
    expect(clicked).toBe(true);
  });
});

/** #6470：拍到的到底是不是真界面 —— 判据在 `screenshot-diagnostics.mjs`，这里判「接线」。 */
describe("probeBlankState —— 从页面取骨架读数（ISSUE #6470）", () => {
  /** 只换掉 `page.evaluate` 的读数面，判据仍是真身（`blankVerdict`）。 */
  const fakePage = (reading: unknown) => ({
    evaluate: () => Promise.resolve(reading),
  });

  it("骨架标记还在场 ⇒ 判为骨架（不许报 ✓）", async () => {
    const verdict = await probeBlankState(fakePage({ skeletons: 3, textLength: 88 }));
    expect(verdict.blank).toBe(true);
    expect(verdict.reason).toContain("骨架");
  });

  it("正常页面判为真界面（不误杀）", async () => {
    const verdict = await probeBlankState(fakePage({ skeletons: 0, textLength: 300 }));
    expect(verdict.blank).toBe(false);
  });

  it("骨架只是「还没渲完」时有上限地再看几次，别把冷编译的第一趟判死", async () => {
    /* 本机实测：`/settings` 明暗两态连拍时，第一趟（冷编译）真拍到了 52 个骨架，
     * 第二趟同一页就渲完了。所以骨架态要多看几次，只有「等也等不动」才算卡住。 */
    const readings = [
      { skeletons: 52, textLength: 40 },
      { skeletons: 8, textLength: 200 },
      { skeletons: 0, textLength: 900 },
    ];
    let calls = 0;
    const page = {
      evaluate: () => {
        const reading = readings[Math.min(calls, readings.length - 1)];
        calls += 1;
        return Promise.resolve(reading);
      },
    };
    const verdict = await settleBlankProbe(page, 0);
    expect(verdict.blank).toBe(false);
    expect(calls).toBe(3);
  });

  it("一直停在骨架 ⇒ 仍然判为骨架（#6467 的永远转圈）", async () => {
    let calls = 0;
    const page = {
      evaluate: () => {
        calls += 1;
        return Promise.resolve({ skeletons: 52, textLength: 40 });
      },
    };
    const verdict = await settleBlankProbe(page, 0);
    expect(verdict.blank).toBe(true);
    expect(calls).toBe(BLANK_PROBE_ATTEMPTS);
  });
});

/** #6394：侧栏 view 名不是路由 —— 拒绝并念出可复跑的形状，不静默拍一张 404。 */
describe("viewNameVerdict 接线 —— 起应用之前就拒绝（ISSUE #6394）", () => {
  it("main 对已知 view 名退 2，且不碰浏览器 / 不起应用", async () => {
    /* 只换掉「哪条路由算 view 名」的判定面没有意义 —— 这里判的是**接线**：
     * main 在 resolveAppPort / 浏览器预检之前就返回，所以哪怕本机没装 chromium
     * 也拿得到这个退出码（那两条路一走就会是另一条报错）。 */
    expect(await main({ argv: ["works"] })).toBe(2);
    expect(await main({ argv: ["history"] })).toBe(2);
  }, 20_000);

  it("真路由不被这一格拦下", () => {
    /* /settings 是路由：本机没浏览器时它会死在预检（同样退 2），但不该出现
     * 「这是侧栏 view 名」的拒绝文案 —— 判据放在 viewNameVerdict 上。 */
    expect(viewNameVerdict("/settings")).toBeNull();
    expect(viewNameVerdict("/workspace")).toBeNull();
  });

  it("拒绝文案给出可直接抄的命令（路由 + 点击选择器）", () => {
    const verdict = viewNameVerdict("/works");
    expect(verdict).not.toBeNull();
    const text = renderViewNameRejection({ verdict: verdict!, args: parseArgs(["works"]) });
    expect(text).toContain("pnpm screenshot /workspace --click \"button:has-text('项目')\"");
    expect(text).toContain("不是应用内路由");
  });

  it("已带 --click 时点出「先到 /workspace 再跑」", () => {
    const verdict = viewNameVerdict("history");
    const text = renderViewNameRejection({
      verdict: verdict!,
      args: parseArgs(["history", "--click", "button:has-text('历史')"]),
    });
    expect(text).toContain("--click");
  });

  it("help 里点明 view 名不是路由，并给形状", () => {
    const text = usage();
    expect(text).toContain("不是侧栏 view 名");
    expect(text).toContain("button:has-text");
  });
});
