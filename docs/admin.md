# 管理端

管理端位于本机服务的 `/admin/`。Windows 独立站点使用 [本机管理端](http://127.0.0.1:18787/admin/)，域名隧道不对外开放管理页面和接口。管理入口不放进玩家导航，管理员账号不开放注册。Sites 托管预览不提供管理端。

## 物品分类

管理端另有「邮箱」页签，用于配置玩家登录验证码的发信服务、保存授权码并检查连接。操作步骤见 [账号与邮箱](accounts.md)；授权码不会在接口读取结果中返回。

- 搜索中文名、英文名或物品 ID，支持活动物品和已修改筛选。
- **活动分类**：跟随原始分类 / 活动物品 / 非活动物品。
- **稀有度**：跟随原始分类 / 常见 / 稀有 / 超稀有 / 未收录。
- 修改同时用于三个市场；活动分类影响玩家的活动开关，稀有度影响跑刀优先级。
- 基础武器的调整由其预设继承；预设自身的调整优先。货币不会因取消活动标记进入可拾取列表。
- 恢复原始分类只清除人工调整，行情采集不会覆盖人工设置。

保存后新的看板请求会使用新分类。已打开的玩家页面会在下一次检查时收到更新，也可手动刷新。维护信息提供上游检查状态和最近修改记录，仅登录后可见。

## 评论管理

登录后切换「评论」，按物品、昵称或正文搜索。隐藏后玩家页面不再显示，点击「恢复」可重新展示；不提供公开删除接口。

评论按物品归档，保留发布市场。发布需验证邮箱并登录，昵称来自玩家账号；历史匿名评论继续保留。接口限制字数、重复发布和发布频率。评论数据库位于 `DATA_DIR/community/comments.sqlite`，使用 SQLite，无需另装数据库服务。

## 设置密码

在服务器的 Bash 终端执行，密码不会写进命令历史或运行日志：

```sh
read -rsp 'New administrator password: ' radar_password; echo
printf '%s' "$radar_password" | sudo -u tarkov-radar /opt/tarkov-radar/node/bin/node \
  /opt/tarkov-radar/current/scripts/admin-password.mjs /var/lib/tarkov-radar/admin/credentials.json
unset radar_password
```

密码至少12个字符，建议使用密码管理器生成。修改密码后原有登录会失效。没有设置密码时，登录与修改功能关闭，玩家网站照常运行。

新摘要采用 scrypt（N=32768、r=8、p=3），格式版本2。旧版摘要仍可验证，首次正确登录后自动升级，无需更换密码；升级后旧管理会话失效。升级前后都会核对凭据版本，避免覆盖同时进行的密码重设。数据目录不可写时保留旧凭据并在服务日志提示，修正所有权后再次登录即可升级。

密码重设与摘要升级共用 `credentials.json.lock`。进程异常退出留下锁时，先停服务并确认没有密码重设命令运行，再移除锁文件并重启；锁中记录了进程号与创建时间。凭据 JSON 应保留，备份只收录 JSON，不收录锁或临时文件。

本机使用 `node scripts/admin-password.mjs`，同样从标准输入传入密码，默认保存至 `.cache/v2/admin/credentials.json`。不要将密码作为命令参数或写进仓库。

## 访问与保存

- 公网后台只接受 HTTPS；本机与 SSH 本机转发可以使用 HTTP。
- 登录8小时有效，服务重启后需重新登录。登录限速、同源校验和 CSRF 验证保护修改接口。
- `DATA_DIR/admin/item-overrides.json` 保存分类及最近200条修改记录。
- `DATA_DIR/admin/credentials.json` 只保存加盐密码摘要。
- `DATA_DIR/admin/mail.json` 保存发信配置与 SMTP 授权码，不对外提供下载。
- `DATA_DIR/community/comments.sqlite` 保存评论及管理状态；WAL 辅助文件由 SQLite 管理。
- `DATA_DIR/community/accounts.sqlite` 保存玩家账号、条件与会话摘要。
- 腾讯云安装器保留整个数据目录，每天备份管理配置、账号、评论与已结束日期的收益档案，保留约14天。管理备份含 SMTP 授权码，须私下保管。
- 恢复时先备份当前数据，停止服务，恢复确认过的 JSON 文件并设置所有者为 `tarkov-radar`，再启动服务。不要直接覆盖仍在写入的数据。

单独备份评论可运行 `node scripts/backup-comments.mjs <数据库路径> <备份路径>`，使用 SQLite 在线备份以包含 WAL 中已提交的评论。恢复评论时停止服务，先保存原库与辅助文件，再用备份替换数据库；旧的 `-wal`、`-shm` 文件不能与恢复后的库混用。

Nginx 反向代理必须覆盖 `X-Real-IP` 和 `X-Forwarded-Proto`。独立站点隧道单独检查 `CF-Connecting-IP` 和 HTTPS。服务只监听 `127.0.0.1`，不要公开本机端口。详见[部署与回退](deployment.md)。
