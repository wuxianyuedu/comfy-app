import { NextResponse } from "next/server";

import {
  RECOMPILE_ROOTS,
  RESTART_ROOTS,
  diffGroup,
  type GroupFingerprints,
} from "~/lib/shell/update-check-scan.server";

/* 运行期「本地更新」检测：桌面壳开着时前端源码 src/ 由 dev server HMR 热更、无需打扰，但有一批「改完当前窗口不生效、得重启」的文件 —— Rust 源码 / tauri.conf.json /
 * splash.html 需重编壳再重启，.env / pnpm 配置 / package.json / lockfile 需重启 dev server（startup-hotreload.md §2 第 2 列）。本路由被前端轮询：首次请求时扫描成基线
 *（模块级单例，近似 dev server 启动时刻），之后每次 GET 与当前扫描比对，回报「哪一组、具体哪些文件」在运行期被改过，前端据此弹安静的应用内提示。
 * 扫描与比对（含内容指纹判脏）在 `~/lib/shell/update-check-scan.server`：判据可被用例真跑。 */

const REPO_ROOT = process.cwd();

/**
 * 模块级基线：首次被请求时定格为「当前文件状态」，此后任何一次改动都相对
 * 它判定（近似 dev server 启动时刻的快照，dev server 重启后基线自然重置）。
 */
let baseline: {
  recompile: GroupFingerprints;
  restart: GroupFingerprints;
} | null = null;

export async function GET() {
  const currentBaseline = baseline;
  const [restart, recompile] = await Promise.all([
    diffGroup(RESTART_ROOTS, currentBaseline?.restart, REPO_ROOT),
    diffGroup(RECOMPILE_ROOTS, currentBaseline?.recompile, REPO_ROOT),
  ]);
  const groups = [
    {
      key: "restart",
      label: "重启生效",
      hint: "需重启应用（dev server）才生效",
      dirty: restart.dirty,
      files: restart.files,
    },
    {
      key: "recompile",
      label: "重编壳生效",
      hint: "需重编壳后重启才生效（cargo build --release --features custom-protocol）",
      dirty: recompile.dirty,
      files: recompile.files,
    },
  ];

  // 尚未有基线时（首次请求）先定格基线，本次不当作「检测到更新」。
  if (!currentBaseline) {
    baseline = {
      recompile: recompile.current,
      restart: restart.current,
    };
  }

  const dirty = groups.some((g) => g.dirty);
  return NextResponse.json({
    ok: true,
    /** 基线是否已建立（首轮请求前为 false，前端据此跳过空轮询提示） */
    armed: !!currentBaseline,
    dirty,
    groups,
  });
}
