## Added

- **代码成片 · 角色引擎与固定骨架（P4-D / L2 第三片）**：`engine/character.py`（按参数化规格搭身体/头/眼/发/服装 + 固定骨架八骨 + 眨眼/口型近似 + walk/idle/wave/sit/turn 烘焙）接入 `driver.py`；载荷白名单同批登记；执行器拆出 Node-safe core（`render-blender-core.ts`），真机冒烟可在纯 Node 下 import。**冒烟已真机通过**：`SMOKE PASS 320×180 / 24 帧 / 1.000s`，抽帧可见参数化角色（头/眼/发/服装）站在场景中。
