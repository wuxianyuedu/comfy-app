/**
 * `tests/linux-env-bootstrap.test.ts` 与 `tests/env-init-trailing-comment.test.ts` 共用的夹具：
 * 把 `scripts/<入口>` 连同逐层的相对依赖复制进临时检出，并真跑一次 `env-init.mjs`。
 *
 * 为什么抽出来：这条 helper 原住在 `linux-env-bootstrap.test.ts` 里，那份用例已贴着 R5 收缩
 * 棘轮（基线 515 行），第二份用例再抄一遍就是两份实现、两边都会随模块图增长漂移
 * （规范 §12.12）。两类用例判的是同一条「跑过 env:init 之后 `.env` 长什么样」的契约。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 取一个脚本里的**相对** import 说明符（`./x` / `../x`）。后缀面要比 `\.mjs` 宽：`shell.mjs`
 * 静态 import `.../executable-resolve.ts`（Node 的类型擦除允许），那 `.ts` 又 import 兄弟模块；只收 `.mjs`
 * 时副本在**加载阶段**报 `ERR_MODULE_NOT_FOUND`。
 */
function relativeImportsOf(entryFile: string): Array<string> {
  const src = fs.readFileSync(entryFile, "utf8");
  const found = new Set<string>();
  for (const match of src.matchAll(/from\s+"(?<spec>\.{1,2}\/[^"]+\.(?:mjs|cjs|ts|tsx))"/g)) {
    const spec = match.groups?.["spec"];
    if (spec !== undefined) {
      found.add(spec);
    }
  }
  return [...found];
}

/**
 * 把 `scripts/<entryRel>` 连同**逐层的相对依赖**一起复制进临时检出（保持相对路径形状）。不只拷入口：
 * 依赖闭包会长。曾经只拷 `env-init.mjs` 就够，后来它 import 了 `launcher-core/standalone-runtime-env.mjs`，
 * 子进程便报 `ERR_MODULE_NOT_FOUND` 调用栈 —— 既不是预检结论也指不到业务原因，而用例只是「exit 1」。
 */
export function copyScriptWithRelativeClosure(entryRel: string, tmp: string): string {
  /* 落点按**仓库根**相对计算，不是按 `scripts/` 相对：这条闭包
   * 从 `scripts/**` 走进了 `src/lib/process/**`（`shell.mjs` 静态 import 那份 `.ts`），
   * 而按 `scripts/` 算相对会得到 `../src/…` —— 拷到的是 `tmp/src/…` 没问题，但
   * 再往下一层 `src/lib/process/platform.ts` 这样的兄弟依赖就按**它自己那份**相对名
   * 解析，落进一个没被建出来的目录里。按仓库根算，临时检出与真检出同形。 */
  const entrySrc = path.join(ROOT, "scripts", entryRel);
  const pending = [entrySrc];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const file = pending.shift();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    if (!fs.existsSync(file)) {
      continue;
    }
    const rel = path.relative(ROOT, file);
    if (rel.startsWith("..")) {
      continue;
    } // 仓外依赖（node_modules 之类）不拷
    const dest = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    for (const spec of relativeImportsOf(file)) {
      pending.push(path.resolve(path.dirname(file), spec));
    }
  }
  return path.join(tmp, "scripts", entryRel);
}

/** 一次 `env-init.mjs` 真跑的读数（退出码 + 两路输出 + 复制出来的脚本落点）。 */
export type EnvInitRun = {
  scriptPath: string;
  status: number | null;
  stderr: string;
  stdout: string;
};

/** 真跑 `scripts/devtools/env-init.mjs`（把项目根换成临时目录的等价形态不成立——
 *  脚本按自身位置定位项目根，所以这里用一个同名的最小检出副本）。 */
export function runEnvInitIn(tmp: string, files: Record<string, string>): EnvInitRun {
  const scriptPath = copyScriptWithRelativeClosure("devtools/env-init.mjs", tmp);
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(tmp, rel), content, "utf8");
  }
  const r = spawnSync(process.execPath, [scriptPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: r.status,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    stdout: r.stdout ?? "",
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    stderr: r.stderr ?? "",
    scriptPath,
  };
}
