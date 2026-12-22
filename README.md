# kesong-plugins

可颂音乐官方插件仓库：存放官方签名插件的源码、签名文件与插件源索引 `index.json`。

## 目录结构

```text
index.json              # 客户端添加的插件源地址（HTTPS 原始文件链接）
plugins/<plugin-id>/    # 各官方插件源码（plugin.json / index.js / locales / kesong.sig.json）
docs/SIGNING.md         # 签名与发布流程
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
| `kesong-kuwo` | `kuwo` | 搜索、取流、歌词 |
| `kesong-qq` | `qq` | 搜索、vkey 取流、歌词、`auth@1`、`library@1`、`recommendations@1`、`mutations@1` |
| `kesong-vkeys` | `vkeys` | QQ 音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-haitang` | `haitang` | 酷我音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-jbsou` | `jbsou` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-buguyy` | `buguyy` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-mitu` | `mitu` | QQ / 酷狗 / 酷我 / 网易云音乐的社区备用音源（`foreignSongs: true`） |
| `kesong-kugou` | `kugou` | 搜索、取流、歌词、`auth@1`、`library@1`、`recommendations@1`、`mutations@1` |

插件包发布在本仓库 `plugins-v1.0.0` Release，`index.json` 中的下载地址与 SHA-256 对应其中的 `.mplugin` 文件。

每个条目包含 `id`、`version`、`url`、`sha256`，可选 `mirrors`、`updateURL`、`name`、`author`、`description`。`url` / `mirrors` / `updateURL` 均必须是 HTTPS。

## 来源与许可

QQ 音乐插件中四种登录方式与每日推荐 / 猜你喜欢（听歌模式与音乐风格）推荐接口的参考来源、使用范围与许可证说明见 [docs/QQ_LOGIN_SOURCES.md](docs/QQ_LOGIN_SOURCES.md)。

## 签名

官方插件使用 App 内置公钥对应的私钥签名，签名文件为插件包顶层 `kesong.sig.json`。签名私钥种子不存放在本仓库，只保存在维护者离线设备与加密备份中。详细步骤见 `docs/SIGNING.md`。

## 发布原则

- 保留来源 id（`kugou` / `qq` / `kuwo` / `vkeys` / `haitang` / `jbsou` / `buguyy` / `mitu`）只能由官方签名插件使用。
- 每次发布构建产物后更新 `index.json` 中对应条目的 `version`、`url`、`sha256`、`updateURL`。
- 不提交私钥、`build/` 产物目录或签名用的临时文件。
