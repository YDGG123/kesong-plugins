'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pluginPath = path.join(__dirname, '..', 'plugins', 'qq', 'index.js');
const pluginCode = fs.readFileSync(pluginPath, 'utf8');

function baseDevice(now) {
  return {
    androidId: '0123456789abcdef',
    openUdid: 'open-udid-test',
    imei: '860000000000000',
    osRelease: '10',
    model: 'Pixel 6',
    sdk: 29,
    fingerprint: 'google/test/fingerprint',
    qimei: '123456789012345',
    qimei36: '0123456789abcdef0123456789abcdef0123',
    qimeiSavedAt: now,
    qimeiFailAt: 0,
    sessionUid: 'device-session-uid',
    sessionSid: 'device-session-sid',
    sessionVkey: 0
  };
}

function response(status, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
    bytes: async () => new Uint8Array(Buffer.from(text, 'utf8'))
  };
}

function makeHarness() {
  const now = Date.now();
  const storage = new Map([['device.v1', baseDevice(now)]]);
  const secrets = new Map();
  const requests = [];
  const replies = {
    sendSms: { item: { code: 0 } },
    login: {
      item: {
        code: 0,
        data: {
          code: 0,
          str_musicid: '10001',
          musicid: '10001',
          musickey: 'W_X_TEST_KEY',
          loginType: 2
        }
      }
    },
    profile: {
      item: {
        code: 0,
        data: { info: { nick: '短信用户', logo: 'https://example.com/avatar.jpg' } }
      }
    },
    vip: {
      item: {
        code: 0,
        data: { infoMap: { '10001': { HugeVip: 0, iVipFlag: 1 } } }
      }
    }
  };

  const host = {
    net: {
      fetch: async (url, options = {}) => {
        const body = options.json || null;
        requests.push({ url, options, body });
        if (!String(url).includes('musicu.fcg')) {
          throw new Error('unexpected network request: ' + url);
        }
        const req = body && body.req_0 ? body.req_0 : {};
        if (req.module === 'music.login.LoginServer' && req.method === 'SendPhoneAuthCode') {
          return response(200, { code: 0, req_0: replies.sendSms.item });
        }
        if (req.module === 'music.login.LoginServer' && req.method === 'Login') {
          return response(200, { code: 0, req_0: replies.login.item });
        }
        if (req.module === 'music.UserInfo.userInfoServer' && req.method === 'GetLoginUserInfo') {
          return response(200, { code: 0, req_0: replies.profile.item });
        }
        if (req.module === 'userInfo.VipQueryServer') {
          return response(200, { code: 0, req_0: replies.vip.item });
        }
        throw new Error('unexpected module: ' + req.module + '/' + req.method);
      },
      cookies: { clear: async () => {} }
    },
    storage: {
      get: (key) => storage.get(key),
      set: (key, value) => storage.set(key, value),
      remove: (key) => storage.delete(key)
    },
    secrets: {
      get: async (key) => secrets.get(key),
      set: async (key, value) => secrets.set(key, value),
      remove: async (key) => secrets.delete(key)
    },
    sources: {
      registered: null,
      register(r) { this.registered = r; },
      error(code, message) { const err = new Error(message); err.code = code; return err; }
    }
  };

  global.host = host;
  const moduleObj = { exports: {} };
  // QuickJS 侧的 host 是全局变量，这里用同样的调用方式加载插件。
  new Function('module', 'exports', 'host', pluginCode)(moduleObj, moduleObj.exports, host);
  moduleObj.exports.activate(host);
  const auth = host.sources.registered.capabilities['auth@1'];
  return { host, storage, secrets, requests, replies, auth };
}

test('登录方式包含微信扫码、手机 QQ 扫码与手机号验证码', () => {
  const h = makeHarness();
  assert.deepEqual(
    h.auth.getLoginMethods().map((m) => [m.id, m.kind, m.label]),
    [
      ['wechat', 'qr', '微信扫码'],
      ['qq', 'qr', '手机 QQ 扫码'],
      ['sms', 'sms', '手机号验证码'],
    ],
  );
});

test('手机号发码：使用 Android 协议参数并返回 60 秒倒计时', async () => {
  const h = makeHarness();
  const result = await h.auth.sendSmsCode('138 0013 8000');
  assert.deepEqual(result, { retryAfterMs: 60000 });
  const call = h.requests.at(-1);
  assert.equal(call.body.req_0.module, 'music.login.LoginServer');
  assert.equal(call.body.req_0.method, 'SendPhoneAuthCode');
  assert.deepEqual(call.body.req_0.param, {
    tmeAppid: 'qqmusic',
    areaCode: '86',
    phoneNo: '13800138000',
  });
  assert.equal(call.body.comm.tmeLoginMethod, 3);
  assert.equal(call.body.comm.ct, 11);
  assert.equal(call.body.comm.QIMEI36.startsWith('0123456789'), true);
});

test('手机号发码：20276 返回腾讯官方安全验证地址（补全并校验域名）', async () => {
  const h = makeHarness();
  h.replies.sendSms.item = {
    code: 20276,
    data: { securityURL: '//ssl.ptlogin2.qq.com/verify?uin=1&ticket=abc' },
  };
  assert.deepEqual(await h.auth.sendSmsCode('13800138000'), {
    captchaUrl: 'https://ssl.ptlogin2.qq.com/verify?uin=1&ticket=abc',
  });

  // 非腾讯域名一律拒绝，不能把宿主当成任意链接跳板。
  h.replies.sendSms.item = {
    code: 20276,
    data: { securityURL: 'https://evil.example.com/verify?url=qq.com' },
  };
  await assert.rejects(
    h.auth.sendSmsCode('13800138000'),
    /没拿到官方验证页面/,
  );

  h.replies.sendSms.item = { code: 20276, data: {} };
  await assert.rejects(
    h.auth.sendSmsCode('13800138000'),
    /没拿到官方验证页面/,
  );

  // tencent.com 子域与显式 443 端口允许。
  h.replies.sendSms.item = {
    code: 20276,
    data: { securityURL: 'https://captcha.tencent.com:443/challenge?t=1' },
  };
  assert.equal(
    (await h.auth.sendSmsCode('13800138000')).captchaUrl,
    'https://captcha.tencent.com:443/challenge?t=1',
  );
});

test('手机号发码：频率限制、参数错误与非法手机号', async () => {
  const h = makeHarness();
  for (const code of [100001, 104604]) {
    h.replies.sendSms.item = { code };
    await assert.rejects(h.auth.sendSmsCode('13800138000'), /操作过于频繁/);
  }
  h.replies.sendSms.item = { code: 20261 };
  await assert.rejects(h.auth.sendSmsCode('13800138000'), /手机号格式有误/);
  h.replies.sendSms.item = { code: 99999 };
  await assert.rejects(h.auth.sendSmsCode('13800138000'), /获取验证码失败（错误码 99999）/);

  await assert.rejects(h.auth.sendSmsCode('12345'), /11 位手机号/);
  await assert.rejects(h.auth.sendSmsCode('23800138000'), /11 位手机号/);
  await assert.rejects(h.auth.sendSmsCode(''), /11 位手机号/);
});

test('手机号登录：验证码换取凭证、拉取昵称与会员并保存会话', async () => {
  const h = makeHarness();
  const session = await h.auth.smsLogin('13800138000', '123456');
  assert.equal(session.userId, '10001');
  assert.equal(session.nickname, '短信用户');
  assert.equal(session.isMember, true);
  assert.equal(session.membershipLabel, '绿钻会员');
  assert.equal(session.credentials.credential.loginType, 2);

  const loginCall = h.requests.find(
    (r) => r.body.req_0.method === 'Login',
  );
  assert.deepEqual(loginCall.body.req_0.param, {
    code: '123456',
    loginMode: 1,
    phoneNo: '13800138000',
  });
  assert.equal(loginCall.body.comm.tmeLoginMethod, 3);
  assert.equal(loginCall.body.comm.tmeLoginType, 0);
  assert.equal(loginCall.body.comm.authst, undefined);

  // 会话写入机密存储，restoreSession 能恢复同一账号。
  const stored = JSON.parse(await h.secrets.get('session'));
  assert.equal(stored.userid, '10001');
  const restored = await h.auth.restoreSession(session.credentials);
  assert.equal(restored.userId, '10001');
  assert.equal(restored.nickname, '短信用户');
});

test('手机号登录：腾讯未返回 loginType 时按 musickey 前缀推断', async () => {
  const h = makeHarness();
  delete h.replies.login.item.data.loginType;
  const session = await h.auth.smsLogin('13800138000', '1234');
  assert.equal(session.credentials.credential.loginType, 1);

  h.replies.login.item.data.musickey = 'Q_H_OTHER_KEY';
  const second = await h.auth.smsLogin('13800138000', '12345678');
  assert.equal(second.credentials.credential.loginType, 2);
});

test('手机号登录：验证码错误、未绑定、设备上限、风控与空凭证都要可读报错', async () => {
  const h = makeHarness();
  const cases = [
    [{ item: { code: 0, data: { code: 20271 } } }, /验证码错误或已过期/],
    [{ item: { code: 0, data: { code: 20272 } } }, /还没有正确绑定 QQ 音乐账号/],
    [{ item: { code: 0, data: { code: 20274 } } }, /还没有正确绑定 QQ 音乐账号/],
    [{ item: { code: 0, data: { code: 20277 } } }, /暂不允许该账号登录/],
    [{ item: { code: 0, data: { code: 20450 } } }, /暂不允许该账号登录/],
    [{ item: { code: 0, data: { code: 20279 } } }, /登录设备已达上限/],
    [{ item: { code: 104604 } }, /操作过于频繁/],
    [{ item: { code: 104604, data: {} } }, /操作过于频繁/],
    [{ item: { code: 0, data: { code: 20276 } } }, /要求安全验证/],
    [{ item: { code: 0, data: { code: 0, str_musicid: '10001' } } }, /没有返回有效登录凭证/],
  ];
  for (const [reply, expected] of cases) {
    h.replies.login = reply;
    await assert.rejects(h.auth.smsLogin('13800138000', '123456'), expected);
  }
  await assert.rejects(h.auth.smsLogin('13800138000', '12a'), /短信中的验证码/);
  await assert.rejects(h.auth.smsLogin('13800138000', '123'), /短信中的验证码/);
  await assert.rejects(h.auth.smsLogin('13800138000', '123456789'), /短信中的验证码/);
  await assert.rejects(h.auth.smsLogin('123', '123456'), /11 位手机号/);
});
