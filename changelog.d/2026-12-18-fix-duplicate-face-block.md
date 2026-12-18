## Fixed

代码成片角色脸部（#6836 回归）：`engine/character.py` 里新增的曲面补片脸部块后面残留了旧的球状眼脸部块，第二次创建的 `hair / hair_extras / eyes / mouth / brows` 顶替了变量、使新脸部对象未挂父级并停在世界原点（双角色画面中央出现「带白眼的悬浮黑球」）。删除重复旧块（63 行）；双角色探针 `parent=None` 面部部件从 12 个降为 0，双角色 1080p 抽帧无悬浮球，动作冒烟 turn/sit/jump 三项 PASS。
