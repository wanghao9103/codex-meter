# 验证范围

版本：0.2.4。记录日期：2026-10-28。

## 本地环境

Ubuntu 26.04 x86_64、GNOME / Wayland（应用运行在 XWayland），Node.js 24.21.0、npm 11.19.0、Electron 45.1.0、electron-builder 26.18.0、Playwright 1.58.2。额度读取使用本机 Codex CLI 0.165.0-alpha.1.2。

## 已完成验证

- `npm test`：27 项通过，覆盖额度周期与百分比、协议及隐私过滤、配置与拖动状态机。
- `npm run check:live`：通过本机 Codex 读取额度与重置时间；不记录账号标识或凭据。
- `npm run test:desktop`：真实 Electron 测试通过。覆盖启动即显示、单/双周期尺寸、深浅色切换与保存、缺失周期、旧数据提示、详情开关、单实例恢复、主窗口来源限制与不透明内容区域。
- `node scripts/native-drag-smoke.cjs`：在隔离且带认证的 Xvfb 显示中，用 XTest 原生输入验证 100% / 200% 缩放，数字、日期、进度条处均可拖动；核对原生指针、可信事件、指针捕获和实际窗口位置，松手后停止跟随，右键菜单与双击详情通过。
- 已构建 Ubuntu `.deb` / `.tar.gz` 及 Windows NSIS 安装包。两平台包内 `src/` 与打包时的源码逐字节一致。
- Ubuntu 当前用户启动入口实际运行通过，原生窗口可见、置顶、跨工作区显示；托盘唯一注册，菜单包含额度与重置时间。

桌面截图使用合成额度，不代表任何真实账号。自动化原始报告与本机桌面参考图留在开发环境，未随公开仓库发布。

## 复现

基础测试运行 `npm ci` 后执行 `npm test`，无需登录 Codex 或启动桌面。GitHub Actions 的 Tests 工作流在 Ubuntu / Windows 运行此项；实际运行结果以仓库 Actions 为准。

Electron 桌面测试目前限 Linux / X11，需要图形会话及对应系统库。Linux 托盘测试额外需要 `python3-dbus`、`python3-gi` 和 `dbus-run-session`。隔离拖动测试需要 `Xvfb`、`xauth`、`python3`、`libX11` 和 `libXtst`；非 PATH 中的 Xvfb 可以用 `NATIVE_DRAG_XVFB` 指定。测试会创建独立配置，不修改 Codex 登录。

## 尚未覆盖

- Windows 实机安装、真实账号读取、托盘及物理鼠标交互；安装包未签名。
- Ubuntu 22.04 / 24.04 实机桌面、其他发行版、纯 Wayland 且无 XWayland 的环境。
- 主机物理鼠标拖拽、多显示器混合 DPI、系统级安装和重启后的行为。
- ARM64、32 位、长期运行、所有 Codex 历史版本及服务端未来协议变化。

构建成功、单元测试、隔离原生输入和实机人工操作是不同的验证范围，不能互相替代。
