'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const pluginPath = path.join(__dirname, '..', 'plugins', 'kugou', 'index.js');
const pluginCode = fs.readFileSync(pluginPath, 'utf8');
const RSA_MODULUS = 'C40A2D0DA76511F3BB1CC2BBD3AFBD8BEA83B4D6B05B6C13EB8920C53F1AF7679B32BA0D0EDB843240EF1B836EFED3EE240734C14C1399FD6594D16AF22F52525D14D72E0155C6DCC8638D4F7BB94F3A0B1F4C29F991972F2A160A25EB0A9E724336BE7F69BBD319FFAB1C6DD8470B021DC434F3FABA89F4A2A01B33BDBDD08B';

// 复刻酷狗官方 RSA/ECB/NoPadding：明文后补零到 128 字节，输出大写 hex。
function kugouRsaExpected(value) {
  const hex = Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
  const padded = hex + '0'.repeat(RSA_MODULUS.length - hex.length);
  const n = BigInt('0x' + RSA_MODULUS);
  const m = BigInt('0x' + padded);
  let e = 65537n;
  let c = 1n;
  let base = m % n;
  while (e > 0n) {
    if ((e & 1n) === 1n) c = (c * base) % n;
    base = (base * base) % n;
    e >>= 1n;
  }
  return c.toString(16).padStart(RSA_MODULUS.length, '0').toUpperCase();
}

function response(payload, headers = {}) {
  const text = JSON.stringify(payload);
  const map = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => map[String(name).toLowerCase()] ?? null },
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
    registerFail: false,
    register: { status: 1, data: { dfid: 'dfid-server-1' } },
    registerSeq: [],
    send: { status: 1 },
    sendSeq: [],
    sendHeaders: {},
    riskInfo: { status: 1, data: { v_type: 23, txappid: '197787253' } },
    riskSubmit: { status: 1 },
    verify: { status: 1, data: { token: 'token-after-sms', userid: '4242', nickname: '测试用户' } },
    verifySeq: [],
  };
  let lastRegisterPayload = replies.register;
  const ui = {
    riskCalls: [],
    riskResult: { ticket: 'ticket-1', randstr: 'randstr-1' },
    async riskVerify(txAppId) {
      this.riskCalls.push(txAppId);
      return this.riskResult;
    },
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
        if (String(url).includes('/risk/v3/r_register_dev')) {
          if (replies.registerFail) throw new Error('网络连接失败');
          const payload = replies.registerSeq.length ? replies.registerSeq.shift() : replies.register;
          lastRegisterPayload = payload;
          return response(payload);
        }
        if (String(url).includes('/v8/send_mobile_code')) {
          const payload = replies.sendSeq.length ? replies.sendSeq.shift() : replies.send;
          return response(payload, payload && payload.__headers ? payload.__headers : replies.sendHeaders);
        }
        if (String(url).includes('/verifyservice/v3/get_verify_info')) {
          return response(replies.riskInfo);
        }
        if (String(url).includes('/v4/verify_user_info')) {
          return response(replies.riskSubmit);
        }
        if (String(url).includes('/v7/login_by_verifycode')) {
          const payload = replies.verifySeq.length ? replies.verifySeq.shift() : replies.verify;
          return response(payload);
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
        encrypt: async (value, key, opts) => {
          // 返回 hex 密文；测试只校验结构，解密桩会按注册响应返回。
          return crypto.createHash('sha256').update(String(value) + String(key) + JSON.stringify(opts || {})).digest('hex');
        },
        decrypt: async () => JSON.stringify(lastRegisterPayload),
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
        encode: async (text) => new Uint8Array(Buffer.from(String(text), 'utf8')),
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
    ui,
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
  return { auth, requests, replies, secrets, storage, ui };
}

test('短信验证码先注册设备指纹，再用 v8 加密接口发送', async () => {
  const { auth, requests, storage } = loadPlugin();
  const ok = await auth.sendSmsCode('138 0013 8000');
  assert.equal(ok, true);
  assert.equal(requests.length, 2);

  const regUrl = new URL(requests[0].url);
  assert.equal(regUrl.protocol, 'https:');
  assert.equal(regUrl.hostname, 'userservice.kugou.com');
  assert.equal(regUrl.pathname, '/risk/v3/r_register_dev');
  const regBody = requests[0].options;
  assert.ok(regBody.query.p, '注册应带 RSA p 参数');
  assert.equal(regBody.query.part, 1);
  assert.ok(!String(regBody.headers.Cookie || '').includes('token='), '匿名注册不应带登录 Cookie');
  assert.equal(storage.get('device.v1').dfid, 'dfid-server-1', '应保存服务端下发的 dfid');
  assert.equal(storage.get('device.v1').registered, true);

  const req = requests[1];
  const url = new URL(req.url);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'login-user.kugou.com');
  assert.equal(url.pathname, '/v8/send_mobile_code');
  assert.equal(req.options.method, 'POST');
  assert.equal(req.options.query.dfid, 'dfid-server-1');
  assert.equal(req.options.query.userid, '0');
  assert.equal(req.options.query.token, '');
  assert.equal(req.options.query.clientver, 11520, '发码必须使用概念版 5.2.2 的 clientver 11520，旧 11440 会返回 20006');
  assert.ok(req.options.query.signature, '发码请求应带签名参数');
  assert.equal(req.options.headers['Content-Type'], 'application/json;charset=utf-8');
  assert.match(req.options.headers['User-Agent'], /-11520-/, '发码 UA 也应与 11520 客户端版本一致');
  const body = JSON.parse(req.options.body);
  assert.equal(body.plat, '1');
  assert.equal(body.businessid, 5);
  assert.equal(body.mobile, '138*****000', '外层手机号应脱敏，完整号码只放在加密 params 中');
  assert.equal(typeof body.clienttime_ms, 'number');
  assert.equal(body.pk, body.pk.toUpperCase());
  assert.equal(body.pk.length, RSA_MODULUS.length);
  // 宿主 crypto.rsa.encrypt 的 none 是标准左补零，酷狗必须右补零；这里锁死右补零结果防止回退成 20006。
  assert.equal(body.pk, kugouRsaExpected({ clienttime_ms: body.clienttime_ms, key: 'h'.repeat(16) }));
  assert.match(body.params, /^[0-9a-f]+$/, 'params 应为 AES 密文 hex');
  assert.ok(!req.options.body.includes('13800138000'), '请求明文不应包含完整手机号');

  await auth.sendSmsCode('13800138000');
  assert.equal(requests.length, 3, '已登记设备后再次发码不应重复调用设备注册');
  assert.equal(requests[2].options.query.dfid, 'dfid-server-1');
});

test('设备注册失败时仍尝试用本地设备发送验证码', async () => {
  const { auth, requests, replies, storage } = loadPlugin();
  replies.registerFail = true;
  await auth.sendSmsCode('13800138000');
  assert.equal(requests.length, 2);
  assert.ok(requests[0].url.includes('/risk/v3/r_register_dev'));
  assert.ok(requests[1].url.includes('/v8/send_mobile_code'));
  const local = storage.get('device.v1');
  assert.equal(local.registered, false);
  assert.equal(requests[1].options.query.dfid, local.dfid);
});

test('短信验证码发送保留安全验证与错误提示', async () => {
  const { auth, replies } = loadPlugin();
  replies.send = { status: 0, error_code: 20028 };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /酷狗风控要求安全验证.*扫码登录/);
  replies.send = { status: 0, error_code: 20010, data: '手机格式不正确' };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /手机格式不正确/);
  replies.send = { status: 0, error_code: 20001, error: '号码格式错误' };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /号码格式错误/);
  replies.send = { status: 0, error_code: 20002 };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /验证码发送失败（20002）/);
  await assert.rejects(() => auth.sendSmsCode('  '), /请输入手机号/);
});

test('发码遇 20028 且响应头带 ssa-code 时自动排队人机验证并重试发码', async () => {
  const { auth, requests, replies, storage, ui } = loadPlugin();
  replies.sendSeq = [
    { status: 0, error_code: 20028, data: '请先通过验证' },
    { status: 1 },
  ];
  replies.sendHeaders = { 'SSA-CODE': 'gz_tx_event_abc123' };
  const ok = await auth.sendSmsCode('13800138000');
  assert.equal(ok, true);
  assert.equal(ui.riskCalls.length, 1);
  assert.deepEqual(ui.riskCalls, ['197787253'], '应把 txappid 交给原生人机验证弹窗');

  const sendReqs = requests.filter((r) => r.url.includes('/v8/send_mobile_code'));
  assert.equal(sendReqs.length, 2, '验证通过后应自动重试发码一次');
  const regReq = requests.find((r) => r.url.includes('/risk/v3/r_register_dev'));
  const infoReq = requests.find((r) => r.url.includes('/verifyservice/v3/get_verify_info'));
  const submitReq = requests.find((r) => r.url.includes('/v4/verify_user_info'));
  assert.ok(regReq && infoReq && submitReq);
  const dev = storage.get('device.v1');
  assert.equal(infoReq.options.query.dfid, dev.dfid, '风控请求必须沿用发码时的同一设备身份');
  assert.equal(infoReq.options.query.mid, dev.mid);
  assert.equal(infoReq.options.query.appid, 3116);
  assert.equal(infoReq.options.query.clientver, 11440);
  assert.equal(infoReq.options.headers['User-Agent'], 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi');
  assert.match(infoReq.options.query.signature, /^[0-9a-f]{32}$/);
  const infoBody = JSON.parse(infoReq.options.body);
  assert.equal(infoBody.eventid, 'gz_tx_event_abc123');
  assert.equal(infoBody.platid, 2);
  assert.equal(infoBody.rtype, 1);

  const submitUrl = new URL(submitReq.url);
  assert.equal(submitUrl.protocol, 'https:');
  assert.equal(submitUrl.hostname, 'verifyservice.kugou.com');
  assert.equal(submitUrl.pathname, '/v4/verify_user_info');
  assert.equal(submitReq.options.query.clientver, 11510, '提交验证接口要带 clientver=11510');
  const submitBody = JSON.parse(submitReq.options.body);
  assert.equal(submitBody.eventid, 'gz_tx_event_abc123');
  assert.equal(submitBody.v_type, 23);
  assert.equal(submitBody.verifycode, 'KGCodeTX|{"ticket":"ticket-1","randstr":"randstr-1","txappid":"197787253"}');
  assert.match(submitBody.pk, /^[0-9a-f]{256}$/, '风控提交的 pk 与 1.0.2 一致使用小写 hex');
  assert.equal(submitBody.pk, kugouRsaExpected({ key: 'h'.repeat(16) }).toLowerCase());
  assert.match(submitBody.params, /^[0-9a-f]+$/);
});

test('人机验证被取消或 20028 缺少验证事件时给出明确提示', async () => {
  const { auth, replies, ui } = loadPlugin();
  replies.send = { status: 0, error_code: 20028 };
  replies.sendHeaders = { 'ssa-code': 'gz_tx_event_cancel' };
  ui.riskResult = null;
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /已取消人机验证/);

  replies.sendHeaders = {};
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /酷狗风控要求安全验证，但没拿到验证事件/);

  replies.sendHeaders = { 'ssa-code': 'gz_tx_event_x' };
  replies.riskInfo = { status: 1, data: { v_type: 32 } };
  ui.riskResult = { ticket: 'ticket-1', randstr: 'randstr-1' };
  await assert.rejects(() => auth.sendSmsCode('13800138000'), /短信安全验证/);
});

test('发码返回 20006 时轮换设备身份并重试一次', async () => {
  const { auth, requests, replies, storage } = loadPlugin();
  replies.sendSeq = [
    { status: 0, error_code: 20006, data: '验证码发送失败' },
    { status: 1 },
  ];
  replies.registerSeq = [
    { status: 1, data: { dfid: 'dfid-server-1' } },
    { status: 1, data: { dfid: 'dfid-server-2' } },
  ];
  const ok = await auth.sendSmsCode('13800138000');
  assert.equal(ok, true);
  const sendReqs = requests.filter((r) => r.url.includes('/v8/send_mobile_code'));
  assert.equal(sendReqs.length, 2);
  assert.equal(sendReqs[0].options.query.dfid, 'dfid-server-1');
  assert.equal(sendReqs[1].options.query.dfid, 'dfid-server-2');
  assert.equal(storage.get('device.v1').dfid, 'dfid-server-2');
  assert.equal(requests.filter((r) => r.url.includes('/risk/v3/r_register_dev')).length, 2);
});

test('短信登录与会话续期全部使用 HTTPS，短信登录成功后返回会话', async () => {
  const { auth, requests, secrets } = loadPlugin();
  const session = await auth.smsLogin('13800138000', '123456');
  assert.equal(session.userId, '4242');
  assert.equal(session.nickname, '测试用户');
  assert.equal(session.credentials.token, 'token-after-sms');
  assert.equal(session.credentials.loginClientVer, 11440);
  assert.ok(secrets.get('session'), '登录后应保存会话');
  const regReq = requests.find((r) => r.url.includes('/risk/v3/r_register_dev'));
  assert.ok(regReq, '短信登录前也应确保设备已注册');
  const verifyReq = requests.find((r) => r.url.includes('/v7/login_by_verifycode'));
  assert.ok(verifyReq, '应调用短信登录接口');
  assert.equal(new URL(verifyReq.url).protocol, 'https:');
  assert.equal(new URL(verifyReq.url).hostname, 'loginserviceretry.kugou.com');
  assert.equal(verifyReq.options.query.clientver, 11440);
  assert.match(verifyReq.options.headers['User-Agent'], /-11440-/);
  const verifyBody = JSON.parse(verifyReq.options.body);
  assert.equal(verifyBody.mobile, '13*****0', '短信登录外层手机号脱敏与 1.0.2 正式版一致：前 2 位 + 后 1 位');
  assert.equal(verifyBody.dfid, 'dfid-server-1');
  assert.equal(verifyBody.key, crypto.createHash('md5').update('3116LnT6xpN3khm36zse0QzvmgTZ3waWdRSA11440' + verifyBody.clienttime_ms).digest('hex'), '登录 key 必须与 11440 clientver 配套');
  assert.equal(verifyBody.pk, kugouRsaExpected({ clienttime_ms: verifyBody.clienttime_ms, key: 'h'.repeat(16) }), '短信登录 pk 同样必须右补零');
  assert.ok(!verifyReq.options.body.includes('13800138000'), '登录请求明文不应包含完整手机号');

  const before = requests.length;
  await auth.restoreSession({ token: 'old-token', userid: '4242', dfid: 'dfid-1', mid: 'mid-1', registered: true });
  const refreshed = await auth.refreshSession();
  assert.equal(refreshed.userId, '4242');
  const refreshReq = requests.slice(before).find((r) => r.url.includes('/v5/login_by_token'));
  assert.ok(refreshReq, '刷新会话应调用 login_by_token');
  assert.equal(new URL(refreshReq.url).protocol, 'https:');
  assert.equal(new URL(refreshReq.url).hostname, 'loginserviceretry.kugou.com');
  assert.equal(refreshReq.options.query.clientver, 11440, '旧扫码会话没有 loginClientVer 时保持 11440 续期');
  assert.equal(refreshReq.options.method, 'POST');

  await auth.restoreSession(session.credentials);
  const beforeSmsRefresh = requests.length;
  await auth.refreshSession();
  const smsRefresh = requests.slice(beforeSmsRefresh).find((r) => r.url.includes('/v5/login_by_token'));
  assert.ok(smsRefresh, '短信登录的会话也应能续期');
  assert.equal(smsRefresh.options.query.clientver, 11440, '短信登录签发的会话续期应沿用 11440');
  assert.match(smsRefresh.options.headers['User-Agent'], /-11440-/);
});

test('酷狗插件源码不包含明文 HTTP 接口地址', () => {
  assert.equal(/['"]http:\/\//i.test(pluginCode), false);
});
test('短信登录返回 34175 多账号时列出账号，选定后带 userid 重试成功', async () => {
  const { auth, requests, replies } = loadPlugin();
  replies.verifySeq = [
    {
      status: 0,
      error_code: 34175,
      data: {
        info_list: [
          { userid: '1001', nickname: '小可', p_grade: 8, pic: 'https://img.example.com/a.png' },
          { userid: 1002, nick_name: '小颂', p_grade: 0 },
        ],
      },
    },
    { status: 1, data: { token: 'token-picked', userid: '1002', nickname: '小颂' } },
  ];
  const selection = await auth.smsLogin('13800138000', '123456');
  assert.equal(selection.selectionRequired, true);
  assert.deepEqual(selection.accounts, [
    { userId: '1001', nickname: '小可', avatarUrl: 'https://img.example.com/a.png', level: 8 },
    { userId: '1002', nickname: '小颂' },
  ]);
  const session = await auth.smsLogin('13800138000', '123456', '1002');
  assert.equal(session.userId, '1002');
  assert.equal(session.credentials.token, 'token-picked');
  const verifyReqs = requests.filter((r) => r.url.includes('/v7/login_by_verifycode'));
  assert.equal(verifyReqs.length, 2);
  assert.equal('userid' in JSON.parse(verifyReqs[0].options.body), false);
  assert.equal(JSON.parse(verifyReqs[1].options.body).userid, '1002');
});

test('短信登录 34175 但缺少账号列表时给出明确提示', async () => {
  const { auth, replies } = loadPlugin();
  replies.verify = { status: 0, error_code: 34175, data: {} };
  await assert.rejects(
    () => auth.smsLogin('13800138000', '123456'),
    (err) => /多个酷狗账号/.test(err.message) && /扫码登录/.test(err.message),
  );
});
