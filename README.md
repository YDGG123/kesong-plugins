# kesong-plugins

可颂音乐官方插件仓库：存放官方签名插件的源码、签名文件与插件源索引 `index.json`。

## 目录结构

```text
index.json              # 客户端添加的插件源地址（HTTPS 原始文件链接）
plugins/<plugin-id>/    # 各官方插件源码（plugin.json / index.js / locales / kesong.sig.json）
docs/SIGNING.md         # 签名与发布流程
docs/OPEN_SOURCE_REFERENCES.md # 参考来源与许可说明（总览）
docs/QQ_LOGIN_SOURCES.md # QQ 音乐登录与推荐接口来源及许可证说明
```

## 插件源索引

`index.json` 遵循可颂插件源 schema 1：

```json
{
  "schema": 1,
  "name": "可颂官方插件源",
  "plugins": []
}
```

### 当前官方插件

| 插件 id | 来源 id | 能力 |
|---|---|---|
| `kesong-qq` | `qq` | 搜索（歌曲与歌单）、vkey 取流、歌词、`auth@1`、`library@1`、`recommendations@1`、`mutations@1`、`comments@1`（评论最热 / 最新与楼中楼热评只读、评论数，发主楼评论、删除自己的评论；楼中楼写入与点赞待真机验证） |
| `kesong-qqbackup` | `qqbackup` | QQ 音乐的社区备用音源（cyapi 320K MP3 优先、巡回寺 API M4A AAC 兜底，`foreignSongs: true`） |
| `kesong-vkeys` | `vkeys` | 已下线；旧 QQ 音乐社区备用音源，由 `kesong-qqbackup` 替代 |
| `kesong-jbsou` | `jbsou` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-buguyy` | `buguyy` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-mitu` | `mitu` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-kugou` | `kugou` | 搜索（歌曲与歌单）、取流、歌词、`auth@1`、`library@1`、`recommendations@1`、`mutations@1`、`comments@1`（评论最热 / 最新读取、楼层回复、评论数，发评论、回复、删除自己的评论；读取、楼层回复、发主楼、回复楼中楼与删除已真机验证（1.3.2 移除回复请求多余 `extdata` 修复 20006；1.3.3 取流保留 `backupUrl` 作为备用直链 `backupUrls`，主链播放失败时由宿主兜底切换）；点赞首版未接入） |
| `kesong-netease` | `netease` | 扫码（网易云音乐 App / 微信）与官方网页手机号登录、搜索（歌曲与歌单）、取流、歌词、`auth@1`、`library@1`、`recommendations@1`、`mutations@1`、`comments@1`（评论读取、写入、删除与主楼/楼中楼点赞） |

插件包发布在本仓库 `plugins-v*` 各版本 Release，`index.json` 中的下载地址与 SHA-256 对应其中的 `.mplugin` 文件。

每个条目包含 `id`、`version`、`url`、`sha256`，可选 `mirrors`、`updateURL`、`name`、`author`、`description`。`url` / `mirrors` / `updateURL` 均必须是 HTTPS。

## 来源与许可

可颂音乐 App 与官方插件的整体参考来源、第三方补源与许可说明见 [docs/OPEN_SOURCE_REFERENCES.md](docs/OPEN_SOURCE_REFERENCES.md)。

QQ 音乐插件中四种登录方式、每日推荐 / 猜你喜欢（听歌模式与音乐风格）、「不喜欢」与歌曲评论接口的详细来源与许可证说明见 [docs/QQ_LOGIN_SOURCES.md](docs/QQ_LOGIN_SOURCES.md)。

## 签名

官方插件使用 App 内置公钥对应的私钥签名，签名文件为插件包顶层 `kesong.sig.json`。签名私钥种子不存放在本仓库，只保存在维护者离线设备与加密备份中。详细步骤见 `docs/SIGNING.md`。

## 发布原则

- 保留来源 id（`kugou` / `qq` / `kuwo` / `qqbackup` / `vkeys` / `haitang` / `jbsou` / `buguyy` / `mitu`）只能由官方签名插件使用。
- 每次发布构建产物后更新 `index.json` 中对应条目的 `version`、`url`、`sha256`、`updateURL`。
- 不提交私钥、`build/` 产物目录或签名用的临时文件。
