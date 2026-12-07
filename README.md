# Pi Workbench

在本机浏览器里管理 Pi 的项目会话。包内还包含 `ask_user_question`，支持单选、多选、是／否和自由输入；在终端或工作台中回答。

## 安装与启动

使用 Node.js 版 Pi（已验证 Pi 1.8.0）。从 npm 安装：

```sh
pi install npm:@xuguodong/pi-workbench
```

也可以从 Git 安装指定版本：

```sh
pi install git:github.com/GuoDongdongdong/pi-workbench@v0.1.1
```

进入要管理的项目，启动交互式 `pi`。在 macOS 或 Windows 上，如果还没安装桌面启动器，Pi 会询问是否安装；安装成功后，再询问是否立即打开工作台。选「不再提示」后仍可用 `/web-chat-install` 手动安装；按 Esc 只是跳过这一次。已有启动器不会被覆盖。

如果只想临时打开网页、不装启动器，运行 `/web-chat`。工作台打开 `http://localhost:3142`，只监听本机。退出启动它的 Pi，或重新加载启动它的 Pi 会话，会停止工作台；已保存的会话不会删除。若端口已被其他工作台占用，请先结束旧实例，不要同时写同一个会话文件。

只想在指定项目启用时，使用 `pi install --local <包来源>`。如果项目仍有旧的 `.pi/extensions/ask-user-question.ts`，请用 `pi config` 禁用其中一份，避免重复注册工具。

## 独立启动

安装桌面启动器后，可以直接双击 macOS 的 `~/Applications/Pi Workbench.app` 或 Windows 桌面的 `Pi Workbench` 快捷方式，不必先启动 Pi。启动器会记住安装时的项目目录。macOS 需要 Xcode 命令行工具；Windows 需要 .NET Framework 4.x 编译器和 Windows PowerShell。

也可以不打开 Pi，直接在目标项目目录运行下面的安装脚本。请把路径换成包的实际绝对路径（`pi list` 可查看安装位置）：

```sh
node /path/to/pi-workbench/extensions/web-chat/install-launcher.mjs
```

也可用 `workspace.mjs start` 前台运行。更多细节见[工作台功能说明](extensions/web-chat/README.md)。安装 Pi 包不会安装桌面应用，不会注册登录自启，也不会打开本机端口。

不要将 3142 端口转发到其他设备。分享会话是可选操作，确认后才会把当前分支上传到指定的分享服务；它不是把本地工作台公开到网上。
