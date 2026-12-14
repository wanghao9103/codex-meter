# Codex Meter

一个用于 Ubuntu 和 Windows 的本地 Codex 额度桌面工具。0.2.5 默认显示极简暗色悬浮小工具，直接展示剩余额度、重置时刻和细进度条，启动即可看见，无需点击托盘。支持拖动、置顶、详细面板和自动刷新。界面为中文。

![Codex Meter 深色悬浮窗，合成额度示例](docs/screenshots/widget-selected.png)

0.2.4 采用已选定的极简双行布局和不透明背景，不显示图标或品牌标题。单额度窗口 248×80 逻辑像素，内容面板 232×60；只有两个有效周期时才自动增高。缺失周期只在详情中说明，不占用悬浮窗。绿色条和百分比均表示剩余。当天重置显示时刻，其他日期显示月/日和时刻。

这是独立的本地工具，不是 OpenAI 官方产品。项目采用 [MIT 许可证](LICENSE)。截图中的额度和重置时间为合成示例。

## 使用

1. 在电脑上安装 Codex 桌面版或 Codex CLI，使用 **ChatGPT 账号**登录。
2. 按下方步骤从源码启动或构建安装包。Ubuntu 安装 `.deb`，或者解压 `.tar.gz` 后运行 `codex-meter`；Windows 运行 `.exe` 安装包，或解压 `.zip` 后运行 `Codex Meter.exe`。
3. 打开 Codex Meter，会自动寻找本机 Codex。若找不到，双击小工具打开详情，再点击右上角设置，选择原生程序：Ubuntu 的 `codex` 或 Windows 的 `codex.exe`。Windows npm 安装的原生程序通常位于 npm 全局目录下 `node_modules/@openai` 的平台包内；自动发现支持这一结构。不能选择 `.cmd` 或 `.bat`。
4. 默认每分钟读取一次额度；可改为 30 秒、2 分钟或 5 分钟。
5. 小工具默认位于当前屏幕右上角。按住小工具任意位置（包括数字、时间与进度条）拖动；双击查看详细面板，右键打开菜单；点击获得焦点后，Enter 查看详情，Shift+F10 或菜单键打开菜单。关闭详细面板后小工具继续显示。右键菜单的“显示模式”可以切换深色/浅色，并记住选择；通过菜单退出程序。

Ubuntu GNOME 的托盘图标需要 AppIndicator 扩展。若系统自带扩展未启用，详细面板会提供“启用 Ubuntu 系统托盘”按钮；仅在你点击时执行 `gnome-extensions enable ubuntu-appindicators@ubuntu.com`。悬浮小工具不依赖托盘，即使未启用扩展也会自动显示。KDE 等提供 StatusNotifierWatcher 的桌面可直接使用。

本应用不会自动开机启动。启动时始终显示悬浮窗。Ubuntu 有 XWayland 时使用 X11 显示后端，以支持可靠置顶、窗口位置和所有工作区显示；这只影响本程序，不切换系统桌面会话。Windows 安装包尚未签名，系统可能显示未知发布者。

## 额度含义

- 按服务端 `windowDurationMins` 判断周期，不能假定 `primary` 是天额度、`secondary` 是周额度。某些账号只提供位于 `primary` 的周额度。
- 5 小时窗口不等于自然日额度。服务端返回 24 小时窗口时显示“每日额度”；没有返回时显示“未提供”，不伪造 0% 或无限额。
- 重置时间使用服务端 Unix 秒时间戳，转换为系统本地时区。时间到达后显示“已到期 · 等待刷新”，只有下一次成功响应才更新百分比。
- 读取失败保留上次成功数据，并明确标记旧数据和最后同步时间。退出后不在磁盘保留额度快照。
- 支持多个额度池，主窗口可切换；托盘默认展示 `codex` 池（不存在时展示首个池）。
- 此工具显示套餐额度比例，不统计每日 token 消耗，也不推算可用请求次数。API Key 按量计费账户不适用。

## 数据与权限

主进程启动本机 `codex app-server --listen stdio://`，依次执行 `initialize`、`account/read` 和 `account/rateLimits/read`，完成后结束子进程。查询不创建对话，不调用模型，也不兑换额度重置权益。

凭据由 Codex 自己管理。本工具不直接读取、复制或保存 token，不保存邮箱或账号 ID，不向页面暴露原始响应。页面没有 Node 权限，使用隔离 preload 和固定 IPC 操作。读取错误不显示原始服务端错误内容。

配置只保存刷新间隔、托盘偏好、显示模式与可选程序路径，位于 Electron 用户配置目录中的 `Codex Meter/settings.json`（Ubuntu 通常为 `~/.config/Codex Meter/settings.json`，Windows 通常为 `%APPDATA%/Codex Meter/settings.json`）。支持 Codex 的 `CODEX_HOME` 环境变量，由其自身解析登录状态。

## 开发与打包

需要 Node.js 24 和 npm；运行时用户不需要 Node。当前发布目标为 x86_64。

```sh
git clone https://github.com/wanghao9103/codex-meter.git
cd codex-meter
npm ci
npm start
```

验证命令：

```sh
npm test
npm run check:live
npm run test:desktop
```

打包命令：Ubuntu 上运行 `npm run dist:linux`；Windows 上运行 `npm run dist:win`。发行文件输出到 `release/`，默认构建 x64。`test:desktop` 和原生拖动烟测目前限 Linux / X11，需要已登录的图形会话及 Python、X11 工具；`npm test` 可跨平台执行。

Linux 原生托盘集成测试还需要 `python3-dbus`、`python3-gi` 和桌面显示：

```sh
dbus-run-session -- node scripts/tray-smoke.cjs
```

测试使用隔离的临时配置与合成额度数据；不修改用户 Codex 登录。`check:live` 仅输出连接结果、窗口名称、是否提供重置时间，不输出账号标识或额度数值。

GitHub Actions 的 [Tests](.github/workflows/tests.yml) 在 Ubuntu / Windows 上运行单元测试；仓库所有者可在 [Desktop packages](.github/workflows/build.yml) 中点击 **Run workflow** 构建两平台安装包，并在完成后下载 Artifacts。构建工作流不会自动创建 Release。

Windows 10/11 x64、Ubuntu 22.04+ 为设计目标，实际验证范围见 [验证记录](docs/verification.md)。Windows 桌面交互尚未实机验证，构建或单元测试通过不代表实机兼容性验收通过。

## 贡献

欢迎提交 Issue 和 Pull Request。报告问题时请附操作系统、应用版本和复现步骤；日志、截图中请移除登录凭据与账号信息。第三方图标许可见 [Phosphor MIT 声明](assets/PHOSPHOR-LICENSE.txt)。

## 来源

- [Codex App Server：账号与额度接口](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)
- [Electron Tray：Linux / Windows 平台差异](https://www.electronjs.org/docs/latest/api/tray/)
- [electron-builder：多平台构建](https://www.electron.build/v26/docs/multi-platform-build/)

额度查询使用本机 Codex 的登录状态，无需向本项目提供账号信息。

## Linux 可选周额度监控（0.2.5）

桌面程序仅查询额度。另附的 `resources/weekly/scripts/weekly-watch.cjs` 需要单独启用，**会发送真实请求并消耗额度**。它使用 ChatGPT 登录的 Codex CLI（默认 `~/.local/bin/codex`，可用 `CODEX_METER_CLI` 指定路径），与桌面设置独立。

使用 Node.js 24 在私有、持久的工作目录运行该脚本，每次检查一次。可用 systemd 用户级 oneshot 服务配合 `OnUnitInactiveSec=3min` 定时器调度，不要并发运行。脚本在工作目录的 weekly.json 保存账号邮箱摘要、用量和重置时间。首次只记录基线。用量归零或已知窗口到期后显示满额时，二次查询确认，再通过临时只读会话请求回复 OK。切换账号会停止本次检查。请求提交前保存状态以防重复，失败时请检查服务日志。

取整、休眠和两次检查间的其他请求可能导致漏判。无法区分手动和平台重置，也不保证请求会启动新周期。
