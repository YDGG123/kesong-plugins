# 官方插件签名与发布流程

## 签名格式（Ed25519）

插件包顶层放置 `kesong.sig.json`：

```json
{
  "algorithm": "ed25519",
  "keyId": "kesong-official-v1",
  "publicKey": "<Ed25519 原始 32 字节公钥，标准 Base64>",
  "signedDigest": "<插件内容摘要 contentDigest，小写 64 位十六进制>",
  "signature": "<对 signedDigest UTF-8 字节的 Ed25519 签名，标准 Base64>"
}
```

- `contentDigest` 算法与客户端一致：排除顶层 `kesong.sig.json` 后，对包内文件路径与内容计算 SHA-256 摘要（见可颂音乐仓库 `lib/features/plugins/manager/plugin_package.dart`）。
- 签名消息是 `signedDigest` 的 UTF-8 字节（64 个十六进制字符）。
- 官方 keyId 为 `kesong-official-v1`；对应公钥内置在客户端 `lib/features/plugins/models/plugin_signature.dart`。
- 签名私钥种子（32 字节）只在维护者设备 `~/Desktop/KesongSigning/kesong-plugin-signing.seed` 与离线备份中，不入任何仓库。

## 构建与签名步骤

在可颂音乐 Flutter 仓库（`moe-flutter`）中执行：

```bash
# 1. 生成/写入插件目录内的 kesong.sig.json（官方插件需用官方私钥）
dart run tool/sign_plugin.dart <插件目录> \
  --key ~/Desktop/KesongSigning/kesong-plugin-signing.seed \
  --key-id kesong-official-v1

# 2. 打包（pack_plugin 会校验签名与 contentDigest 一致，不一致直接失败）
dart run tool/pack_plugin.dart <插件目录> --out build/plugins/<id>-<version>.mplugin

# 或一步签名打包（不写入源目录，只把生成的 sig 放进包内）
dart run tool/pack_plugin.dart <插件目录> \
  --sign-key ~/Desktop/KesongSigning/kesong-plugin-signing.seed \
  --out build/plugins/<id>-<version>.mplugin
```

构建产物上传到 HTTPS 地址后，计算 `.mplugin` 文件的 SHA-256，并更新本仓库 `index.json` 对应条目。客户端安装时会校验：

1. 包内 `kesong.sig.json` 格式、Ed25519 签名与 `signedDigest == contentDigest`；
2. 保留来源 id 必须使用内置官方公钥；
3. 已安装插件首次固定签名公钥（TOFU），后续更新必须继续由同一密钥签名；
4. 已固定密钥的插件更新时不允许丢签名。

## 密钥轮换

当前只有一个内置官方公钥，丢失私钥后无法补签旧密钥；轮换需要客户端发版内置新公钥/新 keyId，并保持旧 keyId 仍可验证历史版本。不要自行覆盖私钥种子文件。
