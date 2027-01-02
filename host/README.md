# 主持人抽奖工具

## 现场使用

使用另行提供的 HTTPS 入口和个人账号。仅投屏全屏开奖区，不投屏登录页、签到台、待移出名单或导出内容。现场只指定一名操作主持人；其他获授权设备可以看到同一轮记录，动画和揭晓节奏仅在发起设备播放。

- 无需启动服务或导入文件。前台每三秒同步签到名单，也可以手动刷新。关闭签到页不影响抽奖。兼有签到权限的人员可点“打开签到台”，其他主持人不显示该按钮。
- 选择奖项和人数，确认后由服务端等概率无放回抽取。若确认时名单或轮次已变动，刷新核对后再决定是否开奖。D1 在同一批事务内按版本取得本轮写入权并保存全部结果。同一请求重试不增加轮次，已中奖者不能再入池。
- 确认成功才播放动画。揭晓不改变结果，刷新页面、换设备会直接显示已保存结果。中断后先刷新核对轮次，勿重复开奖。按批准范围导出记录。仅独立彩排库可重置中奖及退出记录，重置保留签到。正式场次无重置权限。

## 权限与发布

1. 这是 HTTPS Worker 的 HTTP Basic 验证，不是 Cloudflare Access。仅打包显式导入的页面和资源，不开放静态目录、预览网址、请求日志或追踪。每个页面、资源、API 分别验证；数据接口限同源 JSON POST，不缓存。Pages 不发布此目录。
2. 每人单独授权，账号为 1 至 32 位英文字母、数字、下划线或短横线。用系统安全随机数生成 32 字节口令，编码为无填充 Base64URL（43 字符）。对 `账号:随机口令` 的 UTF-8 字节取 SHA-256 小写十六进制摘要。账号到摘要的 JSON 映射以**字符串**配置为 Worker Secret。只通过受保护输入操作，口令仅在获批密码保管工具内保存。
3. `HOST_KEYS` 允许开奖、移出与查看结果。`DESK_KEYS` 允许进入 `/checkin`、核对登记提示及签到、撤销。确需兼任者才将同一人的映射加入两组。缺失角色为空，两组均为空或配置错误时拒绝服务。新增、撤销时分别更新完整映射，复查旧授权。浏览器会暂存登录信息，使用受控设备独立隐私窗口，离开时锁屏，结束后关闭所有隐私窗口。撤销不能远程清空已打开页面。
4. 执行 `wrangler deploy --dry-run` 检查打包。实际发布另行审批，见[切换与回退](../checkin/README.md#上线与回退)。不要使用仓库中占位的数据库 ID 部署，不向现场 Worker 注入登记、GitHub 或部署密钥。

## 隔离演练

仓库根目录运行 `node --experimental-sqlite --test checkin/desk.test.mjs intake/worker.test.mjs host/event.test.mjs`（Node 22.12）。浏览器演练使用 Wrangler 4、PowerShell 7、Python Playwright 和 Edge。以下命令仅在 `host/` 目录的回环地址执行，使用全新临时库和虚构角色，不使用正式配置、资料或远端数据库。

```powershell
$dir = ".wrangler/rehearsal-$([guid]::NewGuid())"
wrangler d1 execute EVENT_DB --local --persist-to $dir --file ../checkin/schema.sql
if ($LASTEXITCODE) { throw "schema" }
$seed = @"
UPDATE event SET rehearsal=1;
INSERT INTO guests(id,person,hint) VALUES
('guest-'||printf('%064x',1),'测试甲','手机尾号 8900'),
('guest-'||printf('%064x',2),'测试乙','手机尾号 8901'),
('guest-'||printf('%064x',3),'测试丙','手机尾号 8902'),
('guest-'||printf('%064x',4),'测试甲','手机尾号 8903');
"@
wrangler d1 execute EVENT_DB --local --persist-to $dir --command $seed
if ($LASTEXITCODE) { throw "seed" }
function TestDigest($login, $letter) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($login + ':' + ($letter * 43))
  [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
}
$demo = TestDigest 'demo' 'a'
$hosts = @{ demo = $demo; speaker = (TestDigest 'speaker' 'c') } | ConvertTo-Json -Compress
$desks = @{ demo = $demo; staff = (TestDigest 'staff' 'b') } | ConvertTo-Json -Compress
wrangler dev --local --local-protocol https --ip 127.0.0.1 --port 8917 --persist-to $dir --var "HOST_KEYS:$hosts" --var "DESK_KEYS:$desks"
```

另一终端在 `host/` 执行 `python browser_test.py`。只在本地接受自签名测试证书。覆盖角色隔离、跨设备、关闭签到窗口、确认时撤销、同名、移出、跨轮排重、断线、并发、导出和重置。完成后停止演练进程，演练口令和数据不得用于发布。
