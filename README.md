# Deskflow Bridge 设置页

用来调节 Deskflow Bridge（ESP32-S3 键鼠切换器）的静态网页。一套键鼠通过蓝牙控制两台电脑（设备 A、B）：

- 设备 B 可放在 A 周围 8 个位置中的任意一个（斜角时两条相邻边都能切换过去）；
- 每台设备 1–3 块屏幕，拖动摆放，系统可选 Windows 或 macOS；
- 每台设备单独的鼠标速度；蓝牙连接指定为 A 或 B。

设置保存在板子上。需要固件 d2 或更新。

- 打开方式：电脑上的 Chrome 或 Edge（需要 Web Serial，https 页面）。
- 用 USB 线连上板子，点“连接板子”，选择板子的串口（CH340）。
- 没有板子时可点“演示模式”看界面。

## 串口协议（115200，一行一条）

| 发送 | 回复 |
| --- | --- |
| `hello` | `@hello {"device":"deskflow-bridge","fw":...}` |
| `get` | `@cfg {...}` |
| `set key=value ...` | `@cfg {...}` 或 `@err {...}`（全部检查通过才生效） |
| `assign <连接 0/1> <a\|b>` | `@status {...}` |
| `save` | `@saved {}` |
| `defaults` | `@cfg {...}`（未保存） |
| `status` | `@status {...}` |

`set` 的参数：

- `pos=X,Y`：设备 B 相对 A 的格子，X、Y 取 -1..1，不能都为 0
- `a.os=win|mac`、`a.speed=25..400`（b 同理）
- `a.scr=x,y,w,h;x,y,w,h;...`：1–3 块屏幕，第一块是主屏且在 0,0；屏幕不能重叠，且都要和主屏连通

不以 `@` 开头的行是板子日志。

`model.js` 是布局规则（校验、吸附、光标切换模拟），与固件一致；可在 Node 里测试。
