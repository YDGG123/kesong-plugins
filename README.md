# kesong-plugins

可颂音乐官方插件仓库：存放官方签名插件的源码、签名文件与插件源索引 `index.json`。

## 目录结构

```text
index.json              # 客户端添加的插件源地址（HTTPS 原始文件链接）
plugins/<plugin-id>/    # 各官方插件源码（plugin.json / index.js / locales / kesong.sig.json）
docs/SIGNING.md         # 签名与发布流程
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

每个条目包含 `id`、`version`、`url`、`sha256`，可选 `mirrors`、`updateURL`、`name`、`author`、`description`。`url` / `mirrors` / `updateURL` 均必须是 HTTPS。

## 签名

官方插件使用 App 内置公钥对应的私钥签名，签名文件为插件包顶层 `kesong.sig.json`。签名私钥种子不存放在本仓库，只保存在维护者离线设备与加密备份中。详细步骤见 `docs/SIGNING.md`。

## 发布原则

- 保留来源 id（`kugou` / `qq` / `kuwo` / `vkeys` / `haitang`）只能由官方签名插件使用。
- 每次发布构建产物后更新 `index.json` 中对应条目的 `version`、`url`、`sha256`、`updateURL`。
- 不提交私钥、`build/` 产物目录或签名用的临时文件。
