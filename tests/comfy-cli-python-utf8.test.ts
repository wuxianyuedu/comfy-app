/**
 * ISSUE #1164 的判据：起 Python 子进程的两条链路都必须把解释器锁在 UTF-8。用**源码形状**判而不是跑一次 ——
 * 本机 `python-venv/comfy-cli` 与 ComfyUI 安装都是用户自备件（硬规则：起进程的用例只碰自己的临时目录），而失效是静默的（少一个 env 键只是乱码 / 偶发失败）。
 * 实测（中文 Windows / CP936）：不注入 → `gbk`、UTF-8 解不动；只给 `PYTHONIOENCODING=utf-8` → `open()` 仍 gbk、读写 UTF-8 文件 `UnicodeDecodeError`；`PYTHONUTF8=1` → 两边都对 ⇒ 两个都要给（第二用例钉「半个修复」）。匹配前先过 `./helpers/strip-comments`，否则会红在解释性注释上。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(__dirname, "..");

/**
 * 取出「喂给 spawn 的那一份 env 字面量」里的键名。两条链路名不同（comfy-cli 是 `env:`，
 * ComfyUI 本体是 `stdioEnv:`），故按**大括号配平**扫出所有这类字面量，再挑装着 `PYTHON*` 键的那一个。
 * 用「含 PYTHONUNBUFFERED」当选择器是错的（ComfyUI 那份没有该键），第一版就这么把另一条链路判成找不到。
 */
function pythonEnvKeys(rel: string): { keys: Array<string>; name: string } {
  const src = stripComments(readFileSync(path.join(ROOT, rel), "utf8")).replaceAll("\r\n", "\n");
  const found: Array<{ keys: Array<string>; name: string }> = [];
  const head =
    /(?:^|[\s,(])(?<name>env|stdioEnv|childEnv)\s*:\s*{|(?<helper>buildCliSpawnEnv)\s*\([^)]*\)[^{]*{/g;
  let m: RegExpExecArray | null;
  while ((m = head.exec(src))) {
    const start = src.indexOf("{", m.index);
    if (start === -1) {
      continue;
    }
    let depth = 0;
    let i = start;
    for (; i < src.length; i++) {
      if (src[i] === "{") {
        depth++;
      } else if (src[i] === "}") {
        depth--;
        if (depth === 0) {
          break;
        }
      }
    }
    const body = src.slice(start + 1, i);
    const keys = [...body.matchAll(/(?<key>[A-Z][A-Z0-9_]*)\s*:/g)].map(
      (k) => k.groups?.["key"] ?? "",
    );
    if (keys.some((k) => k.startsWith("PYTHON"))) {
      found.push({ name: m.groups?.["name"] ?? m.groups?.["helper"] ?? "", keys });
    }
  }
  expect(
    found.length,
    `${rel} 里没找到带 PYTHON* 键的 env 字面量 —— 要么编码口径被搬走了，要么本判据的` +
      "选择器（键名 / 形状）需要跟着改。**别**为了变绿把期望键塞进别的对象里。",
  ).toBeGreaterThan(0);
  return found[0]!;
}

describe("Python 子进程必须被锁在 UTF-8（ISSUE #1164）", () => {
  it("comfy-cli 那条链路：两个编码键都在（行缓冲那一条也还在）", () => {
    const { name, keys } = pythonEnvKeys("src/lib/comfyui/executor-cli.ts");
    expect(["env", "buildCliSpawnEnv"]).toContain(name);
    expect(keys).toContain("PYTHONUTF8");
    expect(keys).toContain("PYTHONIOENCODING");
    // #1184 那一条与这条是同一次 spawn 的兄弟判决，一起钉住免得后被改没
    expect(keys).toContain("PYTHONUNBUFFERED");
  });

  it("两条管道都显式按 utf-8 解 —— 写侧锁了 UTF-8，读侧不能跟着漂", () => {
    /* 这一条与上一条是一对：Python 被要求输出 UTF-8 之后，Node 这侧的解码必须
     * 明确跟上。`setEncoding` 缺省时 chunk 会以 Buffer 交出、被隐式按 utf8 转字符串，
     * 看起来也能过 —— 但那条形态下次有人改成 Buffer.concat + 别的解码就没人拦了。
     * 实测的乱码链正是「写侧 GBK / 读侧 UTF-8」这一对错位。 */
    const src = stripComments(
      readFileSync(path.join(ROOT, "src/lib/comfyui/executor-cli.ts"), "utf8"),
    );
    const decodes = [...src.matchAll(/\.setEncoding\(\s*"(?<encoding>[^"]+)"\s*\)/g)].map(
      (m) => m.groups?.["encoding"] ?? "",
    );
    expect(decodes.length).toBeGreaterThanOrEqual(2); // stdout + stderr
    /* oxlint 的 `unicorn/text-encoding-identifier-case` 把编码标识统一成规范短名
     *（`utf8`）；两种写法 Node 等价，这里钉的是「两条管道都显式按 UTF-8 解」。 */
    expect(new Set(decodes)).toEqual(new Set(["utf8"]));
  });

  it("ComfyUI 本体那条链路保持着同一口径（自定义节点 print emoji 会崩进程）", () => {
    const { keys } = pythonEnvKeys("src/lib/comfyui/lifecycle-launch.ts");
    expect(keys).toContain("PYTHONUTF8");
    expect(keys).toContain("PYTHONIOENCODING");
  });
});
