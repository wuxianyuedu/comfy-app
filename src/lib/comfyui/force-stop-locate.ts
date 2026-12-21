/** `force` 关闭时的额外定位；只在常规 PID 定位失败后由 `lifecycle` 调用。 */

import { listeningPidsOnPort } from "../../../scripts/launcher-core/procs.mjs";
import { isLoopbackHost } from "~/lib/console/console-guard";
import { verifyComfyUiAtBase } from "./probe";

export type ForceStopPortScan = {
  /** `/system_stats` 已确认响应者是 ComfyUI。 */
  comfyUiVerified: boolean;
  /** 查询本身失败；不是“已确认没有 PID”。 */
  failed: boolean;
  /** 实例地址是本机回环；远端 ComfyUI 不能从本机进程表回收。 */
  localComfyUi: boolean;
  /** 按实际监听端口反查到的 PID。 */
  pids: Array<number>;
};

/** 只在已确认 ComfyUI + 本机地址时查本机监听 PID；不把任意占端口进程升级为 kill。 */
export async function findForceStopPortPids(
  stillUp: string,
  snapshotPort: number | null,
): Promise<ForceStopPortScan> {
  const result: ForceStopPortScan = {
    comfyUiVerified: false,
    failed: false,
    localComfyUi: false,
    pids: [],
  };
  result.comfyUiVerified = await verifyComfyUiAtBase(stillUp);
  if (!result.comfyUiVerified) {
    return result;
  }

  let port: number | null = snapshotPort;
  try {
    const parsed = new URL(stillUp);
    result.localComfyUi = isLoopbackHost(parsed.hostname);
    const urlPort = Number(parsed.port);
    if (result.localComfyUi) {
      port = urlPort > 0 ? urlPort : parsed.protocol === "https:" ? 443 : 80;
    }
  } catch {
    /* catch-ignore: `stillUp` 来自既有探测；解析不出显式端口时退回快照端口。 */
  }
  if (!result.localComfyUi || port === null || port <= 0) {
    return result;
  }

  try {
    result.pids = await listeningPidsOnPort(port);
  } catch {
    result.failed = true;
  }
  return result;
}
