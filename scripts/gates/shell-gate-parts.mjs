import { probesText } from "./shell-gate-cargo.mjs";
import { rustLintFailureDetail, rustLintLine } from "./shell-gate-rust-lint.mjs";

/**
 * @typedef {{ where: string, result: "hit" | "absent" | "unreadable" | "empty", detail?: string | undefined }} CargoProbe
 */

/**
 * 走过的每一格。类型写全而不是 `Record<string, unknown>`：消费方（用例）要拼 `${kind}:${state}`
 * 并按 `kind` 收窄后读 `problem`，`unknown` 会让这些读法在 strict 下报错，
 * 而为了让断言过就地把它们 `as string` 掉，等于把类型的意义丢掉。
 *
 * `freshness` 的 `skipped` 只出现在 `--base` 形态下：平台上没有编出来的壳，
 * 时效判据没有对象（原因见文件头那一段）。
 *
 * `cargo` 的 `missing` 还带 `probes`：探了哪几处、每一处为什么没命中（见
 * `findCargoLookup`）。那句话是「找不到 cargo」唯一的取证面 —— 没有它，拿
 * `CARGO_HOME` 配着工具链的人只能猜（相关记录）。
 *
 * @typedef {{ kind: "cargo", state: "skipped" | "missing" | "prereq-missing" | "ok" | "failed",
 *   code?: number | undefined, probes?: CargoProbe[] | undefined, missing?: string[] | undefined,
 *   phase?: "fmt" | "clippy" | undefined, warnings?: number | undefined }
 *   | { kind: "rustfmt", state: "ok" }
 *   | { kind: "clippy", state: "ok" | "warned" | "deferred", warnings?: number | undefined }
 *   | { kind: "freshness", state: "ok" | "blocked" | "skipped", problem?: string | undefined }} GateStep
 */

/**
 * 把 `runGate` 的走格打成人类可读的行（打印只在 `main`，判决不在这里）。
 *
 * 导出是为了让用例能**执行**这句话 —— 归因（「cargo test 失败」vs「cargo test 没跑起来」
 * 缺系统库」）是这一格最贵的一处，抠源码文本断言它等于没锁（§11.10.4）。
 *
 * @param {{ exitCode: number, steps: GateStep[] }} result
 * @returns {{ to: "out" | "err", text: string }[]}
 */
export function linesFor(result, mode = "staged") {
  /** @type {{ to: "out" | "err", text: string }[]} */
  const out = [];
  for (const step of result.steps) {
    if (step.kind === "cargo") {
      if (step.state === "missing") {
        out.push({
          to: "err",
          text:
            `[shell-gate] 找不到 cargo（PATH 与 rustup 的默认安装位都没有）—— 改了 Rust 壳却编不了，等于没验证。\n${probesText(
              step.probes,
            )}        装 Rust 工具链：https://rustup.rs/（或换一台能编壳的机器提交）\n` +
            `        已装却仍探不到时：PATH 里加上 $CARGO_HOME/bin（rustup 默认 <home>/.cargo/bin）${
              mode === "base"
                ? "\n        这一格按「没跑起来」收（退 2）—— 判据在场、执行者不在，不是「判出失败」。"
                : ""
            }`,
        });
      } else if (step.state === "prereq-missing") {
        /* 归因必须与「cargo test 失败」分开：这一格 cargo **压根没跑**，
         * 缺的是编 Tauri 要的系统库。判据不自己装（sudo 改本机是错的边界），
         * 它只把缺哪几个、去哪装念出来（相关记录）。 */
        out.push({
          to: "err",
          text:
            `[shell-gate] ✗ cargo test 没跑起来：这台机器缺 Tauri 在 Linux 上编译要的系统库` +
            `（${(step.missing ?? []).join(" / ")}）—— 补上它们再跑（上面有安装出口）。\n` +
            `        这不是「Rust 侧代码坏了」：判据判出的是「这台机器编不了」，` +
            `而 cargo 缺系统库时退的是 101（**编译期**失败），与断言失败同码。`,
        });
      } else if (step.state === "failed") {
        /* 失败归因必须分格（相关记录）：fmt / clippy / cargo test 三件事的出路不同，
         * 一句笼统的「cargo test 失败」会让人去查一条根本没跑过的判据。 */
        const detail =
          rustLintFailureDetail(step) ??
          "cargo test 失败 —— 它是壳侧 #[test] 唯一的执行者，先修再提";
        out.push({
          to: "err",
          text: `[shell-gate] ✗ ${detail}（退出码 ${step.code}）`,
        });
      } else if (step.state === "ok") {
        out.push({ to: "out", text: "  [ok] cargo test" });
      } else {
        out.push({
          to: "out",
          text: "  · 跳过 cargo test（只改了 conf / build.rs / 启动页，Rust 源码没动）",
        });
      }
      continue;
    }
    if (step.kind === "rustfmt" || step.kind === "clippy") {
      out.push(rustLintLine(step));
      continue;
    }
    if (step.state === "skipped") {
      out.push({
        to: "out",
        text:
          "  · 壳时效不判（检出里没有编出来的壳可比 —— 平台侧不编壳，exe 不入库；" +
          "「改了壳必须重编」的对象是本地那个 exe）",
      });
      continue;
    }
    if (step.state === "blocked") {
      out.push({ to: "err", text: `[shell-gate] ✗ ${step.problem}` });
    } else {
      out.push({
        to: "out",
        text: "  [ok] 壳二进制时效（复用 dev-launcher 的 shellStaleWarning 判据）",
      });
    }
  }
  return out;
}
