# 拾存 0.4.0 服务器部署

公开 APK 和 GitHub Pages 为免费体验版。正式版由独立服务器提供，账号、订单、会员及额度在同一站点使用。旧安装包仍能独立使用，没有办法靠新站点限制旧版。不要向用户承诺旧版已停用。

## 上线前

在支持 Docker Compose 的 Linux 服务器上使用独立目录和专属 HTTPS 子域名。先检查 18410 端口是否空闲，保留原网站和备份。容器只绑定本机。不要把密钥、数据库或 .env 放在网站目录或代码仓库。

1. 解压 SnapKeep-server.zip 到该目录。用面板新建 secrets 目录和 .env 文件。首次只需要以下内容，替换示例地址，不要保留末尾斜线。

```
ORIGIN=https://app.example.com
ADMIN_USER_ID=
```

2. 在部署目录运行 `docker compose up -d --build`。将专属域名反向代理到 `http://127.0.0.1:18410`，启用 HTTPS。覆盖 X-Real-IP 为实际客户 IP，不要信任外部传入值。不要缓存接口，不要记录支付返回查询或请求体。允许支付平台访问 /notify/ 下的回调路径。用 /health 检查服务。
3. 在新域名注册自己的账号，复制个人面板中显示的随机账号 ID。把它填入 .env 的 ADMIN_USER_ID，运行 `docker compose up -d`，重新打开个人面板查看收入。不要填用户名或他人的 ID。首个注册者不会自动取得管理权限。
4. 先用测试商户验证完整支付，再切换到正式配置。独立测试库不要混入正式收入。账号密码登录未配置自助找回。公开推广前补充隐私告知、用户协议、客服、退款和对账流程，核对商户签约产品和内容授权。仅在确认解析服务允许实际运营用途后开放。

## 支付配置

没有配置的渠道不会显示付款按钮。密钥文件放在 secrets 目录，只给管理员和容器用户 UID 1000 必要的读取权限。.env 只存标识和容器内文件路径。每次修改后运行 `docker compose up -d`。不要直接发送私钥给他人。

支付宝手机网站支付，使用 RSA2 普通公钥模式。回调 /notify/alipay，使用支付宝公钥验签，应用私钥签名。

```
ALI_APP=
ALI_SELLER=
ALI_PRIVATE_FILE=/run/secrets/ali-private.pem
ALI_PUBLIC_FILE=/run/secrets/alipay-public.pem
```

微信支付普通商户 H5，使用微信支付公钥模式。配置支付域名，回调 /notify/wechat。商户证书序列号与微信公钥 ID 分开填写。wx-v3.txt 为 32 字节 API v3 密钥。

```
WX_APP=
WX_MCH=
WX_SERIAL=
WX_PUBLIC_ID=
WX_PUBLIC_FILE=/run/secrets/wechatpay-public.pem
WX_PRIVATE_FILE=/run/secrets/merchant-private.pem
WX_KEY_FILE=/run/secrets/wx-v3.txt
```

海外 PayPal 商户使用美元，先在 Sandbox 创建应用并订阅 CHECKOUT.ORDER.APPROVED 和 PAYMENT.CAPTURE.COMPLETED，Webhook 地址为正式 HTTPS 域名加 /notify/paypal。正式收款时将 sandbox 换成 live 并同时换为正式环境的全部标识和密钥。

```
PAYPAL_MODE=sandbox
PAYPAL_ID=
PAYPAL_MERCHANT=
PAYPAL_WEBHOOK=
PAYPAL_SECRET_FILE=/run/secrets/paypal-secret.txt
```

## 验收与日常运营

- 注册两个不同账号，验证普通用户访问收入接口返回 403。每天按北京时间领取 5 个文件下载链接。点击领取后即计次，传输失败可在同一结果有效期 10 分钟内重试。重新解析会生成新结果。
- 人民币 9.90 元 / 30 天、68 元 / 365 天，美元 3.99 / 30 天、29.99 / 365 天。一次性付费。重复回调不得重复增加会员或收入。
- 收入是平台确认的收款总额。未扣退款、拒付、手续费和税费。退款和撤销会员没有自动联动，需人工处理。按币种与支付平台对账。未确认订单可能包含未完成、失败或取消的请求。
- SQLite 使用单实例和持久化卷。定期做一致性备份并验证恢复。不要删除持久卷。对反向代理配置限速，定期更新系统和 Node 镜像。
