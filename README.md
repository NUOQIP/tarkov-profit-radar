# 塔科夫赚钱监控

《逃离塔科夫》中文行情看板。查物价、比较买卖路线，估算倒货和藏身处制作的利润。PVE、PVP 常规、PVP 赛季各自采集和计算。

**[下载 Windows 离线安装包](https://github.com/NUOQIP/tarkov-profit-radar/releases/latest) · [网页版](https://tarkovlootradar.lanluz.xin/) · [反馈问题](https://github.com/NUOQIP/tarkov-profit-radar/issues)**

## 在自己的电脑上运行

1. 在发布页下载带 `Windows-x64.exe` 的文件。适用 Windows 10 1809 及以上版本或 Windows 11，使用 x64 处理器。
2. 双击安装包，点「一键安装」。安装后自动打开行情。下次从桌面或开始菜单启动。无需另装 Node.js 或数据库。
3. 默认打开 [本机行情](http://127.0.0.1:8787/)。端口被占用时自动改用 8788。关闭网页后仍会采集，右键托盘图标可退出。

**断网可安装、查价和计算。** 首次启动使用随包的三个市场快照，时间以页面为准。联网后自动获取新行情。未缓存图片、最新报价和新增历史需要网络。自建服务的数据独立保存，访客无需登录。升级和卸载保留本机数据。

## 能看什么

| 页面 | 主要功能 |
| --- | --- |
| 物品一览 | 切换进货与出货，比较跳蚤、商人、兑换和制作，浏览出货推荐 |
| 跑刀速览 | 按单格价值选物，默认列表，可切换图标云。默认选中交换用品、饮食、情报 |
| 商人倒货 | 筛选直购或兑换，按单件利润、倒货比排序，查看材料成本和跳蚤手续费 |
| 藏身处制作 | 查看每批利润、用时、时薪和工具需求 |

搜索支持中文、拼音、首字母、英文和物品 ID。玩家等级、商人、任务与设施会影响可选路线。缺报价、成本或历史时保留未知。批量兑换按可见报价估算，低价库存可能不足。报价以游戏内实际成交为准。

## 从源码运行

使用 Node.js 24 LTS。在项目根目录运行以下命令。

```sh
npm ci
npm run local
```

打开 [本机行情](http://127.0.0.1:8787/)。服务默认只监听本机。首次从源码运行需联网获取行情。可用 `HOST`、`PORT`、`DATA_DIR` 设置监听地址、端口和数据目录。后台启动可运行 `node scripts/start-local.mjs`，它会读取本机 `.env`。

| 开发入口 | 用途 |
| --- | --- |
| `app/index.html`、`app/app.js`、`app/*.css` | 页面与交互 |
| `app/model.mjs`、`app/dashboard.mjs` | 价格、费用、交易限制和推荐 |
| `app/server.mjs`、`app/http-server.mjs`、`app/data-service.mjs` | 服务、接口、后台采集 |
| `scripts/build-client.mjs`、`scripts/package-windows.mjs`、`deploy/windows/` | 客户端资源和 Windows 安装包 |
| `npm test` | 应用测试 |

提交改动前请验证受影响的功能。不要提交本机数据库、备份、邮件配置、密钥、日志和生成的安装包。请在问题反馈中写明市场、版本、复现步骤与预期结果，截图时遮盖个人信息。

[部署、备份与打包](docs/deployment.md) · [采集与留存](docs/collection.md) · [账号与邮箱](docs/accounts.md) · [管理端](docs/admin.md) · [拼音搜索](docs/pinyin-search.md) · [SPT 数据](docs/spt-rarity.md)

本项目为非官方工具，不连接游戏账号，不自动交易。行情来自 [tarkov.dev](https://tarkov.dev/api/)。游戏名称、图片及相关内容属于各自权利人。
