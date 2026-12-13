/**
 * `async-mutex-keyed.ts` — 按 key 分锁的互斥（规范 §12.18）。
 *
 * 从 `async-mutex.ts` 按 `max-classes-per-file`（ISSUE #6444）拆出；设计说明与重入契约
 * 见入口 `async-mutex.ts` 的文件头。本类只在 `AsyncMutex` 之上加一层 key → 锁的映射。
 */
import { AsyncMutex } from "./async-mutex-core";

/** 按 key 分锁的互斥：不同 key 之间不互斥（如按影片 id 各串各的日志追加）。 */
export class KeyedAsyncMutex {
  private readonly locks = new Map<string, { lock: AsyncMutex; pending: number }>();

  /** 当前驻留的 key 数（含仍有排队/进行中任务的 key）；主要用于观测与测试。 */
  get keyCount(): number {
    return this.locks.size;
  }

  /* 与核心那份同一契约（同步抛重入错）：这里不写 async —— `entry.lock.run(fn)` 的同步抛
   * 由下面的 catch 接住并 release，写成 async 会把「同步抛」变成 rejected promise。 */
  // oxlint-disable-next-line promise-function-async -- 同步抛是契约的一部分（见上一行）
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    let entry = this.locks.get(key);
    if (!entry) {
      entry = { lock: new AsyncMutex(), pending: 0 };
      this.locks.set(key, entry);
    }
    entry.pending += 1;
    const release = () => {
      entry.pending -= 1;
      if (entry.pending === 0 && this.locks.get(key) === entry) {
        this.locks.delete(key);
      }
    };
    try {
      return entry.lock.run(fn).finally(release);
    } catch (error) {
      /* 底层护栏同步抛错（同 key 重入）时 promise 还没建出来，finally 挂不上；
         这里补一次 release，别让 pending 计数把 key 的回收永久卡住。 */
      release();
      throw error;
    }
  }
}
