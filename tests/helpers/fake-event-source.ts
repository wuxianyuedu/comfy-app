/** `EventSource` 的最小替身（`comfy-liveness-client.test.ts` 专用）。
 *
 * 从用例里搬到 helpers 是因为 `max-classes-per-file`（ISSUE #6444）判的是**单文件里的类数**，
 * 而这条替身与用例同寿：拆到 helpers 不改变任何语义，只是不再与用例同处一份文件。
 */
export class FakeEventSource {
  static instances: Array<FakeEventSource> = [];
  onmessage: ((ev: MessageEvent<string>) => void) | null = null;
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  emit(payload: unknown): void {
    this.onmessage?.(new MessageEvent<string>("message", { data: JSON.stringify(payload) }));
  }
  emitRaw(data: string): void {
    this.onmessage?.(new MessageEvent<string>("message", { data }));
  }
  close(): void {
    this.closed = true;
  }
}
