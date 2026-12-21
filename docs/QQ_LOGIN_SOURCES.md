# QQ 音乐登录来源与许可说明

最后更新：2026-12-21

本文档用于公开说明可颂音乐中 **QQ 音乐账号登录**能力的参考来源、参考范围与许可证信息，适用于：

- 官方插件 `kesong-qq`（`plugins/qq/index.js`）中的微信扫码、手机 QQ 扫码与手机号验证码登录实现；
- 可颂音乐宿主（App）中的通用短信登录弹层、应用内隔离网页弹层与腾讯安全验证页入口（`lib/features/plugins/auth/plugin_auth_models.dart`、`plugin_account_manager.dart`、`ui/plugin_login_sheet.dart`）。

相关实现均为独立编写的 Dart / JavaScript 代码；下方开源项目用于确认公开协议流程、接口参数、返回结构与错误码语义，**没有直接复制或翻译其源码文件**。仅包含对第三方公开协议事实与错误码含义的参考。若后续需要直接复用其中代码，应同时遵守对应项目的许可证（尤其是 GPL-3.0 的署名与相同方式共享要求）。

## 参考的开源项目

### 1. 微信扫码 / 手机 QQ 扫码与账号接口

| 项目 | 地址 | 许可证 | 参考内容 |
| --- | --- | --- | --- |
| `yakult-green-tea/qq-music-api` | <https://github.com/yakult-green-tea/qq-music-api> | MIT | QQ 音乐 `musicu.fcg` 请求结构、微信扫码与手机 QQ 扫码登录流程、凭证字段、账号资料库 / 歌单 / 喜欢 / 会员与云端写入接口协议 |
| `Rain120/qq-music-api`（上游原作者） | <https://github.com/Rain120/qq-music-api> | MIT | 上述项目的上游协议整理与原始 MIT 许可证；`yakult-green-tea/qq-music-api` 的 `ATTRIBUTION.md` 记录了来源与贡献者 |

`kesong-qq` 的扫码登录与账号接口在早期版本（1.1.0）中即参考了该项目的协议实现并移植为插件内的独立 JavaScript 代码；MIT 许可证全文见本文档末尾。

### 2. QQ 音乐手机号验证码登录

| 项目 | 地址 | 许可证 | 参考内容 |
| --- | --- | --- | --- |
| `L-1124/QQMusicApi` | <https://github.com/l-1124/QQMusicApi> | GPL-3.0 | 手机号发码与登录的接口流程与事件/错误码：`music.login.LoginServer` 的 `SendPhoneAuthCode` / `Login`、`tmeAppid` / `areaCode` / `phoneNo` / `code` / `loginMode` 参数、`tmeLoginMethod=3` 与 `tmeLoginType=0`、`20276` 安全验证与 `securityURL`、频率限制与验证码/绑定错误码；参考的文件为仓库中的 `qqmusic_api/modules/login.py`、`examples/phone_login.py`、`docs/tutorial/login.md` 与 `qqmusic_api/models/request.py` |
| `obsidianplusplus/SoundIsle` | <https://github.com/obsidianplusplus/SoundIsle> | GPL-3.0 | 原生客户端手机号登录交互与安全验证行为：`App/Core/QQMusicClient.swift` 中对 `SendPhoneAuthCode` 原始响应 `code` / `data.securityURL` 的处理、`Login` 内层业务码校验、`loginType` 缺失时按 `musickey` 的 `W_X` 前缀推断、错误文案语义；`App/Core/QQWebPolicy.swift`、`App/Views/AccountViews.swift`、`Docs/Wiki/Account.md` 中的官方安全验证页域名策略与用户手动完成验证流程 |

### 3. 平台公开文档

- 腾讯《QQ 音乐隐私保护指引》中关于手机号验证码登录及账号绑定的公开说明：<https://privacy.qq.com/document/priview/0b0dc16a0f004a35b77b7fd48a0b125b/?external=true>
- 手机号登录要求手机号已绑定 QQ / 微信账号；插件不绕过人机验证与风控，遇到 `20276` 时只把腾讯返回的官方 `securityURL` 交给用户手动完成验证。

## 我们的实现范围

- 插件侧（`kesong-qq` 1.1.1）：
  - `getLoginMethods` 暴露 `微信扫码`、`手机 QQ 扫码`、`手机号验证码` 三种方式；
  - `sendSmsCode(phone)` 调用 `SendPhoneAuthCode`，处理成功、`20276` 安全验证地址、频率限制与参数错误；
  - `smsLogin(phone, code)` 调用 `Login`，校验内层业务码，归一化凭证并复用现有的会话刷新与账号资料 / 会员读取逻辑；
  - `trustedCaptchaUrl` 仅接受腾讯官方 HTTPS 域名（`qq.com`、`tencent.com` 及其子域，端口 443）。
- 宿主侧：
  - `PluginSmsCodeResult` 解析插件的 `{retryAfterMs, captchaUrl}` 返回，并对 `captchaUrl` 做同样的腾讯官方 HTTPS 域名白名单校验；
  - `PluginLoginSheet` 在 `sendSmsCode` 返回需要安全验证时自动弹出宿主应用内紧凑隔离网页卡片（`pluginWebSessionProvider` 的 `captchaMode`：iOS 临时 `WKWebsiteDataStore.nonPersistent()` / Android 独立 WebView，不拉系统浏览器，也无手动「已完成」按钮）；原生只读观察验证页顶层跳转到腾讯域名或出现可见的「验证成功 / 验证通过」等状态文案，并接收页面 `window.close()` 完成信号后自动关闭，随后自动重发一次短信验证码；用户取消、超时或打不开时保留「去安全验证」手动入口，仍只加载插件层校验过的腾讯官方 HTTPS `securityURL`，不自动绕过验证。
- 测试：
  - 插件：`tests/qq-login.test.js`（Node 内置测试运行器，覆盖发码、验证码登录、安全验证、错误码、`loginType` 推断与边界输入）；
  - 宿主：`test/plugin_auth_test.dart`、`test/plugin_login_ui_test.dart`（安全验证地址校验、验证入口、打开失败提示与验证后重试）。

## 许可证与更正

- 可颂音乐 App 采用 **GPL-3.0** 开源；官方插件源码与 App 保持同一开源许可体系。上述参考项目中的 MIT / GPL-3.0 许可证均与 GPL-3.0 兼容；但本项目对 `L-1124/QQMusicApi` 与 `SoundIsle` 仅作协议与行为参考，未复制其源码。
- 如果权利人认为本文档中的归属、参考范围或许可证描述存在遗漏或错误，请通过项目仓库 Issue 联系，我们会及时更正。

## 附录：`yakult-green-tea/qq-music-api` 保留的 MIT 许可证

```text
MIT License

Copyright (c) 2019

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
