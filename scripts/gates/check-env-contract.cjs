#!/usr/bin/env node
// @ts-nocheck -- 提交门槛脚本：环境变量契约（供 .githooks/pre-commit 的 D0 与 pnpm check:all 调用）
/**
 * check-env-contract.cjs —— 环境变量三面一致性判据（ISSUE #5424）。
 *
 * ── 立案现场 ──────────────────────────────────────────────────────
 *
 * perf 采集器的两枚开关（`NEXT_PUBLIC_PERF_COLLECT` / `COMFYAPP_PERF_COLLECT`）
 * 只出现在代码读取处：`src/env.js` 的 schema 没有它们，`.env.example` 也一个字
 * 没提。`NEXT_PUBLIC_*` 在 Next 里是**构建期内联**，拼错不会报错、只会恒
 * `undefined`；而用户按 `.env.example` 开启生产采集时也找不到这两枚开关。
 * 这之前没有任何判据核对「schema ⇄ 示例 ⇄ 读取点」三面一致。
 *
 * ── 判什么（三条都对着机器事实）──────────────────────────────────
 *
 *   ① `src/env.js` 的 server/client 键集合 ⇄ `runtimeEnv` 键集合必须相等
 *      （@t3-oss/env-nextjs 要求成对：漏一边 = 该键永远读到 undefined）；
 *   ② `src/env.js` 的每个键必须在 `.env.example` 里有声明行（`KEY=` 或注释形态
 *      `# KEY=` 都算文档化）；框架注入、用户没有可填值的键走 `ENV_EXAMPLE_EXEMPT`；
 *   ③ `src/**`（排除测试）里 `process.env.NEXT_PUBLIC_*` 的每个读取点，都必须在
 *      client schema 里声明 —— 这是构建期内联唯一可校验的一层。
 *
 * ── 刻意不判的 ───────────────────────────────────────────────────
 *
 *   · 其它 `process.env.X` 读取：启动器 / CI / 壳注入的 `COMFYAPP_*`、ComfyUI
 *     探测变量、LLM 设置项各有自己的权威源，一刀切会让整片合法读取变成误报；
 *   · 值是否合法：那是 zod 在运行期的事，判据只判「声明在不在」；
 *   · `.env.example` 里多出来的键（开发机专属、启动器读取的）：本判据只判
 *     「schema → 示例」这一向，反方向会给 `COMFYAPP_PORT` 这类变量制造假红。
 *
 * 读不到扫描面（`src/env.js` / `.env.example` 缺失、`src/**` 有文件读失败）不判绿：
 * 缺文件判红，读失败按「没跑起来」退 2（§13.6.3：判据读不到 ≠ 判过了且没问题）。
 *
 * 用法：node scripts/gates/check-env-contract.cjs
 * 退出码：0 一致；1 有漂移；2 输入读不全（不构成结论）。
 */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");
const ENV_FILE = path.join(ROOT, "src", "env.js");
const EXAMPLE_FILE = path.join(ROOT, ".env.example");
const SRC_DIR = path.join(ROOT, "src");

/** `.env.example` 里不必出现的键 —— 理由必须与键写在一起，豁免不是「无所谓」。 */
const ENV_EXAMPLE_EXEMPT = new Map([
  [
    "NODE_ENV",
    "Next / 测试运行器注入的框架键（development / test / production），不是用户可填配置",
  ],
]);

const SOURCE_EXT_RE = /\.(?:c|m)?[jt]sx?$/;
const TEST_FILE_RE = /(?:\.test|\.spec)\.[cm]?[jt]sx?$/;

/**
 * 取一个对象字面量的直接属性名。
 * @param {import("typescript").ObjectLiteralExpression} objectLiteral
 * @returns {string[]}
 */
function objectKeys(objectLiteral) {
  /** @type {string[]} */
  const keys = [];
  for (const prop of objectLiteral.properties) {
    if (!("name" in prop) || prop.name === undefined) {
      continue;
    }
    const name = prop.name;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
      keys.push(name.text);
    }
  }
  return keys;
}

/**
 * 从 `src/env.js` 源码里取 server / client / runtimeEnv 的键集合。
 * 纯函数：用例直接喂文本，不碰真盘。
 * @param {string} source
 * @returns {{serverKeys: string[], clientKeys: string[], runtimeEnvKeys: string[]}}
 */
function parseEnvSchema(source) {
  /** @type {{serverKeys: string[], clientKeys: string[], runtimeEnvKeys: string[]}} */
  const out = { serverKeys: [], clientKeys: [], runtimeEnvKeys: [] };
  const file = ts.createSourceFile(
    "src/env.js",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  /** @param {import("typescript").Node} node */
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "createEnv"
    ) {
      const arg = node.arguments[0];
      if (arg !== undefined && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) {
            continue;
          }
          const section = prop.name.text;
          if (!ts.isObjectLiteralExpression(prop.initializer)) {
            continue;
          }
          if (section === "server") {
            out.serverKeys = objectKeys(prop.initializer);
          } else if (section === "client") {
            out.clientKeys = objectKeys(prop.initializer);
          } else if (section === "runtimeEnv") {
            out.runtimeEnvKeys = objectKeys(prop.initializer);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/**
 * 从 `.env.example` 里取「被文档化」的键：`KEY=` 与注释形态 `# KEY=` 都算。
 * @param {string} source
 * @returns {Set<string>}
 */
function envExampleKeys(source) {
  /** @type {Set<string>} */
  const keys = new Set();
  for (const line of source.split(/\r?\n/)) {
    const matched = /^\s*#?\s*(?<key>[A-Z][A-Z0-9_]*)\s*=/.exec(line);
    const key = matched?.groups?.key;
    if (key !== undefined) {
      keys.add(key);
    }
  }
  return keys;
}

/**
 * 扫一份源码里的 `NEXT_PUBLIC_*` 读取点（成员访问与字符串下标两种形态）。
 * @param {string} source
 * @param {string} file 相对仓库根的路径（只用于报错定位）
 * @returns {Array<{file: string, key: string, line: number}>}
 */
function nextPublicReads(source, file) {
  /** @type {Array<{file: string, key: string, line: number}>} */
  const out = [];
  const patterns = [
    /process\.env\.(?<key>NEXT_PUBLIC_[A-Z0-9_]+)/g,
    /process\.env\[\s*["'](?<key>NEXT_PUBLIC_[A-Z0-9_]+)["']\s*\]/g,
  ];
  for (const pattern of patterns) {
    for (const matched of source.matchAll(pattern)) {
      const key = matched.groups?.key;
      if (key === undefined) {
        continue;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      const index = matched.index ?? 0;
      const line = source.slice(0, index).split(/\r?\n/).length;
      out.push({ file, key, line });
    }
  }
  return out;
}

/**
 * 契约判定本体（纯函数）。
 * @param {{envSource: string, exampleSource: string, reads: Array<{file: string, key: string, line: number}>}} input
 * @returns {{problems: string[], schema: ReturnType<typeof parseEnvSchema>, exampleKeys: Set<string>}}
 */
function evaluateContract({ envSource, exampleSource, reads }) {
  const schema = parseEnvSchema(envSource);
  const exampleKeys = envExampleKeys(exampleSource);
  /** @type {string[]} */
  const problems = [];
  const schemaKeys = [...new Set([...schema.serverKeys, ...schema.clientKeys])];
  const runtimeKeys = new Set(schema.runtimeEnvKeys);

  for (const key of schemaKeys) {
    if (!runtimeKeys.has(key)) {
      problems.push(`runtimeEnv 缺少 ${key}（schema 声明了，运行期会读到 undefined）`);
    }
  }
  for (const key of runtimeKeys) {
    if (!schemaKeys.includes(key)) {
      problems.push(`runtimeEnv 多出 ${key}（server / client 两处都没有声明）`);
    }
  }
  for (const key of schemaKeys) {
    if (ENV_EXAMPLE_EXEMPT.has(key)) {
      continue;
    }
    if (!exampleKeys.has(key)) {
      problems.push(`${key} 在 src/env.js 有声明，但 .env.example 没有对应声明行`);
    }
  }
  const clientKeys = new Set(schema.clientKeys);
  for (const read of reads) {
    if (!clientKeys.has(read.key)) {
      problems.push(
        `${read.file}:${read.line} 读取 process.env.${read.key}，但 client schema 没有声明`,
      );
    }
  }
  return { problems, schema, exampleKeys };
}

/**
 * 递归列出 `src/**` 的源码文件（排除测试）。
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walkSources(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSources(full, out);
    } else if (SOURCE_EXT_RE.test(entry.name) && !TEST_FILE_RE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** 把仓库相对路径统一成 `a/b/c`（Windows 的 `path.relative` 给反斜杠）。 */
function rel(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function main() {
  if (!fs.existsSync(ENV_FILE)) {
    console.error(`❌ 环境变量契约：${rel(ENV_FILE)} 不存在 —— 判据的输入面缺了一半。`);
    return 1;
  }
  if (!fs.existsSync(EXAMPLE_FILE)) {
    console.error(`❌ 环境变量契约：${rel(EXAMPLE_FILE)} 不存在 —— 判据的输入面缺了一半。`);
    return 1;
  }
  const envSource = fs.readFileSync(ENV_FILE, "utf8");
  const exampleSource = fs.readFileSync(EXAMPLE_FILE, "utf8");

  /** @type {Array<{file: string, key: string, line: number}>} */
  const reads = [];
  /** @type {string[]} */
  const unread = [];
  for (const file of walkSources(SRC_DIR)) {
    try {
      reads.push(...nextPublicReads(fs.readFileSync(file, "utf8"), rel(file)));
    } catch {
      unread.push(rel(file));
    }
  }
  if (unread.length > 0) {
    console.error("⚠️ 环境变量契约：以下源码文件读不到，`NEXT_PUBLIC_*` 读取点没扫全：");
    for (const file of unread) {
      console.error(`  · ${file}`);
    }
    console.error("  判据按「没跑起来」收（退 2）：不判绿、也不判红。");
    return 2;
  }

  const { problems, schema } = evaluateContract({ envSource, exampleSource, reads });
  if (problems.length > 0) {
    console.error("❌ 环境变量三面不一致（src/env.js / .env.example / 读取点）：");
    for (const problem of problems) {
      console.error(`  · ${problem}`);
    }
    console.error(
      "\n  出口：运行时键补进 src/env.js 的 server / client 与 runtimeEnv（两处成对），" +
        "再在 .env.example 写一行声明；`NEXT_PUBLIC_*` 的读取点必须先有 client schema。",
    );
    return 1;
  }

  const schemaCount = new Set([...schema.serverKeys, ...schema.clientKeys]).size;
  console.log(
    `✅ 环境变量契约一致：schema ${schemaCount} 键 · NEXT_PUBLIC 读取点 ${reads.length} 个` +
      `（server ${schema.serverKeys.length} / client ${schema.clientKeys.length} / runtimeEnv ${schema.runtimeEnvKeys.length}）`,
  );
  return 0;
}

module.exports = {
  ENV_EXAMPLE_EXEMPT,
  envExampleKeys,
  evaluateContract,
  nextPublicReads,
  parseEnvSchema,
};

if (require.main === module) {
  process.exit(main());
}
