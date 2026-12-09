/**
 * E2E 专用数据库（ISSUE #6386）：每次跑 e2e 前用一份**空库**，结束后也不回写开发库。
 *
 * 为什么不是「跑前把暂停状态恢复一下」：开发库里的暂停状态（#5055）与上一次失败
 * 跑留下的 QUEUED 任务都会留在库里 —— 主链路的生图任务会排在它们后面，60s 预算
 * 内到不了终态，报出来却是「执行链断了」（本机实测现场）。清暂停只治第一层，
 * 旧任务积压还在；换一份空库两层一起消失，且不碰开发者的真实队列。
 *
 * 库文件落 `.tmp/e2e-db/`（本机作业目录、已忽略），schema 由 `e2e-run.mjs` 的
 * schema 预检按空库那一档建齐。
 */
import fs from "node:fs";
import path from "node:path";

/** 相对仓库根的库地址（`DATABASE_URL` 的 `file:` 形态）。 */
export const E2E_DATABASE_URL = "file:./.tmp/e2e-db/e2e.sqlite";

/**
 * 清掉上一跑的 e2e 库并返回本次要用的 `DATABASE_URL`。
 *
 * 同时删 `-wal` / `-shm`：SQLite 的 WAL 旁文件会让「删主文件」留下旧事务。
 * @param {string} root 仓库根
 * @returns {string} `DATABASE_URL`
 */
export function prepareE2EDatabase(root) {
  const dir = path.join(root, ".tmp", "e2e-db");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "e2e.sqlite");
  for (const suffix of ["", "-wal", "-shm"]) {
    fs.rmSync(`${file}${suffix}`, { force: true });
  }
  return E2E_DATABASE_URL;
}
