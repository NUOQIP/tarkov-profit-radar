# 部署与回退

## 选择运行方式

[网页版](https://tarkovlootradar.lanluz.xin/)继续使用[腾讯云](tencent-cloud.md)。安装 Windows 版不会更改网站、域名或线上数据。

| 用途 | 启动方式 | 监听端口 | 数据目录 |
| --- | --- | --- | --- |
| 玩家自用 | [Windows 安装包](https://github.com/NUOQIP/tarkov-profit-radar/releases/latest) | 8787，冲突时 8788 | `%LOCALAPPDATA%\LootRadar\data` |
| 开发 | Node.js 24 下运行 `npm ci` 和 `npm run local` | 默认 8787 | `DATA_DIR` 或项目的 `.cache/v2` |
| 独立站点 | 单独的程序目录中运行 `Launcher.exe --host --background` | 固定 18787 | `%LOCALAPPDATA%\LootRadarHost\data` |

三者默认只监听 127.0.0.1。请勿让两个进程共用同一数据目录。安装版与站点各有自己的托盘图标，退出时分别用 `Launcher.exe --stop` 和 `Launcher.exe --host --stop`。开发前台按 Ctrl+C 关闭。Windows 玩家版默认不开机启动，安装时可选登录后在后台运行。

玩家双击安装包后点「一键安装」。安装器自动停止旧版，完成后打开行情。静默安装不自动启动。个人数据与程序分开保存。

## 行情与存储

安装版在新目录首次启动时读取包内公开快照。快照保留原采集时间，不追加到真实行情历史，也不计作涨价确认。已有行情优先。联网后服务自己采集，默认每个市场在一轮结束 60 秒后再采集，失败时退避。前台每 30 秒检查更新。上游报价时间和本站获取时间不同。

- 访问 `/api/health` 检查进程。检查三个市场的 `/api/market-status?market=pve`、`regular`、`pvp-season`，核对 `sourceFetchedAt`、警告和实际行情。只看进程存活无法判断报价是否新鲜。
- 默认使用访客模式。账号和评论分别使用 `community/accounts.sqlite`、`community/comments.sqlite`。注册和找回密码需要[配置发信邮箱](accounts.md)。管理配置在 `admin/`。保留历史的范围见[采集与留存](collection.md)。
- 升级前私下备份整个数据目录，保留原版本。手动替换程序时先退出所属服务。在线备份 SQLite 时使用备份接口。不要打包或公开运行目录。媒体缓存可重新下载。
- 升级或卸载保留数据。回退时先停服务，切回上一版本。数据结构不兼容时先保留现状，再用该版本的完整备份恢复。旧站、自建站和本机开发库互不导入。

## 自建 Windows 站点使用独立域名

使用独立的发布目录和站点数据目录。电脑需联网、保持唤醒并登录运行站点的 Windows 账号。把站点启动快捷方式加入该账号的启动目录。此方式依赖本机上行带宽，采集与访问共享主机资源。请跟踪请求延迟、带宽、磁盘和采集失败率。

1. 从核验过的安装目录或构建目录复制 `RELEASE.json` 和清单所列的文件到独立版本目录。不要复制卸载程序、用户数据库或配置。
2. 在 `%LOCALAPPDATA%\LootRadarHost\tunnel-host.txt` 写入一个受控域名，只写主机名。启动 `Launcher.exe --host --background`。等效的源码设置是 `HOST=127.0.0.1` 和 `RADAR_TUNNEL_HOST`。普通玩家启动不读取站点配置。
3. 参考 [Cloudflare Tunnel 官方说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/) 为该域名创建固定隧道。仅将指定主机路由到 `http://127.0.0.1:18787`，其他主机返回 404。保留原始 Host。不要公开本机监听端口。隧道凭据单独保管，连接程序需要独立自启。
4. 先核对域名、保存原解析、验证隧道连接，再切换该子域名。通过公网核对 HTTPS、三市场、访客会话、图片和客户端资源。若异常，恢复原解析并保留新库，待核查后重试。切回旧站之前先确认旧站可用。
5. 域名入口只接受来自本机隧道的有效访客地址与 HTTPS 信息。普通 HTTP 浏览请求重定向到 HTTPS。公网关闭管理端，在本机访问 `http://127.0.0.1:18787/admin/`。普通请求和图片按访客分别限速。此模式不要与 Nginx 的 `TRUST_PROXY=loopback` 混用。

框架预览另用 `npm run build`，使用独立存储。仓库发布不会自动切换域名。

## 构建 Windows 离线包

使用 Windows x64、.NET Framework 的 C# 编译器、[官方 Node.js 24.24.0 win-x64 压缩包](https://nodejs.org/dist/v24.24.0/)和 [Inno Setup](https://jrsoftware.org/isinfo.php) 7.1.1 x64。先校验上游文件并解压 Node.js，保留其 LICENSE。执行 `npm ci` 后运行下列命令，按本机位置调整路径和日期。

```powershell
node scripts/package-windows.mjs 2026.12.28 "D:\build\node-v24.24.0-win-x64" "D:\build\inno\ISCC.exe"
```

构建时需联网。脚本验证运行时摘要，构建客户端，按清单收录服务与许可证，在临时空目录采集三个市场，编译启动器并生成 `outputs/*.exe` 和同名 `.sha256`。安装目录中的 `RELEASE.json` 记录文件摘要、市场和快照时间。更新运行时须同步验证并更新摘要。发布前检查安装、断网首启、联网接续、退出和卸载后的数据保留。
