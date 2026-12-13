/**
 * ComfyUI 启动编排里的**CPU 档位施加**（`lifecycle-launch` 的拆分件）。
 *
 * 两件：拿到 PID 就施加，以及保活路径的「按 main.py 反查 + 有界重试」。
 * 共同点是都不影响启动本身 —— fire-and-forget，失败只留一行可读原因
 * （硬规则 4：失败路径要有用户可见出口）。
 */

import { errorText } from "~/lib/error-message";
import { applyComfyCpuLimit } from "./cpu-limit-apply";
import type { CpuLimitMode } from "./cpu-limit";
import { fireAndForget } from "~/lib/async-action";
import { findPidForMainPyDetailed } from "./proc-detect";

/**
 * 给刚拉起的 ComfyUI 施加 CPU 档位，并把结论写进运行日志。
 *
 * **fire-and-forget 是有意的**：调优先级 / 亲和性要等系统命令回来，而启动
 * 路径此刻正在等端口就绪 —— 一个可选的性能开关不该有把启动拖慢的权力。
 * 失败也不抛出，只留一行可读的原因（硬规则 4：失败路径必须有用户可见出口）。
 *
 * `pid` 为 null（keepAlive 的孙进程此刻还查不到）时什么都不做：
 * 那条路径由退出监督器随后按 main.py 反查到 PID，本函数在 `onLaunched`
 * 时机被再调一次（见 `launchKeepAliveMode` 的 `isDead` 分支之外那条）。
 */
export function applyCpuLimitAsync(input: {
  mode: CpuLimitMode;
  note: (msg: string) => void;
  pid: number | null;
}): void {
  if (input.mode === "off") {
    return;
  }
  fireAndForget(
    applyComfyCpuLimit({ pid: input.pid, mode: input.mode }).then((outcome) => {
      for (const r of outcome.results) {
        input.note(
          r.ok
            ? `CPU 档位已生效：${r.describe}`
            : `CPU 档位未生效（${r.describe}）：${r.detail}——出图仍按默认优先级运行`,
        );
      }
    }),
    (err) => {
      /* 施加层的 `runCommand` 已经把命令失败收进 results，落到这里的是
       * 意料外的异常（拼命令时的 bug）。静默会让「设置页说限了、实际没限」
       * 变成查不出来的形态，所以如实记一条。 */
      input.note(errorText(err, "CPU 档位施加抛出异常（不影响启动）"));
    },
  );
}

/** 保活路径的 PID 反查重试：初查 + 最多几次复查（间隔见下）。 */
const KEEPALIVE_CPU_PID_ATTEMPTS = 6;
const KEEPALIVE_CPU_PID_INTERVAL_MS = 2000;

/**
 * 保活路径专属：按 `main.py` 反查到 ComfyUI 进程 PID，再施加 CPU 档位。
 *
 * 为什么要有界重试而不是查一次：解释器冷启动（`import torch` + 读权重）在慢盘上
 * 要好几秒，第一次查必然落空 —— 查一次就放弃等于这一档在保活路径上**恒不生效**。
 * 又为什么不是「一直重试到查到为止」：那会在「用户配的解释器根本起不来」的场景里
 * 变成一个永不收手的后台循环。故取 6 次 × 2s（12s 窗口，覆盖冷启动），
 * 用尽后如实记一条，让用户知道这一档没生效、而不是以为它生效了。
 */
export async function resolveAndApplyCpuLimitForKeepAlive(input: {
  mainPy: string;
  mode: CpuLimitMode;
  note: (msg: string) => void;
}): Promise<void> {
  if (input.mode === "off") {
    return;
  }
  for (let attempt = 0; attempt < KEEPALIVE_CPU_PID_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await new Promise((r) => setTimeout(r, KEEPALIVE_CPU_PID_INTERVAL_MS));
    }
    let pid: number | null;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      pid = (await findPidForMainPyDetailed(input.mainPy)).pid;
    } catch {
      /* 查询本身抛错（极罕见）：当作这一轮没查到，下一轮再试。 */
      continue;
    }
    if (pid === null) {
      continue;
    }
    applyCpuLimitAsync({ pid, mode: input.mode, note: input.note });
    return;
  }
  input.note(
    `CPU 档位未能施加：启动后 ${(KEEPALIVE_CPU_PID_ATTEMPTS * KEEPALIVE_CPU_PID_INTERVAL_MS) / 1000}s 内没查到 ComfyUI 进程（出图仍按默认优先级运行）`,
  );
}
