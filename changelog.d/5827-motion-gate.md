## Added

- `scripts/gates/check-motion-contract.cjs`：动效契约硬闸（挂 `.githooks/pre-commit` 的 D 组）——
  ① 时长只走六档 `0/100/150/200/300/500`，档外值必须登记角色（反向也判：登记了却没人用 ⇒ 红）；
  ② 一次性 `cubic-bezier()` 必须登记；③ 回弹曲线（`animate-bounce` / 控制点出 `[0,1]`）硬 0；
  ④ `transition-all` 按文件计数棘轮只许降。`--update` 只更新 transitionAll 计数，
  时长与曲线的 `why` 拒绝代写。
- `scripts/gates/.motion-contract.json`：登记表（3 处档外时长、1 条一次性曲线、8 份文件的
  `transition-all` 上限，每条都写了 why）。
- `tests/motion-contract-gate.test.ts`：16 条纯函数用例（三种 duration 写法 / overshoot 判定 /
  四分支比对 / 拒涨三态）。
- 业务侧 9 处 `transition-all` 收成显式属性（`transition-[transform,box-shadow]` /
  `transition-colors` / `transition-shadow` 等），观感等价；`WidgetControl` 的开关滑块
  从 `left` 过渡改成 `translate`（3 + 11 = 14，像素等价，顺带符合 02 §2.7「动画只动
  transform/opacity」）。
- `docs/standards/03` §3.17、`docs/DESIGN.md §Motion` 改写、审计报告追加「第六维」、
  `13 §13.1` 自查清单加一行。
