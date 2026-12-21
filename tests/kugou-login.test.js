'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const pluginPath = path.join(__dirname, '..', 'plugins', 'kugou', 'index.js');
const pluginCode = fs.readFileSync(pluginPath, 'utf8');

function response(payload) {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
    bytes: async () => new Uint8Array(Buffer.from(text, 'utf8')),
  };
}

function loadPlugin() {
  const storage = new Map();
  const secrets = new Map();
  const requests = [];
  const replies = {
    send: { status: 1 },
    verify: { status: 1, data: { token: 'token-after-sms', userid: '4242', nickname: '测试用户' } },
  };

  const host = {
    net: {
      async fetch(url, options) {
        requests.push({ url: String(url), options: options || {} });
        if (!/^https:\/\//i.test(String(url))) {
          // 与宿主 HostBridge._netFetch 一致：非 HTTPS 直接拒绝。
          throw new Error('仅允许 HTTPS 请求');
        }
        const hostname = new URL(String(url)).hostname;
        if (!hostname.endsWith('.kugou.com') && hostname !== 'kugou.com') {
          throw new Error('域名未在 hosts 白名单中：' + hostname);
        }
        if (String(url).includes('/v7/send_mobile_code')) {
          return response(replies.send);
        }
        if (String(url).includes('/v7/login_by_verifycode')) {
          return response(replies.verify);
        }
        if (String(url).includes('/v5/login_by_token')) {
          return response({ status: 0, error_code: 20010 });
        }
        // 会员信息等附带请求统一返回空数据，避免测试依赖真实会员状态。
        return response({ status: 0, data: null });
      },
      cookies: { clear() {} },
    },
    crypto: {
      async md5(text) {
        return crypto.createHash('md5').update(String(text)).digest('hex');
      },
      async randomBytes(length) {
        return new Uint8Array(length).fill(7);
      },
      aes: {
        encrypt: async () => '0011223344556677',
        decrypt: async () => '{}',
      },
      rsa: {
        encrypt: async () => 'A1B2C3D4',
      },
    },
    codec: {
      hex: {
        encode: async (bytes) => Buffer.from(bytes).toString('hex'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'hex')),
      },
      base64: {
        encode: async (bytes) => Buffer.from(bytes).toString('base64'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'base64')),
      },
      utf8: {
        decode: async (bytes) => Buffer.from(bytes).toString('utf8'),
      },
    },
    storage: {
      get: (key) => storage.get(key),
      set: (key, value) => storage.set(key, value),
      remove: (key) => storage.delete(key),
    },
    secrets: {
      get: async (key) => secrets.get(key),
      set: async (key, value) => secrets.set(key, value),
      remove: async (key) => secrets.delete(key),
    },
    sources: {
      registered: null,
      register(r) { this.registered = r; },
      error(code, message) { const err = new Error(message); err.code = code; return err; },
    },
  };

  const moduleObj = { exports: {} };
  new Function('module', 'exports', 'host', pluginCode)(moduleObj, moduleObj.exports, host);
  moduleObj.exports.activate(host);
  const auth = host.sources.registered.capabilities['auth@1'];
  return { auth, requests, replies, secrets, storage };
}

test('短信验证码发送走 HTTPS 登录接口，不再触发宿主“仅允许 HTTPS 请求”', async () => {
  const { auth, requests } = loadPlugin();
  const ok = await auth.sendSmsCode('138 0013 8000');
  assert.equal(ok, true);
  assert.equal(requests.length, 1);
  const req = requests[0];
  const url = new URL(req.url);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'loginserviceretry.kugou.com');
  assert.equal(url.pathname, '/v7/send_mobile_code');
  assert.equal(req.options.method, 'POST');
  assert.equal(JSON.parse(req.options.body).mobile, '13800138000');
  assert.equal(JSON.parse(req.options.body).businessid, 5);
  assert.ok(req.options.query && req.options.query.signature, '应带签名参数');
});

test('短信验证码发送保留安全验证与错误提示', async () => {
  const { auth, replies } = loadPlugin();
  replies.send = { status: 0, error_code: 20028 };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /触发安全验证/);
  replies.send = { status: 0, error_code: 20001, error: '号码格式错误' };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /号码格式错误/);
  replies.send = { status: 0, error_code: 20002 };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /验证码发送失败，号码或频率可能被限制/);
  await assert.rejects(() => auth.sendSmsCode('  '), /请输入手机号/);
});

test('短信登录与会话续期全部使用 HTTPS，短信登录成功后返回会话', async () => {
  const { auth, requests, secrets } = loadPlugin();
  const session = await auth.smsLogin('13800138000', '123456');
  assert.equal(session.userId, '4242');
  assert.equal(session.nickname, '测试用户');
  assert.equal(session.credentials.token, 'token-after-sms');
  assert.ok(secrets.get('session'), '登录后应保存会话');
  const verifyReq = requests.find((r) => r.url.includes('/v7/login_by_verifycode'));
  assert.ok(verifyReq, '应调用短信登录接口');
  assert.equal(new URL(verifyReq.url).protocol, 'https:');
  assert.equal(new URL(verifyReq.url).hostname, 'loginserviceretry.kugou.com');

  const before = requests.length;
  await auth.restoreSession({ token: 'old-token', userid: '4242', dfid: 'dfid-1', mid: 'mid-1', registered: true });
  const refreshed = await auth.refreshSession();
  assert.equal(refreshed.userId, '4242');
  const refreshReq = requests.slice(before).find((r) => r.url.includes('/v5/login_by_token'));
  assert.ok(refreshReq, '刷新会话应调用 login_by_token');
  assert.equal(new URL(refreshReq.url).protocol, 'https:');
  assert.equal(new URL(refreshReq.url).hostname, 'loginserviceretry.kugou.com');
  assert.equal(refreshReq.options.method, 'POST');
});

test('酷狗插件源码不包含明文 HTTP 接口地址', () => {
  assert.equal(/['"]http:\/\//i.test(pluginCode), false);
});