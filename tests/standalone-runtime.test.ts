/**
 * 桌包 standalone 形态的判据（P3 §5 · ISSUE #1216，3-E2a）。每条都来自一次真跑，而失败表现**都是同一个**：双击后停在启动页，或页面 200 而接口全 500。桌包链路既不在 pre-commit 也不在 CI，构建期一片绿是常态 ⇒ 判据须落在「跑得到、改回去就红」。
 * 形态层（永远跑）：顶层白名单默认拒绝、私有输入剔除、运行期 env 装配、首启建表，以及装配/打包配置/产物层检查三者同形。入口层：用**桩 server** 在临时目录真起一次入口（不起真 Next），验 boot 行/建表/退出码透传/缺件大声失败（「文件名里的冒号」只有真跑才暴露）。
 * 真 Next 那一跑（`/`、`/workspace`、`/api/health`）不在这里：它要全量构建，构建期等价物是 `scripts/build-desktop.mjs` §载荷实体化 的三条模块解析断言。
 */
import { DatabaseSync } from "node:sqlite";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MODE_CONTRACTS_REL_PATH } from "../src/lib/workshop/mode-contract-write-path";

import { symlinkDir } from "./helpers/symlink-dir";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

/**
 * 被测的两个模块是纯 Node 宿主模块（§18.4 第三类：既不加 `server-only` 也不是
 * `.server.ts`）。用**字面量说明符**动态 import：TS 沿 import 图拿到 .mjs 的推断
 * 导出类型（JSDoc），不再需要 `as Promise<T>` 断言收型（B5 清账）。消费成员的
 * 形状由下面的用例自己证——模块改签名时用例会红，而不是静默变宽。
 */
const loadStatic = () => import("../scripts/standalone-private-inputs.mjs");
const loadEnv = () => import("../scripts/launcher-core/standalone-runtime-env.mjs");

/** 只含结构的最小 DDL（真实 DDL 由 §首启建表 每轮构建现生成）。 */
const FIXTURE_DDL = [
  "CREATE TABLE IF NOT EXISTS `probe_a` (`id` text PRIMARY KEY NOT NULL);",
  "CREATE TABLE IF NOT EXISTS `probe_b` (`id` text PRIMARY KEY NOT NULL);",
].join("\n");

/**
 * 运行期脚本的注册表（同一份清单也喂给 §10.2 与产物层检查）。桩载荷照它拷，于是
 * 「入口的 import 闭包里漏登记一条」会以 ERR_MODULE_NOT_FOUND 的形式红在这里，
 * 而不是等到桌包双击。
 */
const registry = await loadStatic();

let workdir = "";
beforeEach(() => {
  workdir = mkdtempSync(path.join(tmpdir(), "standalone-payload-"));
});
afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

describe("桌包载荷的顶层白名单（默认拒绝）", () => {
  it("Next 运行必需件放行，开发期内容与大目录拒绝", async () => {
    const { isStaticPathAllowed } = await loadStatic();
    for (const allow of [
      "server.js",
      "package.json",
      ".next",
      ".next/server",
      "node_modules",
      "public",
      "scripts",
      "splash.html",
      "index.html",
      "schema.sql",
    ]) {
      expect(isStaticPathAllowed(allow), allow).toBe(true);
    }
    // 这一组都是实测躺在 .next/standalone 里的：黑名单永远追不完，所以判据是默认拒绝。
    for (const deny of [
      "changelog.d",
      "docs",
      "tests",
      "e2e",
      "tools",
      "log",
      "temp",
      "run",
      "coverage",
      "data",
      "python-venv",
      "src-tauri",
      "Comfy APP.lnk",
      "next.config.js",
      "postcss.config.js",
      "build-launcher",
    ]) {
      expect(isStaticPathAllowed(deny), deny).toBe(false);
    }
  });

  it("src 只按逐文件清单放行（祖先放行到叶子，兄弟一律拒绝）", async () => {
    const { isStaticPathAllowed, RUNTIME_SRC } = await loadStatic();
    expect(RUNTIME_SRC).toContain("lib/process/kill-process-tree.ts");
    expect(isStaticPathAllowed("src")).toBe(true);
    expect(isStaticPathAllowed("src/lib")).toBe(true);
    expect(isStaticPathAllowed("src/lib/process/kill-process-tree.ts")).toBe(true);
    expect(isStaticPathAllowed("src/lib/comfyui/host-runtime.ts")).toBe(false);
    expect(isStaticPathAllowed("src/server/db.ts")).toBe(false);
  });

  it("随包脚本 import 的那几份 TS 必须都在清单里（漏登记 = 桌包脚本加载即断）", () => {
    // 入口面是 `RUNTIME_SCRIPTS` **全部** `.mjs`，不是「记得列进来的那几个」：上一版只列 3 份，第 4 份随包
    // 脚本 import 新 `src/*.ts` 时这条用例一字不说（ISSUE #2158 第 7 条）。实测入口可达 `src/` 61 个，58 个
    // 在 `PREBUNDLED_SRC_ROOTS` 闭包内，**净 3 个 = 本清单**；载荷里的 src/ 默认拒绝，故清单与说明符必须
    // **逐字相等**（多了也是错），相对深度 `../` 与 `../../` 都要认。**链要跟着走**（ISSUE #1961）：只数直接
    // import 会漏掉传递依赖，逐文件放行是「一个都不能少」—— 漏了即整个编排器加载 `ERR_MODULE_NOT_FOUND`。
    /** 整行注释先剥掉：JSDoc 里点名的路径不是运行期依赖（与
     *  `tests/dist-artifact-hygiene.test.ts` 那条 `scripts/` 闭包判据同一口径）。 */
    const stripCommentLines = (src: string): string =>
      src
        .split("\n")
        .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
        .join("\n");
    /** 说明符 → 相对 `src/` 的路径（不含 `.ts`，落在 `src/` 之外返回 null）。 */
    const toSrcRel = (spec: string, fromFile: string): string | null => {
      const rel = path
        .relative(path.join(ROOT, "src"), path.resolve(path.dirname(fromFile), spec))
        .split(path.sep)
        .join("/");
      if (rel === "" || rel.startsWith("..")) {
        return null;
      }
      return rel.replace(/\.ts$/, "");
    };
    /** 一份 TS 里 `./x.ts` / `./x` 两种写法都要认（本仓 TS 侧惯例是省略扩展名，
     *  而 `.mjs` 侧必须带 —— 那正是 `platform.ts` 被拆出来的理由）。 */
    const relativeSpecifiers = (abs: string): Array<string> => {
      const code = stripCommentLines(readFileSync(abs, "utf8"));
      return [...code.matchAll(/from "(?<specifier>\.[^"]+)"/g)]
        .map((m) => m.groups?.specifier)
        .filter((spec): spec is string => typeof spec === "string");
    };
    /** 从几个 `src/` 根出发，顺着它们自己的 import 走到底。 */
    const closureFrom = (seeds: Array<string>): Set<string> => {
      const seen = new Set(seeds);
      const queue = [...seeds];
      while (queue.length > 0) {
        const rel = queue.shift();
        if (rel === undefined) {
          break;
        }
        const abs = path.join(ROOT, "src", `${rel}.ts`);
        if (!existsSync(abs)) {
          continue;
        }
        for (const spec of relativeSpecifiers(abs)) {
          const next = toSrcRel(spec, abs);
          if (next !== null && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      return seen;
    };

    const entries = registry.RUNTIME_SCRIPTS.filter((name) => name.endsWith(".mjs"))
      .map((name) => path.join(ROOT, "scripts", name))
      .filter((abs) => existsSync(abs));
    /* 入口侧按「文件里出现 `../src/…` 的字符串」收，是因为回收链那两处是**常量中转**
     * 的动态 import（`const specifier = "../src/lib/process/kill-process-tree.ts"`，
     * 见 `scripts/reap-process.mjs` 文件头）—— 只认 `from "…"` 会把整条链漏掉。 */
    const seeds: Array<string> = [];
    for (const abs of entries) {
      const code = stripCommentLines(readFileSync(abs, "utf8"));
      for (const m of code.matchAll(/"(?<specifier>(?:\.\.\/)+src\/[^"]+)"/g)) {
        const spec = m.groups?.specifier;
        const rel = spec === undefined ? null : toSrcRel(spec, abs);
        if (rel !== null && !seeds.includes(rel)) {
          seeds.push(rel);
        }
      }
    }
    const reachable = closureFrom(seeds);
    const prebundled = closureFrom(
      registry.PREBUNDLED_SRC_ROOTS.map((r) => r.replace(/\.ts$/, "")),
    );
    /* 两条反退化：入口面或排除面自己空掉时，下面那条「相等」会静默变成
     * 「什么都没漏」—— 而这类清单判据最危险的失效形态正是那一种。 */
    expect(entries.length).toBeGreaterThan(10);
    expect(prebundled.size).toBeGreaterThan(10);
    /* 走链时剥过 `.ts`（为了把 `./x.ts` 与 `./x` 两种写法归一），这里要把它还回来：
     * `RUNTIME_SRC` 的条目形态带扩展名。 */
    const specifiers = [...reachable]
      .filter((rel) => !prebundled.has(rel))
      .map((rel) => `${rel}.ts`)
      .sort();
    expect(specifiers.length).toBeGreaterThan(0);
    expect([...registry.RUNTIME_SRC].sort()).toEqual(specifiers);
  });

  it("落盘兜底真的剪得动（不只是 filter 里一句判断）", async () => {
    const { pruneStaticToAllowList } = await loadStatic();
    mkdirSync(path.join(workdir, "src/lib/comfyui"), { recursive: true });
    mkdirSync(path.join(workdir, "src/lib/process"), { recursive: true });
    mkdirSync(path.join(workdir, "changelog.d"), { recursive: true });
    writeFileSync(path.join(workdir, "server.js"), "//", "utf8");
    writeFileSync(path.join(workdir, "src/lib/comfyui/x.ts"), "x", "utf8");
    writeFileSync(path.join(workdir, "src/lib/process/kill-process-tree.ts"), "k", "utf8");
    writeFileSync(path.join(workdir, "changelog.d/1.md"), "m", "utf8");
    const removed = pruneStaticToAllowList(workdir);
    expect(removed).toContain("changelog.d");
    expect(existsSync(path.join(workdir, "changelog.d"))).toBe(false);
    expect(existsSync(path.join(workdir, "src/lib/comfyui"))).toBe(false);
    expect(existsSync(path.join(workdir, "src/lib/process/kill-process-tree.ts"))).toBe(true);
    expect(existsSync(path.join(workdir, "server.js"))).toBe(true);
  });
});

describe("开发机私有输入：data 下的密钥与设置不许随包", () => {
  it("PRIVATE_INPUTS 覆盖那两份，且真的被删掉", async () => {
    const { PRIVATE_INPUTS, stripPrivateInputs } = await loadStatic();
    expect(PRIVATE_INPUTS).toContain("data/llm-secret.key");
    expect(PRIVATE_INPUTS).toContain("data/app-settings.json");
    // 首启写进载荷根的会话密钥：重装后直接 bundle（不重装配）也会一起带出去。
    expect(PRIVATE_INPUTS).toContain("data/runtime-secret.json");
    mkdirSync(path.join(workdir, "data"), { recursive: true });
    writeFileSync(path.join(workdir, "data/llm-secret.key"), "SECRET-ISH", "utf8");
    writeFileSync(path.join(workdir, ".env"), "A=1", "utf8");
    const removed = stripPrivateInputs(workdir);
    expect(removed).toContain("data/llm-secret.key");
    expect(removed).toContain(".env");
    expect(existsSync(path.join(workdir, "data/llm-secret.key"))).toBe(false);
  });
});

/**
 * `data/` 下的**本机覆盖**不许随包（ISSUE #3646）。
 *
 * 这一族与上面那份「密钥与整机设置」走同一道减法，但性质不同：它们大多不是凭据，
 * 而是「造这个包的那台机器上改过的那点配置」。随包出去的表现不是「泄漏」，而是
 * **所有用户都拿到造包者的口径**（模式契约 / 侧栏页签行为），或者拿到造包者的
 * 上游 key。
 *
 * 判据是「名单里逐个点名」与「真删一次」两件都要成立：只断言名单里有那份名字，
 * 断言的只是清单文本；真删一次才是「产物里没有它」。
 */
describe("本机覆盖：data/ 下的配置不许随包（ISSUE #3646）", () => {
  it("模式契约的本机覆盖登记进名单，且真的被删掉", async () => {
    const { PRIVATE_INPUTS, stripPrivateInputs } = await loadStatic();
    // 名单里的名字必须与**写入方自己的路径常量**逐字相同（常量在
    // `src/lib/workshop/mode-contract-write-path.ts`，是落盘路径的唯一出处）：
    // 登记名与落盘名漂了 ⇒ 减法侧删的是另一份文件，而泄漏照旧、没人看见。
    expect(PRIVATE_INPUTS).toContain(MODE_CONTRACTS_REL_PATH);
    mkdirSync(path.join(workdir, "data"), { recursive: true });
    writeFileSync(path.join(workdir, MODE_CONTRACTS_REL_PATH), "[]", "utf8");
    const removed = stripPrivateInputs(workdir);
    expect(removed).toContain(MODE_CONTRACTS_REL_PATH);
    expect(existsSync(path.join(workdir, MODE_CONTRACTS_REL_PATH))).toBe(false);
  });

  it("同族其余各项（上游 apiKey / ComfyUI 通道配置 / 三处目录）也在名单里，且真被删掉", async () => {
    const { PRIVATE_INPUTS, stripPrivateInputs } = await loadStatic();
    // 文件的写入方：`src/lib/workshop/api-channel.server.ts` 与 MCP 侧
    // `src/server/workshop/api-channel.ts`（两者共用 `api-channel-core.ts` 的
    // `WORKSHOP_API_SETTINGS_FILE`）、以及 `src/server/workshop/comfyui.ts` 的
    // `SETTINGS_FILE`。前者含上游 apiKey —— 随包出去 = 造包者的 key 落到每个用户手里。
    const files = ["data/workshop-api-settings.json", "data/workshop-comfy-settings.json"];
    // 目录的写入方：`scripts/db/db-backup-core.mjs`（**这台机器的整库快照**）、
    // `src/server/workshop/comfyui.ts`（通道产物）、`src/server/workshop/final-compose.ts`
    // （合成产物）。它们装不进「逐文件」那一层，只能按目录点名 ⇒ 减法的删除动作
    // 必须能删目录（否则 `rmSync` 撞上目录会抛 `ERR_FS_EISDIR`，构建当场崩）。
    const dirs = ["data/backups", "data/workshop-outputs", "data/workshop-compositions"];
    mkdirSync(path.join(workdir, "data"), { recursive: true });
    for (const rel of files) {
      expect(PRIVATE_INPUTS, `剔除清单缺少 ${rel}`).toContain(rel);
      writeFileSync(path.join(workdir, rel), "{}", "utf8");
    }
    for (const rel of dirs) {
      expect(PRIVATE_INPUTS, `剔除清单缺少 ${rel}`).toContain(rel);
      mkdirSync(path.join(workdir, rel), { recursive: true });
      writeFileSync(path.join(workdir, rel, "inside.txt"), "本机的东西", "utf8");
    }
    const removed = stripPrivateInputs(workdir);
    for (const rel of [...files, ...dirs]) {
      expect(removed).toContain(rel);
      expect(existsSync(path.join(workdir, rel))).toBe(false);
    }
  });

  /**
   * **不顺着符号链接删**：产物里的 `data/` 万一是链接（tracing 今天复制的是真实目录，
   * 但「换了复制方式」就未必），顺着递归删会**删掉开发机上的那一份** —— 开发机的
   * `data/backups/` 里躺着整库快照，而被删的是产物。这是最贵的一类事故。
   *
   * 判据落在**行为**上（真摆一个链接、真删一次、真看目标还在不在），不是源码里有没有
   * 那句判断 —— 结构断言会在换写法时无谓变红，也会在检查真被删掉时变成无谓的绿。
   */
  it("产物里的 data/ 是链接时不跟着删（不损坏开发机那一份）", async () => {
    const { stripPrivateInputs } = await loadStatic();
    const store = mkdtempSync(path.join(tmpdir(), "comfyapp-store-data-"));
    const prod = mkdtempSync(path.join(tmpdir(), "comfyapp-prod-data-"));
    try {
      // 开发机那一份：`data/` 里有密钥与备份快照
      mkdirSync(path.join(store, "data", "backups"), { recursive: true });
      writeFileSync(path.join(store, "data", "llm-secret.key"), "SECRET-ISH", "utf8");
      writeFileSync(path.join(store, "data", "backups", "db-backup-x.sqlite"), "快照", "utf8");
      // 产物那一份：`data/` 是个链接，指向开发机那份
      symlinkDir(path.join(store, "data"), path.join(prod, "data"));

      const removed = stripPrivateInputs(prod);

      // 链接后面的东西一个都不许动（这是这一条的全部内容）
      expect(existsSync(path.join(store, "data", "llm-secret.key"))).toBe(true);
      expect(existsSync(path.join(store, "data", "backups", "db-backup-x.sqlite"))).toBe(true);
      // 减法也没把「链接本身」当成产物内容删掉（叶子是链接时删链接是安全的，但这一格
      // 认的是「父段是链接 ⇒ 整项跳过」）
      expect(removed).toEqual([]);
    } finally {
      rmSync(store, { recursive: true, force: true });
      rmSync(prod, { recursive: true, force: true });
    }
  });
});

describe("入口的运行期环境装配（分发产物不含 .env）", () => {
  it("少 PORT / 坏 PORT 都大声失败：缺省端口等于让 server 与壳各认一个", async () => {
    const { buildStandaloneRuntimeEnv } = await loadEnv();
    expect(() => buildStandaloneRuntimeEnv({ appRoot: workdir, port: Number.NaN })).toThrow(/PORT/);
    expect(() => buildStandaloneRuntimeEnv({ appRoot: workdir, port: 0 })).toThrow(/PORT/);
  });

  it("必填项逐个给值，数据库是绝对路径，回环是 127.0.0.1", async () => {
    const { buildStandaloneRuntimeEnv } = await loadEnv();
    const env = buildStandaloneRuntimeEnv({ appRoot: workdir, port: 4123 });
    for (const key of [
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_GITHUB_CLIENT_ID",
      "BETTER_AUTH_GITHUB_CLIENT_SECRET",
      "BETTER_AUTH_URL",
      "DATABASE_URL",
      "PORT",
      "HOSTNAME",
      "SKIP_ENV_VALIDATION",
      "COMFY_APP_DATA_DIR",
    ]) {
      expect(typeof env[key], key).toBe("string");
      expect(String(env[key]).length, key).toBeGreaterThan(0);
    }
    expect(env.DATABASE_URL).toBe(`file:${path.join(workdir, "db.sqlite")}`);
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.BETTER_AUTH_URL).toBe("http://127.0.0.1:4123");
  });

  it("NODE_ENV 必须是 production，并且盖掉继承来的 development", async () => {
    const { buildStandaloneRuntimeEnv } = await loadEnv();
    // 载荷**就是**生产构建（Next 的 standalone `server.js` 自己会设这一项），但宿主
    // 是独立进程、不经过 server.js。留在 development 的后果实测过：`src/lib/core/logger.ts`
    // 会选 pino-pretty 的 worker transport，而那是 devDependency、不在载荷里，宿主在
    // 模块加载阶段就 `unable to determine transport target for "pino-pretty"` 退出 1。
    const env = buildStandaloneRuntimeEnv({
      appRoot: workdir,
      port: 4127,
      env: { NODE_ENV: "development" },
    });
    expect(env.NODE_ENV).toBe("production");
  });

  it("BETTER_AUTH_SECRET 跨调用稳定（变了等于把用户登出）", async () => {
    const { buildStandaloneRuntimeEnv, AUTH_SECRET_FILE_REL } = await loadEnv();
    const first = String(
      buildStandaloneRuntimeEnv({ appRoot: workdir, port: 4124 }).BETTER_AUTH_SECRET,
    );
    const again = String(
      buildStandaloneRuntimeEnv({ appRoot: workdir, port: 4124 }).BETTER_AUTH_SECRET,
    );
    expect(again).toBe(first);
    expect(first.length).toBeGreaterThanOrEqual(32);
    expect(existsSync(path.join(workdir, AUTH_SECRET_FILE_REL))).toBe(true);
  });

  it("密钥文件坏掉时报错，不悄悄换一把", async () => {
    const { readOrCreateAuthSecret } = await loadEnv();
    mkdirSync(path.join(workdir, "data"), { recursive: true });
    writeFileSync(path.join(workdir, "data/runtime-secret.json"), "{ not json", "utf8");
    expect(() => readOrCreateAuthSecret(workdir)).toThrow(/not valid JSON/);
    writeFileSync(
      path.join(workdir, "data/runtime-secret.json"),
      JSON.stringify({ betterAuthSecret: "abc" }),
      "utf8",
    );
    expect(() => readOrCreateAuthSecret(workdir)).toThrow(/too short/);
  });

  it("OAuth 占位值只有一份定义（两份字面量迟早分叉，且两侧都能起来 = 没人报红）", async () => {
    const { OAUTH_PLACEHOLDER } = await loadEnv();
    expect(OAUTH_PLACEHOLDER.length).toBeGreaterThan(0);
    const init = read("scripts/devtools/env-init.mjs");
    expect(init).toContain("standalone-runtime-env.mjs");
    expect(init).toContain("OAUTH_PLACEHOLDER");
    expect(init).not.toMatch(/const OAUTH_PLACEHOLDER\s*=/);
  });
});

describe("首启建表（载荷里没有 drizzle-kit）", () => {
  it("零表 + 有 DDL ⇒ 建出来；再跑一次 ⇒ 不动已有表", async () => {
    const { ensureStandaloneSchema, standaloneDbFile } = await loadEnv();
    writeFileSync(path.join(workdir, "schema.sql"), FIXTURE_DDL, "utf8");
    const first = ensureStandaloneSchema({ appRoot: workdir });
    expect(first.applied).toBe(true);
    expect(first.tablesBefore).toBe(0);
    expect(first.tablesAfter).toBe(2);
    const second = ensureStandaloneSchema({ appRoot: workdir });
    expect(second.applied).toBe(false);
    expect(second.tablesAfter).toBe(2);

    const db = new DatabaseSync(standaloneDbFile(workdir));
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").get(),
    ).toMatchObject({ n: 2 });
    db.close();
  });

  it("已有用户的表 + 缺 DDL ⇒ 不报错（重装/升级不该被首启判据拦住，也不许重建库）", async () => {
    const { ensureStandaloneSchema } = await loadEnv();
    const db = new DatabaseSync(path.join(workdir, "db.sqlite"));
    db.exec("CREATE TABLE `keepme` (`id` text PRIMARY KEY NOT NULL)");
    db.exec("INSERT INTO `keepme` VALUES ('row')");
    db.close();
    const result = ensureStandaloneSchema({ appRoot: workdir });
    expect(result.applied).toBe(false);
    expect(result.tablesBefore).toBe(1);
    const check = new DatabaseSync(path.join(workdir, "db.sqlite"));
    expect(check.prepare("SELECT COUNT(*) AS n FROM `keepme`").get()).toMatchObject({
      n: 1,
    });
    check.close();
  });

  it("零表且缺 DDL ⇒ 大声失败并指回装配步", async () => {
    const { ensureStandaloneSchema } = await loadEnv();
    expect(() => ensureStandaloneSchema({ appRoot: workdir })).toThrow(/build-desktop/);
  });
});

describe("入口真起一次（桩 server：验 boot / 建表 / 退出码 / 大声失败）", () => {
  /** 组一个最小载荷：入口与注册表里的运行期脚本都在，`server.js` 用桩替。
   *  `host` 给字符串 = 用这份桩覆盖 `scripts/executor-host.mjs`（注册表会把真入口
   *  拷进来，不覆盖就会真起一个宿主）；给 `null` = 载荷里**没有**宿主入口。 */
  function stagePayload(serverBody: string, host?: string | null) {
    for (const name of registry.RUNTIME_SCRIPTS) {
      if (registry.BUILT_RUNTIME_SCRIPTS.includes(name)) {
        continue;
      } // 构建期产物，桩里没有
      const src = path.join(ROOT, "scripts", name);
      if (!existsSync(src)) {
        continue;
      } // 缺源由 §10.2 的断言负责，不在这里判
      const dest = path.join(workdir, "scripts", name);
      mkdirSync(path.dirname(dest), { recursive: true });
      cpSync(src, dest);
    }
    writeFileSync(path.join(workdir, "schema.sql"), FIXTURE_DDL, "utf8");
    // 回收入口运行期 `await import` 的那份 TS 也要在（真载荷由 build-desktop 按
    // `RUNTIME_SRC` 逐文件放行）。缺它 `reap-process.mjs` 会报「无法加载进程树回收
    // 模块」，于是「收了两棵树」那类断言验的就不是回收，而是假出来的载荷。
    for (const rel of registry.RUNTIME_SRC) {
      const dest = path.join(workdir, "src", rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      cpSync(path.join(ROOT, "src", rel), dest);
    }
    if (serverBody !== "") {
      writeFileSync(path.join(workdir, "server.js"), serverBody, "utf8");
    }
    const hostPath = path.join(workdir, "scripts", "executor-host.mjs");
    if (host === null) {
      rmSync(hostPath, { force: true });
    } else if (host !== undefined) {
      writeFileSync(hostPath, host, "utf8");
    }
  }

  const entryPath = () => path.join(workdir, "scripts", "standalone-runtime.mjs");
  /** 运行期数据根（日志 / 导出）：测试里钉死在载荷根之外的固定位置，让「日志真的离开载荷根」
   *  这一条断言可跨平台复现（ISSUE #3498）。入口的 `resolveAppDataDir` 读 `COMFY_APP_DATA_DIR`
   *  覆盖，所以这里注入后两侧（启动器写 server/host 日志、Next 读 log 根）都落在它身上。 */
  const dataDirOf = () => path.join(workdir, "app-data");
  const runWith = (port: string, extraEnv: Record<string, string | undefined> = {}) => {
    /* 默认显式 inline：大多数用例验的是 server 启动/回收，与宿主模式无关；宿主
     * 用例各自显式给 COMFY_EXECUTOR，或传 `undefined` 清掉 key 验桌包默认 host。 */
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: port,
      COMFY_APP_DATA_DIR: dataDirOf(),
    };
    if (Object.hasOwn(extraEnv, "COMFY_EXECUTOR")) {
      if (extraEnv.COMFY_EXECUTOR === undefined) {
        delete env.COMFY_EXECUTOR;
      } else {
        env.COMFY_EXECUTOR = extraEnv.COMFY_EXECUTOR;
      }
    } else {
      env.COMFY_EXECUTOR = "inline";
    }
    for (const [key, value] of Object.entries(extraEnv)) {
      if (key !== "COMFY_EXECUTOR" && value !== undefined) {
        env[key] = value;
      }
    }
    return spawnSync(process.execPath, [entryPath()], {
      encoding: "utf8",
      env,
      timeout: 90_000,
    });
  };
  const both = (r: { stderr?: string; stdout?: string }) => `${r.stdout ?? ""}${r.stderr ?? ""}`;
  /** 宿主自己的输出通道内容（入口把这两份路径写在 `host pid=` 那一行里）。 */
  function hostStdout() {
    const dir = path.join(workdir, "app-data", "log", "current", "services");
    if (!existsSync(dir)) {
      return "";
    }
    return readdirSync(dir)
      .filter((n) => n.startsWith("executor-host-stdout-"))
      .map((n) => readFileSync(path.join(dir, n), "utf8"))
      .join("");
  }

  it("boot 行 + 首启建表 + 按次命名的日志（文件名里没有冒号与空格）", () => {
    stagePayload("console.log('stub server up'); process.exit(0);\n");
    const out = runWith("4210");
    const text = both(out);
    expect(out.status, text).toBe(0);
    expect(text).toMatch(/boot pid=\d+ server=\d+ port=4210/);
    expect(text).toMatch(/schema bootstrap tables=0->2/);
    expect(text).toMatch(/closing \(server exited code=0/);
    const dir = path.join(dataDirOf(), "log", "current", "nextjs");
    const names = readdirSync(dir);
    // 本刀第一版用了带冒号与空格的日志行时间戳，Windows 上直接 ENOENT：钉住文件名形态。
    for (const name of names) {
      expect(name, name).not.toMatch(/[: ]/);
    }
    const stdoutName = names.find((n) => n.startsWith("standalone-server-stdout-"));
    expect(stdoutName, names.join(",")).toBeTruthy();
    expect(readFileSync(path.join(dir, String(stdoutName)), "utf8")).toContain("stub server up");
    // 库仍落在载荷根（db 迁移是另一单，ISSUE #3498 只动日志 / 导出）；但日志已离开载荷根。
    expect(existsSync(path.join(workdir, "db.sqlite"))).toBe(true);
    expect(existsSync(path.join(workdir, "log"))).toBe(false);
  });

  it("桩 server 退 3 ⇒ 入口也退 3（壳据此写它的失败出口）", () => {
    stagePayload("process.exit(3);\n");
    const out = runWith("4211");
    expect(out.status).toBe(3);
    expect(both(out)).toMatch(/server exited code=3/);
  });

  it("载荷缺 server.js ⇒ 大声失败，不退化成「静默没起来」", () => {
    stagePayload("");
    const out = runWith("4212");
    expect(out.status).toBe(1);
    expect(both(out)).toMatch(/no server\.js/);
  });

  it("没给 PORT ⇒ 大声失败（走的是真实入口路径，不只是函数单测）", () => {
    stagePayload("process.exit(0);\n");
    const out = runWith("");
    expect(out.status).toBe(1);
    expect(both(out)).toMatch(/PORT/);
  });

  /* ── 宿主半边（3-E2b，ISSUE #1216 收口的那一半）───────────────────────────
   *
   * 判据都落在**真跑**上：桩宿主把自己的 env 打到 stdout（入口已把它重定向到
   * `log/current/services/executor-host-stdout-*.log`），于是「开关有没有读到、库是不是同一份、
   * boot id 有没有串起来」都是看得见的字，而不是对源码文本的想象。 */

  const STUB_HOST_ALIVE =
    "process.stdout.write(`HOST exec=${process.env.COMFY_EXECUTOR} " +
    "db=${process.env.DATABASE_URL} boot=${process.env.COMFYAPP_HOST_BOOT_ID} " +
    "node=${process.env.NODE_ENV}\\n`);\n" +
    "setInterval(() => {}, 500);\n";

  it("COMFY_EXECUTOR=host ⇒ 起宿主，env 带着归一化值 / 绝对库 / boot id，退出时收两棵树", () => {
    stagePayload("console.log('stub server up'); process.exit(0);\n", STUB_HOST_ALIVE);
    const out = runWith("4220", { COMFY_EXECUTOR: "host" });
    const text = both(out);
    expect(out.status, text).toBe(0);
    expect(text).toMatch(/executor mode=host/);
    const hostPid = /host pid=(?<pid>\d+)/.exec(text)?.groups?.pid;
    expect(hostPid, text).toBeTruthy();
    // 桩宿主的输出：三项都必须落在同一个值上
    const echoed = hostStdout();
    expect(echoed).toContain("exec=host");
    // 绝对路径：宿主与 server 读同一个库文件，靠的就是这一条（相对路径 = 赌两侧锚点一致）。
    // 判据写成「绝对路径」而不是某个平台的形状：原实现只认 `[A-Za-z]:\`，
    // 那是把 Windows 当唯一平台（本仓库处处强调跨平台），在 POSIX 上必红。
    const dbUrl = /db=(?<url>file:\S+)/.exec(echoed)?.groups?.url ?? "";
    expect(dbUrl, `宿主没回显库路径：${echoed}`).not.toBe("");
    expect(path.isAbsolute(dbUrl.slice("file:".length))).toBe(true);
    // 子进程真的拿到 production（不是只在单测里成立）：pino 在别值时去找 pino-pretty，
    // 而那份 devDependency 不在载荷里 —— 桌包宿主退出 1 的现场就是这条。
    expect(echoed).toContain("node=production");
    const stamp = /executor-host-stdout-(?<stamp>\S+?)\.log/.exec(text)?.groups?.stamp;
    expect(stamp, `入口没打出宿主输出通道：${text}`).toBeTruthy();
    expect(echoed, `boot id 必须与本次日志同名（跨进程 grep 的唯一线索）：${echoed}`).toContain(
      `boot=${stamp}`,
    );
    // 退出时先收宿主（server 已自己退了，不该出现它的假 reap）
    expect(text).toContain(`reap pid=${hostPid}`);
    expect(text).not.toMatch(/reap FAILED/);
  });

  it("不设开关 ⇒ 桌包默认 host（起监督者与宿主）；显式 inline 才回退且一个宿主都不起", () => {
    stagePayload("process.exit(0);\n", STUB_HOST_ALIVE);
    const byDefault = both(runWith("4221", { COMFY_EXECUTOR: undefined }));
    expect(byDefault).toMatch(/executor mode=host/);
    expect(byDefault).toMatch(/host pid=\d+/);
    expect(byDefault).toMatch(/reap pid=\d+/);

    stagePayload("process.exit(0);\n", STUB_HOST_ALIVE);
    const inline = both(runWith("4221", { COMFY_EXECUTOR: "inline" }));
    expect(inline).toMatch(/executor mode=inline/);
    expect(inline).not.toMatch(/host pid=/);
  });

  it("设了 host 而载荷里没有宿主入口 ⇒ 大声说明并留在 host 归属，不偷偷降级", () => {
    stagePayload("console.log('stub server up'); process.exit(0);\n", null);
    const out = runWith("4222", { COMFY_EXECUTOR: "host" });
    const text = both(out);
    expect(out.status, text).toBe(0);
    expect(text).toMatch(/host SKIPPED/);
    // 降级（改判 inline）会把已经写成 host 归属的行变成没人领的孤儿 —— 明令不许。
    expect(text).not.toMatch(/mode=inline/);
  });

  it("宿主中途退出 ⇒ 监督者自动重启并重跑宿主；server 继续跑，退出码仍由 server 定", () => {
    const marker = path.join(workdir, "host-boots.txt");
    const hostOnce =
      "import fs from 'node:fs';\n" +
      "const file = process.env.COMFYAPP_HOST_TEST_MARKER;\n" +
      "const n = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;\n" +
      "fs.writeFileSync(file, String(n + 1));\n" +
      "process.stdout.write(`HOST_START n=${n + 1} pid=${process.pid} exec=${process.env.COMFY_EXECUTOR}\\n`);\n" +
      "if (n === 0) process.exit(7);\n" +
      "setInterval(() => {}, 500);\n";
    stagePayload("setTimeout(() => process.exit(0), 2500);\n", hostOnce);
    const out = runWith("4223", {
      COMFY_EXECUTOR: "host",
      COMFYAPP_HOST_TEST_MARKER: marker,
      COMFYAPP_HOST_RESTART_DELAY_MS: "50",
    });
    const text = both(out);
    expect(out.status, text).toBe(0);
    expect(text).toMatch(/executor mode=host/);
    const hostPid = /host pid=(?<pid>\d+)/.exec(text)?.groups?.pid;
    expect(hostPid, text).toBeTruthy();
    expect(text).toContain(`reap pid=${hostPid}`);
    const stdout = hostStdout();
    expect(stdout).toContain("HOST_START n=1");
    expect(stdout).toContain("HOST_START n=2");
    expect(stdout).toContain("host exited pid=");
    expect(stdout).toContain("code=7");
  });

  it("开关值两侧同判据：带空格的 host 仍起宿主，认不出的值按 inline 起并回显原值", () => {
    stagePayload("process.exit(0);\n", STUB_HOST_ALIVE);
    const padded = both(runWith("4224", { COMFY_EXECUTOR: " host " }));
    expect(padded).toMatch(/executor mode=host/);
    expect(padded).toMatch(/host pid=\d+/);

    stagePayload("process.exit(0);\n", STUB_HOST_ALIVE);
    const weird = both(runWith("4225", { COMFY_EXECUTOR: "weird" }));
    expect(weird).toMatch(/executor mode=inline unknown="weird"/);
    expect(weird).not.toMatch(/host pid=/);
  });
});

describe("装配、打包配置与产物判据三者同形", () => {
  it("tauri.conf.json 声明的 resources 落点 == 壳拼的载荷根", () => {
    const conf = read("src-tauri/tauri.conf.json").replaceAll(/\s+/g, "");
    expect(conf).toContain('"resources":["static/"]');
    const shell = read("src-tauri/src/lib.rs");
    expect(shell).toContain('let app_root = res_dir.join("static");');
    // sidecar 由打包器落在资源根（剥三元组后缀），壳不许再拼 binaries/ 子目录。
    expect(shell).toContain("res_dir.join(sidecar_binary_name())");
    expect(shell).not.toContain('res_dir.join("binaries")');
  });

  it("只编壳的那条路也补齐 static 占位（bundle.resources 编译期校验）", () => {
    // 实测（ISSUE #1247）：全新克隆上跑「一键发布构建」（build-all.ps1 → build-tauri-release.ps1，只编 release
    // 壳、不跑 build-desktop.mjs），cargo build 在 app 的 build script 里 panic：
    //   tauri build failed: resource path `static` doesn't exist
    // externalBin 的报错在前（sidecar 那条已修），但两者是**同一条判据**：tauri-build 每次编译都校验 conf
    // 里声明的路径存在，而这些是构建产物、不入库，所以两条都要有补齐步。
    const script = read("tools/scripts/build-tauri-release.ps1");
    expect(script).toContain('$resDir = Join-Path $TAURI_DIR "static"');
    expect(script).toContain("Test-Path $resDir");
    // 占位目录只是编译期过闸，不许被当成可运行载荷——所以必须同时点明
    // 「这不是载荷」与「真要桌包请跑 build-standalone」。
    expect(script).toContain("build-standalone.ps1");
    // resources 声明一旦挪走，这条补齐步就成了死代码：两侧同形。
    expect(read("src-tauri/tauri.conf.json").replaceAll(/\s+/g, "")).toContain(
      '"resources":["static/"]',
    );
  });

  it("build-desktop 里三条实测判据都还在", () => {
    const bd = read("scripts/build-desktop.mjs");
    // ① 载荷实体化后必须真去解析模块（软链摊平不是「拷完就算」）
    expect(bd).toContain("桌包载荷解析不到这些运行期模块");
    expect(bd).toContain("@swc/helpers/_/_interop_require_default");
    // ② DDL 只许建结构，不许带数据（硬规则 17）
    expect(bd).toMatch(/INSERT INTO/);
    // ③ 顶层默认拒绝，而不是黑名单逐条追
    expect(bd).toContain("pruneStaticToAllowList(staticDir)");
    expect(bd).toContain("isStaticPathAllowed");
  });

  it("产物层检查认识桌包载荷必备件（standalone 层没有它们才是常态，所以只查 static）", () => {
    const checker = read("scripts/gates/check-standalone-contents.cjs");
    for (const needle of [
      "REQUIRED_PAYLOAD_FILES",
      '"schema.sql"',
      '"scripts/standalone-runtime.mjs"',
      'label === "static"',
    ]) {
      expect(checker, needle).toContain(needle);
    }
  });

  it("入口与其环境模块登记进两侧白名单（漏一侧 = 被剪掉，或检查瞎掉）", () => {
    for (const name of [
      "standalone-runtime.mjs",
      "launcher-core/standalone-runtime-env.mjs",
      "launcher-core/executor-host-supervisor.mjs",
    ]) {
      expect(registry.RUNTIME_SCRIPTS, name).toContain(name);
      expect(read("scripts/gates/check-standalone-contents.cjs"), name).toContain(name);
    }
  });

  it("tsc 不许把载荷副本当源码检查（tauri 会把资源摆到 exe 旁边）", () => {
    // 实测：声明 bundle.resources 之后 target/release/static/** 里含应用的 TS 源，
    // tsc 于是开始检查一份**构建产物副本**，报出来的类型错误指向没人维护的地方。
    expect(read("tsconfig.json")).toContain('"src-tauri/target"');
  });
});
