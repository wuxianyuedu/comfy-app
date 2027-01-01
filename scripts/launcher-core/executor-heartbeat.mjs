// 执行宿主心跳文件的原子写入：同目录临时文件 + rename 替换。
//
// 直接覆盖写会先截断目标文件，读侧（Next 侧 reaper）可能正好读到空文件 /
// 半截 JSON。Windows 下目标文件被短暂占用时 rename 可能瞬时失败，短暂重试几次。
import fs from "node:fs";
import path from "node:path";

/**
 * @param {string} heartbeatPath
 * @param {{ bootId: string, nodeId: string, t: number }} payload
 * @returns {void}
 */
export function writeHeartbeatFileAtomic(heartbeatPath, payload) {
  const tmpPath = `${heartbeatPath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(heartbeatPath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(payload));
    let lastError;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.renameSync(tmpPath, heartbeatPath);
        return;
      } catch (error) {
        lastError = error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    throw lastError;
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* catch-ignore: 清理残留临时心跳失败不拖垮主循环，主错误照常抛给调用方 */
    }
    throw error;
  }
}
