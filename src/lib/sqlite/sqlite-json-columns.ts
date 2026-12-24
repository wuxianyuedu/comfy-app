/**
 * `sqlite-json-columns.ts` —— 驱动层 JSON 列读侧校验的**注入点**（lib 侧，无 server 依赖）。
 *
 * 驱动本身不认识 `JSON_COLUMN_SCHEMAS`（那在数据层），只提供「结果列来源 + 原始行」
 * 这个形状；校验实现由宿主（Next 主库 / 工坊库 / 测试宿主）注入。这样 `src/lib`
 * 不必反向依赖 `src/server`，而校验仍然覆盖全部 `select`（含投影与 join）。
 */
export type JsonColumnMeta = {
  column: string | null;
  table: string | null;
};

/** 一行读取的校验器：拿到结果列来源与位置数组形式的原始行。 */
export type JsonColumnRowValidator = (
  columns: ReadonlyArray<JsonColumnMeta>,
  row: ReadonlyArray<unknown>,
) => void;

let validator: JsonColumnRowValidator | null = null;

/** 注册校验器；传 null 撤销（默认无校验，供纯 Node 脚本 / 测试宿主显式启用）。 */
export function setJsonColumnRowValidator(next: JsonColumnRowValidator | null): void {
  validator = next;
}

/** 驱动每次拿到一行就调它；没有注册时是零成本空操作。 */
export function runJsonColumnRowValidator(
  columns: ReadonlyArray<JsonColumnMeta>,
  row: ReadonlyArray<unknown>,
): void {
  validator?.(columns, row);
}
