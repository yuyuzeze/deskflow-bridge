# Deskflow Bridge 设置页

用来调节 Deskflow Bridge（ESP32-S3 键鼠切换器）的静态网页：屏幕布局、Mac 尺寸、鼠标速度。设置保存在板子上。

- 打开方式：电脑上的 Chrome 或 Edge（需要 Web Serial，https 页面）。
- 用 USB 线连上板子，点“连接板子”，选择板子的串口（CH340）。
- 没有板子时可点“演示模式”看界面。

## 串口协议（115200，一行一条）

| 发送 | 回复 |
| --- | --- |
| `hello` | `@hello {"device":"deskflow-bridge","fw":...}` |
| `get` | `@cfg {...}` |
| `set key=value ...` | `@cfg {...}` 或 `@err {...}`（全部检查通过才生效） |
| `save` | `@saved {}` |
| `defaults` | `@cfg {...}`（未保存） |
| `status` | `@status {...}` |

不以 `@` 开头的行是板子日志。
