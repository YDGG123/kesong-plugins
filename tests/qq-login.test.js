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


function mqttVarInt(value) {
  const out = [];
  let n = value;
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}

function mqttUtf8(text) {
  const body = Buffer.from(String(text), 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(body.length);
  return Buffer.concat([len, body]);
}

function mqttPacket(first, body) {
  return Buffer.concat([Buffer.from([first]), mqttVarInt(body.length), body]);
}

function mqttPropUser(key, value) {
  return Buffer.concat([Buffer.from([0x26]), mqttUtf8(key), mqttUtf8(value)]);
}

function mqttPropUtf8(id, value) {
  return Buffer.concat([Buffer.from([id]), mqttUtf8(value)]);
}

function mqttConnack(reason, props) {
  const body = Buffer.concat([
    Buffer.from([0x00, reason]),
    mqttVarInt(props.length),
    props,
  ]);
  return mqttPacket(0x20, body);
}

function mqttPublish(topic, userProps, payload) {
  const propParts = [];
  for (const [k, v] of Object.entries(userProps || {})) {
    propParts.push(mqttPropUser(k, v));
  }
  const props = Buffer.concat(propParts);
  const payloadBytes = Buffer.from(JSON.stringify(payload == null ? {} : payload), 'utf8');
  return mqttPacket(
    0x30,
    Buffer.concat([mqttUtf8(topic), mqttVarInt(props.length), props, payloadBytes]),
  );
}

function mqttPacketType(bytes) {
  return bytes[0] >> 4;
}

function containsBytes(haystack, needle) {
  return Buffer.from(haystack).includes(Buffer.from(needle));
}

function makeHarness(options = {}) {
  const now = Date.now();
  const wsConfig = Object.assign({
    redirect: true,
    serverReference: '11.168.20.221:29001',
    redirectForever: false,
    subackCode: 0,
    failOpenCount: 0,
    hangOpen: false,
  }, options.ws || {});
  const storage = new Map([['device.v1', baseDevice(now)]]);
  const secrets = new Map();
  const requests = [];
  const wsEvents = { opened: [], sent: [], closed: [], closeCalls: [], connections: new Map(), hangResolvers: [] };
  let wsSeq = 0;
  const replies = {
    createQr: {
      item: {
        code: 0,
        data: {
          qrcode: 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64'),
          qrcodeID: 'qr-app-1',
          expiresIn: 900,
        },
      },
    },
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
    },
    daily: { code: 0, songlist: [] },
    guessBatches: [],
    radioConfig: {
      code: 0,
      TopConfigList: [
        { Id: 17, Name: '探索模式', Pic: 'https://y.qq.com/explore.png', Ext: { pool_id: '1001', ShowName: '探索', PicLight: 'https://y.qq.com/explore-light.png' } },
        { Id: 18, Name: '默认模式', Pic: 'https://y.qq.com/default.png', Ext: { pool_id: '1000', ShowName: '默认' } },
        { Id: 19, Name: '熟悉模式', Ext: { pool_id: '1002', ShowName: '熟悉' } },
      ],
      ConfigList: [
        { Id: 15, Name: '动感DJ', Pic: 'http://y.qq.com/dj.png', Ext: { pool_id: '4056', ShowName: '动感DJ' } },
        { Id: 16, Name: '重复DJ', Ext: { pool_id: '4056' } },
        { Id: 20, Name: '坏数据', Ext: { pool_id: 'abc' } },
        { Id: 21, Name: '缺池子', Ext: {} },
        { Id: 22, Name: '  ', Ext: { pool_id: '9999' } },
      ],
      SelectConfigList: [],
      Ext: { scene_sub_title: '晚上好呀' },
    },
    recommendErrorCode: null,
    recommendPlaylistFeed: [],
    dislikePages: [],
    dislikeWrite: { Retcode: 0 },
    dislikeEnvelopeError: null,
    playlistSearchPages: [],
    playlistSearchErrorCode: null,
    publicDiss: {},
    publicDissError: null,
    cdinfo: {},
    cdinfoError: null,
    qrcLyric: { code: 0, data: { qrc: 1, lyric: '' } },
    qrcError: null,
    lrcLyric: '',
    lrcError: null,
  };

  const host = {
    net: {
      fetch: async (url, options = {}) => {
        const rawBody = typeof options.body === 'string' ? options.body : null;
        const body = options.json || (rawBody != null ? JSON.parse(rawBody) : null);
        requests.push({ url, options, body, rawBody });
        const urlText = String(url);
        const isSignedFeedback = urlText.includes('musics.fcg?') && body &&
          body.req_0 && body.req_0.module === 'music.feedback.FeedbackBlack';
        if (urlText.includes('fcg_ucc_getcdinfo_byids_cp.fcg')) {
          if (replies.cdinfoError) throw replies.cdinfoError;
          const disstid = String((options.query && options.query.disstid) || '');
          const entry = replies.cdinfo[disstid] || { code: -1, cdnum: 0, cdlist: [] };
          return response(200, entry);
        }
        if (urlText.includes('fcg_query_lyric_new.fcg')) {
          if (replies.lrcError) throw replies.lrcError;
          return response(200, { lyric: replies.lrcLyric });
        }
        if (body && body['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo']) {
          if (replies.qrcError) throw replies.qrcError;
          return response(200, {
            'music.musichallSong.PlayLyricInfo.GetPlayLyricInfo': replies.qrcLyric,
          });
        }
        if (!urlText.includes('musicu.fcg') && !isSignedFeedback) {
          throw new Error('unexpected network request: ' + url);
        }
        const req = body && body.req_0 ? body.req_0 : {};
        if (req.module === 'music.login.LoginServer' && req.method === 'CreateQRCode') {
          return response(200, { code: 0, req_0: replies.createQr.item });
        }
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
        if (req.module === 'music.search.SearchCgiService' && req.method === 'DoSearchForQQMusicMobile') {
          if (replies.playlistSearchErrorCode != null) {
            return response(200, { code: 0, req_0: { code: replies.playlistSearchErrorCode, data: null } });
          }
          const data = replies.playlistSearchPages.length
            ? replies.playlistSearchPages.shift()
            : { body: { item_songlist: [], totalnum: 0 } };
          return response(200, { code: 0, req_0: { code: 0, data } });
        }
        if (replies.recommendErrorCode != null) {
          return response(200, { code: 0, req_0: { code: replies.recommendErrorCode, data: null } });
        }
        if (req.module === 'music.playlist.PlaylistSquare' && req.method === 'GetRecommendFeed') {
          const payload = replies.recommendPlaylistFeed.length
            ? replies.recommendPlaylistFeed.shift()
            : { Msg: '', List: [] };
          return response(200, { code: 0, req_0: { code: 0, data: payload } });
        }
        if (req.module === 'music.srfDissInfo.DissInfo' && req.method === 'CgiGetDiss') {
          if (replies.publicDissError) throw replies.publicDissError;
          const pid = String(req.param && req.param.disstid);
          const entry = replies.publicDiss[pid] || {
            code: -100006, msg: 'get diss info from tmem error',
          };
          if (entry.code !== 0) {
            return response(200, { code: 0, req_0: { code: 0, data: entry } });
          }
          const all = Array.isArray(entry.songlist) ? entry.songlist : [];
          const begin = Number(req.param.song_begin) || 0;
          const num = Number(req.param.song_num) || 0;
          const dirinfo = Object.assign({ id: Number(pid), songnum: all.length }, entry.dirinfo || {});
          const data = Object.assign({}, entry, {
            dirinfo,
            songlist: all.slice(begin, begin + num),
          });
          return response(200, { code: 0, req_0: { code: 0, data } });
        }
        if (req.module === 'music.srfDissInfo.aiDissInfo' && req.method === 'uniform_get_Dissinfo') {
          return response(200, { code: 0, req_0: { code: 0, data: replies.daily } });
        }
        if (req.module === 'music.startup.RadioConfig' && req.method === 'GetRadioSceneConfigs') {
          if (replies.radioConfig instanceof Error) throw replies.radioConfig;
          return response(200, { code: 0, req_0: { code: 0, data: replies.radioConfig } });
        }
        if (req.module === 'music.radioProxy.MbTrackRadioSvr' && req.method === 'get_radio_track') {
          const payload = replies.guessBatches.length
            ? replies.guessBatches.shift()
            : { tracks: [] };
          return response(200, { code: 0, req_0: { code: 0, data: payload } });
        }
        if (req.module === 'music.feedback.FeedbackBlack' && urlText.includes('musics.fcg?')) {
          assert.equal(typeof rawBody, 'string', '签名路必须以原始字符串发送请求体');
          const querySign = new URL(url).searchParams.get('sign');
          assert.equal(querySign, expectedZzcSign(rawBody), 'zzc 签名必须覆盖实际发送的字节');
        }
        if (req.module === 'music.feedback.FeedbackBlack' && replies.dislikeEnvelopeError) {
          const err = replies.dislikeEnvelopeError;
          return response(200, { code: err.code, req_0: err.hasItem ? { code: err.code, data: {} } : undefined });
        }
        if (req.module === 'music.feedback.FeedbackBlack' && req.method === 'GetDislikeList') {
          const page = replies.dislikePages.length
            ? replies.dislikePages.shift()
            : { Retcode: 0, Songs: [] };
          return response(200, { code: 0, req_0: { code: 0, data: page } });
        }
        if (req.module === 'music.feedback.FeedbackBlack' &&
            (req.method === 'AddDislike' || req.method === 'CancelDislike')) {
          const data = replies.dislikeWrite instanceof Error
            ? null
            : replies.dislikeWrite;
          if (replies.dislikeWrite instanceof Error) throw replies.dislikeWrite;
          return response(200, { code: 0, req_0: { code: 0, data } });
        }
        throw new Error('unexpected module: ' + req.module + '/' + req.method);
      },
      cookies: { clear: async () => {} },
      websocket: {
        async open(url, opts) {
          wsEvents.opened.push({ url, opts });
          if (wsConfig.failOpenCount > 0) {
            wsConfig.failOpenCount--;
            throw new Error('网络连接失败');
          }
          if (wsConfig.hangOpen) {
            return await new Promise((resolve) => {
              wsEvents.hangResolvers.push(resolve);
            });
          }
          const id = 'ws-' + (++wsSeq);
          wsEvents.connections.set(id, {
            id, url, opts, inbox: [], closed: false,
          });
          return id;
        },
        async send(id, data) {
          const entry = wsEvents.connections.get(id);
          assert.ok(entry, 'WebSocket 连接应存在：' + id);
          assert.equal(entry.closed, false, 'WebSocket 连接不应已关闭');
          const bytes = new Uint8Array(data);
          wsEvents.sent.push({ id, url: entry.url, bytes });
          const type = bytes[0] >> 4;
          if (type === 1) {
            const path = new URL(entry.url).pathname;
            const shouldRedirect = wsConfig.redirect && (wsConfig.redirectForever || path === '/ws/handshake');
            if (shouldRedirect) {
              const props = Buffer.concat([
                mqttPropUtf8(0x1c, wsConfig.serverReference),
                mqttPropUser('server', 'mqtt-node'),
                Buffer.from([0x13, 0x00, 0x2d]),
              ]);
              entry.inbox.push(mqttConnack(0x9d, props));
            } else {
              entry.inbox.push(mqttConnack(0x00, Buffer.alloc(0)));
            }
          } else if (type === 8) {
            entry.inbox.push(mqttPacket(0x90, Buffer.from([0x00, 0x01, 0x00, wsConfig.subackCode])));
          } else if (type === 12) {
            entry.inbox.push(Buffer.from([0xd0, 0x00]));
          }
        },
        async receive(id, timeoutMs) {
          const entry = wsEvents.connections.get(id);
          if (!entry || entry.closed) return { type: 'closed', code: 1000, reason: '' };
          if (entry.inbox.length > 0) {
            return { type: 'message', binary: true, data: new Uint8Array(entry.inbox.shift()) };
          }
          return { type: 'timeout' };
        },
        async close(id) {
          wsEvents.closeCalls.push(id);
          const entry = wsEvents.connections.get(id);
          if (!entry) return false;
          if (!entry.closed) {
            entry.closed = true;
            wsEvents.closed.push(id);
          }
          return true;
        },
      },
    },
    codec: {
      base64: {
        encode: async (bytes) => {
          if (bytes && bytes.hex) return Buffer.from(String(bytes.hex), 'hex').toString('base64');
          return Buffer.from(bytes).toString('base64');
        },
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'base64')),
      },
      utf8: {
        encode: async (text) => new Uint8Array(Buffer.from(String(text), 'utf8')),
        decode: async (bytes) => Buffer.from(bytes).toString('utf8'),
      },
      zlib: {
        decompress: async (bytes) => new Uint8Array(
          require('node:zlib').inflateSync(Buffer.from(bytes)),
        ),
      },
      hex: {
        encode: async (bytes) => {
          const buf = Buffer.from(bytes);
          return buf.toString('hex');
        },
        decode: async (text) => new Uint8Array(
          Buffer.from(String(text).replace(/\s+/g, ''), 'hex'),
        ),
      },
    },
    crypto: {
      sha1: async (data, output) => {
        assert.equal(output || 'hex', 'hex');
        const buf = Buffer.isBuffer(data) ? data
          : data && data.hex ? Buffer.from(String(data.hex), 'hex')
            : Buffer.from(data);
        return require('crypto').createHash('sha1').update(buf).digest('hex');
      },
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
  const search = host.sources.registered.capabilities['search@1'];
  const recs = host.sources.registered.capabilities['recommendations@1'];
  const mut = host.sources.registered.capabilities['mutations@1'];
  const lyrics = host.sources.registered.capabilities['lyrics@1'];
  function pushWsMessage(bytes, opts = {}) {
    const ids = Array.from(wsEvents.connections.keys()).filter((id) => !wsEvents.connections.get(id).closed);
    assert.ok(ids.length > 0, '应有活动的 WebSocket 连接');
    const entry = wsEvents.connections.get(ids[ids.length - 1]);
    const buf = Buffer.from(bytes);
    if (opts.split) {
      const mid = Math.max(1, Math.floor(buf.length / 2));
      entry.inbox.push(buf.subarray(0, mid), buf.subarray(mid));
    } else {
      entry.inbox.push(buf);
    }
    return entry;
  }
  function activeWsEntry() {
    const ids = Array.from(wsEvents.connections.keys()).filter((id) => !wsEvents.connections.get(id).closed);
    return ids.length ? wsEvents.connections.get(ids[ids.length - 1]) : null;
  }
  return {
    host, storage, secrets, requests, replies, auth, search, recs, mut, lyrics,
    wsEvents, wsConfig, pushWsMessage, activeWsEntry,
  };
}


function expectedZzcSign(bodyText) {
  const digest = require('crypto').createHash('sha1').update(Buffer.from(bodyText, 'utf8')).digest();
  const hex = digest.toString('hex').toUpperCase();
  const head = [23, 14, 6, 36, 16, 7, 19];
  const tail = [16, 1, 32, 12, 19, 27, 8, 5];
  const mask = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];
  let out = 'zzc';
  for (const i of head) out += hex[i];
  const mixed = Buffer.from(Array.from({ length: 20 }, (_, i) => digest[i] ^ mask[i]));
  for (const ch of mixed.toString('base64')) {
    if (ch !== '=' && ch !== '/' && ch !== '+') out += ch;
  }
  for (const i of tail) out += hex[i];
  return out.toLowerCase();
}

function expectedHash33(value, initial) {
  let result = initial || 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i++) result += (result << 5) + text.charCodeAt(i);
  return result & 0x7fffffff;
}

function signedFeedbackCalls(h) {
  return h.requests.filter((r) => String(r.url).includes('musics.fcg?') &&
    r.body && r.body.req_0 && r.body.req_0.module === 'music.feedback.FeedbackBlack');
}

test('登录方式包含微信扫码、手机 QQ 扫码、QQ 音乐 App 扫码与手机号验证码', () => {
  const h = makeHarness();
  assert.deepEqual(
    h.auth.getLoginMethods().map((m) => [m.id, m.kind, m.label]),
    [
      ['wechat', 'qr', '微信扫码'],
      ['qq', 'qr', '手机 QQ 扫码'],
      ['qqmusic', 'qr', 'QQ 音乐 App 扫码'],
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

test('QQ 音乐 App 扫码：创建二维码并走 MQTT 重定向与订阅（带属性解析）', async () => {
  const h = makeHarness();
  const ticket = await h.auth.createQrLogin('qqmusic');
  assert.equal(ticket.qrId, 'qr-app-1');
  assert.equal(ticket.methodId, 'qqmusic');
  assert.equal(ticket.message, '请用 QQ 音乐 App 扫码登录');
  assert.equal(ticket.pollIntervalMs, 1500);
  assert.equal(ticket.expiresInMs, 900000);
  assert.ok(ticket.imageDataUrl.startsWith('data:image/png;base64,'));

  const createCall = h.requests.at(-1);
  assert.equal(createCall.body.req_0.module, 'music.login.LoginServer');
  assert.equal(createCall.body.req_0.method, 'CreateQRCode');
  assert.deepEqual(createCall.body.req_0.param, {
    tmeAppID: 'qqmusic',
    ct: 11,
    cv: 20090008,
  });
  assert.equal(createCall.body.comm.ct, 23);
  assert.equal(createCall.body.comm.cv, 0);

  const first = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.deepEqual(first, { status: 'pending', message: '请用 QQ 音乐 App 扫码登录' });

  assert.equal(h.wsEvents.opened.length, 2);
  assert.equal(h.wsEvents.opened[0].url, 'wss://mu.y.qq.com:443/ws/handshake');
  assert.equal(h.wsEvents.opened[1].url, 'wss://mu.y.qq.com:443/ws/handshake/11.168.20.221:29001');
  for (const open of h.wsEvents.opened) {
    assert.deepEqual(open.opts.protocols, ['mqtt']);
    assert.equal(open.opts.headers.Origin, 'https://y.qq.com');
    assert.equal(open.opts.headers.Referer, 'https://y.qq.com/');
    assert.ok(open.opts.headers['User-Agent'].includes('Chrome/'));
  }

  const firstWsId = h.wsEvents.opened.length >= 1 ? 'ws-1' : '';
  assert.deepEqual(h.wsEvents.closed, [firstWsId]);
  const sentByFirst = h.wsEvents.sent.filter((s) => s.id === firstWsId);
  assert.equal(sentByFirst.length, 1);
  assert.equal(mqttPacketType(sentByFirst[0].bytes), 1);
  const connectBytes = Buffer.from(sentByFirst[0].bytes);
  for (const expected of ['MQTT', 'pass', 'tmeAppID', 'qqmusic', 'business', 'management',
    'hashTag', 'qr-app-1', 'clientTag', 'management.user', 'userID']) {
    assert.ok(containsBytes(connectBytes, expected), 'CONNECT 应包含 ' + expected);
  }

  const secondWsId = 'ws-2';
  const sentBySecond = h.wsEvents.sent.filter((s) => s.id === secondWsId);
  assert.equal(sentBySecond.length, 2);
  assert.equal(mqttPacketType(sentBySecond[0].bytes), 1);
  assert.equal(mqttPacketType(sentBySecond[1].bytes), 8);
  const subscribeBytes = Buffer.from(sentBySecond[1].bytes);
  assert.ok(containsBytes(subscribeBytes, 'management.qrcode_login/qr-app-1'));
  assert.ok(containsBytes(subscribeBytes, 'authorization'));
  assert.ok(containsBytes(subscribeBytes, 'tmelogin'));
  assert.ok(containsBytes(subscribeBytes, 'pubsub'));
  assert.ok(containsBytes(subscribeBytes, 'unicast'));
  assert.equal(h.activeWsEntry().id, secondWsId);
});

test('QQ 音乐 App 扫码：扫码提醒、成功换取凭证并保存会话', async () => {
  const h = makeHarness();
  const ticket = await h.auth.createQrLogin('qqmusic');
  await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);

  const topic = 'management.qrcode_login/qr-app-1';
  h.pushWsMessage(mqttPublish(topic, { type: 'scanned' }, {}), { split: true });
  const scanned = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.deepEqual(scanned, { status: 'pending', message: '已扫码，请在 QQ 音乐 App 上确认登录' });

  // 后续轮询仍保持“已扫码待确认”，不能退回“等待扫码”。
  const stillPending = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.equal(stillPending.message, '已扫码，请在 QQ 音乐 App 上确认登录');

  h.pushWsMessage(mqttPublish(topic, { type: 'cookies' }, {
    cookies: {
      qqmusic_uin: { value: '10001' },
      qqmusic_key: { value: 'W_X_APP_KEY' },
    },
  }));
  const confirmed = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.session.userId, '10001');
  assert.equal(confirmed.session.nickname, '短信用户');
  assert.equal(confirmed.session.membershipLabel, '绿钻会员');
  assert.equal(confirmed.session.credentials.credential.musickey, 'W_X_TEST_KEY');
  assert.equal(confirmed.session.credentials.credential.loginType, 2);

  const loginCall = h.requests.find((r) => r.body && r.body.req_0 && r.body.req_0.method === 'Login');
  assert.deepEqual(loginCall.body.req_0.param, {
    musicid: 10001,
    qrCodeID: 'qr-app-1',
    token: 'W_X_APP_KEY',
  });
  assert.equal(loginCall.body.comm.tmeLoginType, 6);
  assert.equal(loginCall.body.req_0.param.qrCodeID, 'qr-app-1');
  assert.equal(h.wsEvents.closed.length, 2);

  const after = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.deepEqual(after, { status: 'cancelled', message: '二维码已失效，请重新获取' });
});

test('QQ 音乐 App 扫码：取消、过期、失败与凭据缺失事件都会收尾并关闭连接', async () => {
  const cases = [
    ['canceled', { status: 'cancelled', message: '已取消 QQ 音乐 App 扫码登录' }],
    ['timeout', { status: 'expired', message: '二维码已过期' }],
    ['loginFailed', { status: 'cancelled', message: 'QQ 音乐 App 登录失败，请重新扫码' }],
    ['cookies', { status: 'cancelled', message: '获取登录凭据失败，请重新扫码' }],
  ];
  for (const [eventType, expected] of cases) {
    const h = makeHarness();
    const ticket = await h.auth.createQrLogin('qqmusic');
    await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    const payload = eventType === 'cookies'
      ? { cookies: { qqmusic_uin: { value: '10001' } } }
      : { reason: 'test' };
    h.pushWsMessage(mqttPublish('management.qrcode_login/qr-app-1', { type: eventType }, payload));
    const result = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    assert.deepEqual(result, expected, '事件 ' + eventType);
    assert.equal(h.activeWsEntry(), null, '事件 ' + eventType + ' 后连接应关闭');
    const after = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    assert.equal(after.status, 'cancelled');
  }
});

test('QQ 音乐 App 扫码：cancelLogin 不传票据时关闭全部连接；按票据取消只清对应票据', async () => {
  const h = makeHarness();
  const ticket = await h.auth.createQrLogin('qqmusic');
  await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.ok(h.activeWsEntry());

  await h.auth.cancelLogin();
  assert.equal(h.activeWsEntry(), null);
  const afterCancel = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.deepEqual(afterCancel, { status: 'cancelled', message: '二维码已失效，请重新获取' });

  await h.auth.cancelLogin('not-exist');
  await h.auth.cancelLogin(ticket.qrId);
});

test('QQ 音乐 App 扫码：连接失败后下次轮询会重连', async () => {
  const h = makeHarness({ ws: { failOpenCount: 1 } });
  const ticket = await h.auth.createQrLogin('qqmusic');
  await assert.rejects(
    h.auth.pollQrLogin(ticket.qrId, ticket.methodId),
    /QQ 音乐登录连接失败：网络连接失败/,
  );
  const retried = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
  assert.deepEqual(retried, { status: 'pending', message: '请用 QQ 音乐 App 扫码登录' });
  assert.equal(h.wsEvents.opened.length, 3);
  assert.equal(h.wsEvents.opened[2].url, 'wss://mu.y.qq.com:443/ws/handshake/11.168.20.221:29001');
});

test('QQ 音乐 App 扫码：重定向上限、非法重定向地址与订阅拒绝都会报错并关闭连接', async () => {
  {
    const h = makeHarness({ ws: { redirectForever: true } });
    const ticket = await h.auth.createQrLogin('qqmusic');
    await assert.rejects(
      h.auth.pollQrLogin(ticket.qrId, ticket.methodId),
      /重定向次数过多/,
    );
    assert.equal(h.wsEvents.opened.length, 4);
    assert.equal(h.wsEvents.closed.length, 4);
    assert.equal(h.activeWsEntry(), null);
  }
  {
    const h = makeHarness({ ws: { serverReference: 'evil.example.com/redirect' } });
    const ticket = await h.auth.createQrLogin('qqmusic');
    await assert.rejects(
      h.auth.pollQrLogin(ticket.qrId, ticket.methodId),
      /重定向地址异常/,
    );
    assert.equal(h.wsEvents.closed.length, 1);
  }
  {
    const h = makeHarness({ ws: { subackCode: 0x80 } });
    const ticket = await h.auth.createQrLogin('qqmusic');
    await assert.rejects(
      h.auth.pollQrLogin(ticket.qrId, ticket.methodId),
      /订阅被拒绝/,
    );
    assert.equal(h.wsEvents.closed.length, 2);
  }
});

test('QQ 音乐 App 扫码：旧宿主缺少 WebSocket 能力与二维码缺失时报可读错误', async () => {
  const oldHost = makeHarness();
  delete oldHost.host.net.websocket;
  await assert.rejects(
    oldHost.auth.createQrLogin('qqmusic'),
    /当前可颂音乐版本不支持 QQ 音乐 App 扫码/,
  );

  const h = makeHarness();
  h.replies.createQr.item.data.qrcode = '';
  await assert.rejects(h.auth.createQrLogin('qqmusic'), /二维码获取失败/);
  h.replies.createQr.item.data.qrcode = 'data:image/png;base64,' + Buffer.from('not-an-image').toString('base64');
  await assert.rejects(h.auth.createQrLogin('qqmusic'), /二维码格式异常/);
});

test('QQ 音乐 App 扫码：长连接空闲时按服务端保活间隔发送 PINGREQ', async () => {
  const h = makeHarness({ ws: { redirect: false } });
  const ticket = await h.auth.createQrLogin('qqmusic');
  const realNow = Date.now;
  const base = realNow();
  let offset = 0;
  Date.now = () => base + offset;
  try {
    const first = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    assert.equal(first.status, 'pending');
    assert.equal(h.wsEvents.opened.length, 1);
    assert.equal(h.wsEvents.closed.length, 0);

    const before = h.wsEvents.sent.length;
    offset = 30000;
    const idle = await h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    assert.equal(idle.status, 'pending');
    const sentAfter = h.wsEvents.sent.slice(before);
    assert.ok(sentAfter.some((item) => mqttPacketType(item.bytes) === 12),
      '空闲超过保活间隔后应发送 PINGREQ');
    assert.equal(h.activeWsEntry() !== null, true);

    // PINGRESP 已被消费，不会误判为断开。
    await h.auth.cancelLogin();
    assert.equal(h.activeWsEntry(), null);
  } finally {
    Date.now = realNow;
  }
});

test('QQ 音乐 App 扫码：WebSocket 握手挂起会超时报错，迟到连接会被关闭', async () => {
  const h = makeHarness({ ws: { hangOpen: true } });
  const ticket = await h.auth.createQrLogin('qqmusic');
  const realSetTimeout = global.setTimeout;
  let timerFn = null;
  global.setTimeout = (fn, ms) => {
    timerFn = fn;
    return 123;
  };
  try {
    const pending = h.auth.pollQrLogin(ticket.qrId, ticket.methodId);
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(timerFn, '应注册连接超时计时器');
    timerFn();
    await assert.rejects(pending, /QQ 音乐登录连接超时/);
  } finally {
    global.setTimeout = realSetTimeout;
  }
  assert.equal(h.wsEvents.hangResolvers.length, 1);
  h.wsEvents.hangResolvers[0]('ws-late');
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(h.wsEvents.closeCalls.includes('ws-late'), '迟到的 WebSocket 连接应被关闭');
});


function sampleTrack(mid, name, extra = {}) {
  return Object.assign({
    mid,
    id: 100000 + mid.length,
    name,
    singer: [{ name: '测试歌手' }],
    album: { mid: 'alb' + mid, name: '测试专辑' },
    interval: 201,
    pay: { pay_play: 0 },
    file: { size_flac: 0, size_320mp3: 0 },
  }, extra);
}

test('推荐能力声明：猜你喜欢个人频道与模式目录接口', async () => {
  const h = makeHarness();
  assert.equal(typeof h.recs.getDailySongs, 'function');
  assert.equal(typeof h.recs.getFmChannels, 'function');
  assert.equal(typeof h.recs.getRecommendationEntries, 'function');
  assert.equal(typeof h.recs.getFmOptions, 'function');
  assert.equal(typeof h.recs.getFmTracks, 'function');
  assert.equal(typeof h.recs.reportFmFeedback, 'function');
  assert.equal(typeof h.recs.getRecommendedPlaylists, 'function');
  const entries = await h.recs.getRecommendationEntries();
  assert.deepEqual(entries.map((e) => [e.id, e.name, e.personal, e.icon]), [
    ['guess', '猜你喜欢', true, 'heart'],
  ]);
  assert.deepEqual((await h.recs.getFmChannels()).map((e) => e.id), ['guess']);
});

test('猜你喜欢模式目录：解析听歌模式与音乐风格，去重过滤无效项并默认选中默认模式', async () => {
  const h = makeHarness();
  await assert.rejects(() => h.recs.getFmOptions('guess'), /重新登录/);
  await h.auth.smsLogin('13800138000', '123456');
  const catalog = await h.recs.getFmOptions('guess');
  assert.equal(catalog.subtitle, '晚上好呀');
  assert.equal(catalog.selectedId, '1000');
  assert.equal(catalog.groups.length, 2);
  assert.deepEqual(catalog.groups[0].id, 'mode');
  assert.equal(catalog.groups[0].title, '听歌模式');
  assert.equal(catalog.groups[0].layout, 'chips');
  assert.deepEqual(catalog.groups[0].options.map((o) => [o.id, o.name, o.hint, o.iconUrl]), [
    ['1001', '探索模式', '探索', 'https://y.qq.com/explore.png'],
    ['1000', '默认模式', '默认', 'https://y.qq.com/default.png'],
    ['1002', '熟悉模式', '熟悉', ''],
  ]);
  assert.equal(catalog.groups[1].id, 'scene');
  assert.equal(catalog.groups[1].layout, 'grid');
  assert.deepEqual(catalog.groups[1].options.map((o) => [o.id, o.name, o.iconUrl]), [
    ['4056', '动感DJ', 'https://y.qq.com/dj.png'],
  ]);
  const req = h.requests.find((r) => r.body.req_0.method === 'GetRadioSceneConfigs');
  assert.equal(req.body.req_0.module, 'music.startup.RadioConfig');
  assert.match(req.body.req_0.param.Ext.client_time, /^\d+$/);
  assert.match(req.options.headers.Cookie, /uin=10001/);
});

test('猜你喜欢模式目录：按服务端选中项优先，目录为空时明确报错，非法频道拒绝', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.radioConfig.SelectConfigList = [{ Id: 15 }];
  assert.equal((await h.recs.getFmOptions('guess')).selectedId, '4056');
  h.replies.radioConfig.TopConfigList = [];
  h.replies.radioConfig.ConfigList = [];
  await assert.rejects(() => h.recs.getFmOptions('guess'), /暂时没有可选的听歌模式/);
  await assert.rejects(() => h.recs.getFmOptions('unknown'), /不支持的 QQ 音乐 FM 频道/);
});

test('猜你喜欢取歌：默认电台 99，选中模式或风格时带 ext.scene_id，反馈沿用当前选项', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.guessBatches = [
    { tracks: [sampleTrack('guess1', '猜一'), sampleTrack('guess2', '猜二')] },
    { tracks: [sampleTrack('guess3', '猜三')] },
    { tracks: [sampleTrack('guess4', '猜四')] },
  ];
  const first = await h.recs.getFmTracks('guess');
  assert.deepEqual(first.items.map((s) => s.id), ['guess1', 'guess2']);
  assert.equal(first.hasMore, true);
  const next = await h.recs.reportFmFeedback(
    { id: 'guess1' },
    { mode: 'guess', action: 'play', optionId: '1000' },
  );
  assert.deepEqual(next.map((s) => s.id), ['guess3']);
  const scene = await h.recs.getFmTracks('guess', '4056');
  assert.deepEqual(scene.items.map((s) => s.id), ['guess4']);
  const guessReqs = h.requests.filter((r) => r.body.req_0.method === 'get_radio_track');
  assert.equal(guessReqs.length, 3);
  assert.deepEqual(guessReqs[0].body.req_0.param, { id: 99, firstplay: 1, num: 15 });
  assert.deepEqual(guessReqs[1].body.req_0.param, {
    id: 99, firstplay: 1, num: 15, ext: { scene_id: '1000' },
  });
  assert.deepEqual(guessReqs[2].body.req_0.param, {
    id: 99, firstplay: 1, num: 15, ext: { scene_id: '4056' },
  });
  await assert.rejects(() => h.recs.getFmTracks('guess', 'not-a-pool'), /不支持的听歌模式或音乐风格/);
  await assert.rejects(() => h.recs.getFmTracks('radar'), /不支持的 QQ 音乐 FM 频道/);
  assert.equal(await h.recs.reportFmFeedback({ id: 'x' }, { mode: 'radar' }).then((v) => v.length), 0);
});

test('推荐接口凭证失效统一转为重新登录错误', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.recommendErrorCode = 1000;
  await assert.rejects(() => h.recs.getFmOptions('guess'), /重新登录/);
  await assert.rejects(() => h.recs.getFmTracks('guess', '1000'), /重新登录/);
  await assert.rejects(() => h.recs.getDailySongs(), /重新登录/);
  h.replies.recommendErrorCode = null;
});

test('推荐歌单：读取歌单广场推荐 feed、去重并映射为公开歌单 DTO', async () => {
  const h = makeHarness();
  await assert.rejects(() => h.recs.getRecommendedPlaylists(), /重新登录/);
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.recommendPlaylistFeed = [{
    Msg: '',
    List: [
      {
        Playlist: {
          basic: {
            tid: 7342221349,
            title: '一网打尽！抖音最热门BGM',
            desc: '精选热门 BGM<br>持续更新 &amp; 推荐',
            cover: {
              small_url: 'http://qpic.y.qq.com/small.jpg',
              medium_url: 'http://qpic.y.qq.com/medium.jpg',
              big_url: 'https://qpic.y.qq.com/big.jpg',
            },
            creator: { nick: '是亦辰哟' },
            song_cnt: 714,
            play_cnt: 43052950,
          },
        },
      },
      {
        Playlist: {
          basic: {
            tid: '7342221349',
            title: '重复歌单',
            cover: { medium_url: 'https://qpic.y.qq.com/dup.jpg' },
          },
        },
      },
      { Playlist: { basic: { tid: 'abc', title: '非法歌单 id' } } },
      { Playlist: { basic: { tid: 123, title: '   ' } } },
      { Playlist: { content: { v_item: [] } } },
      {
        Playlist: {
          basic: {
            tid: 7990883804,
            title: '百首爆火热歌',
            desc: '',
            cover: { small_url: 'http://qpic.y.qq.com/second.jpg' },
            creator: { nick: '风筝从云里来' },
            song_cnt: 495,
            play_cnt: 9191986,
          },
        },
      },
    ],
  }];
  const list = await h.recs.getRecommendedPlaylists();
  assert.deepEqual(list.map((item) => item.id), ['7342221349', '7990883804']);
  const first = list[0];
  assert.equal(first.name, '一网打尽！抖音最热门BGM');
  assert.equal(first.coverUrl, 'https://qpic.y.qq.com/medium.jpg');
  assert.equal(first.creator, '是亦辰哟');
  assert.equal(first.trackCount, 714);
  assert.equal(first.playCount, 43052950);
  assert.equal(first.description, '精选热门 BGM 持续更新 & 推荐');
  assert.deepEqual(first.data, { dissid: '7342221349' });
  assert.equal(list[1].coverUrl, 'https://qpic.y.qq.com/second.jpg');
  assert.equal(list[1].creator, '风筝从云里来');
  const feedReqs = h.requests.filter(
    (r) => r.body && r.body.req_0 && r.body.req_0.module === 'music.playlist.PlaylistSquare',
  );
  assert.equal(feedReqs.length, 1);
  assert.equal(feedReqs[0].body.req_0.method, 'GetRecommendFeed');
  assert.deepEqual(feedReqs[0].body.req_0.param, { From: 0, Size: 12 });
  assert.equal(feedReqs[0].body.comm.ct, 24);
  assert.equal(feedReqs[0].body.comm.cv, 0);
});

test('推荐歌单：连续刷新轮换 GetRecommendFeed 的 From 偏移并持久化', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  for (let i = 0; i < 5; i++) {
    h.replies.recommendPlaylistFeed = [{
      Msg: '',
      List: [{
        Playlist: {
          basic: {
            tid: 9000 + i,
            title: '歌单 ' + i,
            cover: { medium_url: 'https://qpic.y.qq.com/' + i + '.jpg' },
          },
        },
      }],
    }];
    const list = await h.recs.getRecommendedPlaylists();
    assert.equal(list[0].name, '歌单 ' + i);
  }
  const feedReqs = h.requests.filter(
    (r) => r.body && r.body.req_0 && r.body.req_0.module === 'music.playlist.PlaylistSquare',
  );
  assert.deepEqual(
    feedReqs.map((r) => r.body.req_0.param),
    [
      { From: 0, Size: 12 },
      { From: 12, Size: 12 },
      { From: 24, Size: 12 },
      { From: 36, Size: 12 },
      { From: 0, Size: 12 },
    ],
  );
});

test('推荐歌单：接口失败时返回推荐暂时不可用错误', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.recommendErrorCode = 500;
  await assert.rejects(() => h.recs.getRecommendedPlaylists(), /暂时拿不到，稍后再试/);
  h.replies.recommendErrorCode = null;
});

test('不喜欢列表：未登录要求登录，按页拉取并解析「歌手 - 歌名」与时间', async () => {
  const h = makeHarness();
  assert.equal(typeof h.mut.getDislikes, 'function');
  assert.equal(typeof h.mut.editDislikes, 'function');
  await assert.rejects(() => h.mut.getDislikes(), /重新登录/);
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.dislikePages = [
    {
      Retcode: 0,
      Songs: [
        { ID: '106585340', Name: '周杰伦 - 稻香', Img: '', IdType: 1, Time: 1700000000 },
        { ID: '106585340', Name: '重复条目', IdType: 1, Time: 1 },
        { ID: '106585341', Name: '只有歌名', IdType: 1, Time: 0 },
      ],
    },
    { Retcode: 0, Songs: [] },
  ];
  const list = await h.mut.getDislikes();
  assert.deepEqual(list.map((e) => [e.ref, e.title, e.artist, e.at, e.synced]), [
    ['106585340', '稻香', '周杰伦', 1700000000000, true],
    ['106585341', '只有歌名', '', 0, true],
  ]);
  const calls = h.requests.filter((r) => r.body.req_0.method === 'GetDislikeList');
  assert.equal(calls.length, 2);
  assert.equal(signedFeedbackCalls(h).length, 2, '不喜欢协议必须走签名路 musics.fcg?sign=');
  for (const call of calls) {
    assert.match(String(call.url), /musics\.fcg\?_=\d+&sign=zzc[a-z0-9]+$/);
    assert.equal(call.options.method, 'POST');
    assert.equal(typeof call.rawBody, 'string');
    assert.equal(call.options.headers['Content-Type'], 'application/json');
    assert.match(call.options.headers.Cookie, /uin=10001/);
    assert.deepEqual(call.body.comm, {
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: 0,
      uin: '10001',
      g_tk: expectedHash33(/qm_keyst=([^;]+)/.exec(call.options.headers.Cookie)[1], 5381),
      cv: 4747474,
      ct: 24,
      platform: 'yqq.json',
      needNewCode: 1,
    });
    assert.match(call.rawBody, /"uin":"10001"/);
    assert.equal(call.rawBody.includes('__KESONG_'), false);
    const sign = new URL(call.url).searchParams.get('sign');
    assert.equal(sign, expectedZzcSign(call.rawBody));
  }
  assert.equal(calls[0].body.req_0.module, 'music.feedback.FeedbackBlack');
  assert.deepEqual(calls[0].body.req_0.param, { Cmd: 3, Page: 1 });
  assert.deepEqual(calls[1].body.req_0.param, { Cmd: 3, Page: 2, SongLastid: 106585341 });
});

test('不喜欢列表：服务端报错、缺少 Retcode 与游标不前进时明确失败或收尾', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.dislikePages = [{ Retcode: 1000 }];
  await assert.rejects(() => h.mut.getDislikes(), /重新登录/);
  h.replies.dislikePages = [{ Retcode: -1 }];
  await assert.rejects(() => h.mut.getDislikes(), /不喜欢列表失败（错误码 -1）/);
  h.replies.dislikePages = [{ Songs: [] }];
  await assert.rejects(() => h.mut.getDislikes(), /没有返回结果码/);
  // 游标不前进（服务端重复返回同一页）时立即结束，不死循环。
  h.replies.dislikePages = [
    { Retcode: 0, Songs: [{ ID: '9', Name: 'A - B', Time: 1 }] },
    { Retcode: 0, Songs: [{ ID: '9', Name: 'A - B', Time: 1 }] },
  ];
  const list = await h.mut.getDislikes();
  assert.equal(list.length, 1);
});

test('不喜欢写入：AddDislike / CancelDislike 只写数字歌曲 ID 与 IdType，并校验 Retcode', async () => {
  const h = makeHarness();
  await assert.rejects(
    () => h.mut.editDislikes(true, [{ hash: '106585340', name: '周杰伦 - 稻香' }]),
    /重新登录/,
  );
  await h.auth.smsLogin('13800138000', '123456');
  await h.mut.editDislikes(true, [
    { hash: '106585340', name: '周杰伦 - 稻香' },
    { hash: '106585340', name: '重复' },
    { hash: 'not-a-number', name: '中歌名' },
    { hash: '', name: '无 id' },
  ]);
  const add = h.requests.filter((r) => r.body.req_0.method === 'AddDislike');
  assert.equal(add.length, 1);
  assert.equal(add[0].body.req_0.module, 'music.feedback.FeedbackBlack');
  assert.deepEqual(add[0].body.req_0.param, {
    Songs: [{ ID: '106585340', IdType: 1 }],
  });
  assert.match(String(add[0].url), /musics\.fcg\?_=\d+&sign=zzc[a-z0-9]+$/);
  assert.equal(new URL(add[0].url).searchParams.get('sign'), expectedZzcSign(add[0].rawBody));
  assert.equal(add[0].body.comm.ct, 24);
  assert.equal(add[0].body.comm.platform, 'yqq.json');
  assert.equal(add[0].body.comm.uInfo, undefined);

  await h.mut.editDislikes(false, [{ hash: '106585341', name: '晴天' }]);
  const cancel = h.requests.filter((r) => r.body.req_0.method === 'CancelDislike');
  assert.equal(cancel.length, 1);
  assert.deepEqual(cancel[0].body.req_0.param, {
    Songs: [{ ID: '106585341', IdType: 1 }],
  });

  await assert.rejects(() => h.mut.editDislikes(true, []), /缺少 QQ 音乐数字歌曲 ID/);
  await assert.rejects(
    () => h.mut.editDislikes(true, [{ hash: 'abc', name: 'x' }]),
    /缺少 QQ 音乐数字歌曲 ID/,
  );

  h.replies.dislikeWrite = { Retcode: 1000 };
  await assert.rejects(
    () => h.mut.editDislikes(true, [{ hash: '106585342', name: 'A - B' }]),
    /重新登录/,
  );
  h.replies.dislikeWrite = { Retcode: 500 };
  await assert.rejects(
    () => h.mut.editDislikes(true, [{ hash: '106585342', name: 'A - B' }]),
    /添加不喜欢失败（错误码 500）/,
  );
  h.replies.dislikeWrite = {};
  await assert.rejects(
    () => h.mut.editDislikes(false, [{ hash: '106585342', name: 'A - B' }]),
    /没有返回结果码/,
  );
});


test('不喜欢签名路：Web 账号档案与 g_tk 正确，信封/业务错误与登录失效区分清楚', async () => {
  const h = makeHarness();
  h.replies.login.item.data.musickey = 'QQ_MUSIC_KEY';
  h.replies.login.item.data.loginType = 2;
  await h.auth.smsLogin('13800138000', '123456');
  await h.mut.getDislikes();
  const first = signedFeedbackCalls(h).at(-1);
  assert.equal(first.body.comm.ct, 24);
  assert.equal(first.body.comm.cv, 4747474);
  assert.equal(first.body.comm.uin, '10001');
  assert.equal(first.body.comm.g_tk, expectedHash33('QQ_MUSIC_KEY', 5381));

  // 信封层 10006 原样暴露失败码，不能被当成登录失效。
  h.replies.dislikeEnvelopeError = { code: 10006, hasItem: false };
  await assert.rejects(() => h.mut.getDislikes(), /接口返回失败（10006）/);
  h.replies.dislikeEnvelopeError = null;

  // 信封层 1000 映射成重新登录。
  h.replies.dislikeEnvelopeError = { code: 1000, hasItem: false };
  await assert.rejects(() => h.mut.getDislikes(), /重新登录/);
  h.replies.dislikeEnvelopeError = null;
});

test('歌曲 DTO 带 dislikeRef：播放/DTO 数据里保留官方数字歌曲 ID', async () => {
  const h = makeHarness();
  await h.auth.smsLogin('13800138000', '123456');
  h.replies.guessBatches = [{
    tracks: [sampleTrack('qqmidA', '稻香', { id: 106585340 })],
  }];
  const page = await h.recs.getFmTracks('guess');
  assert.equal(page.items[0].data.qqSongId, 106585340);
  assert.equal(page.items[0].data.dislikeRef, '106585340');
});


// ---------- 搜索歌单 / 公开歌单取曲（M113） ----------

test('QQ 歌单搜索：search_type=3、去 HTML 标签与实体、分页、空词不请求与字段兜底', async () => {
  const h = makeHarness();
  h.replies.playlistSearchPages = [
    {
      body: {
        totalnum: 87,
        item_songlist: [
          {
            dissid: '7039749142',
            dissname: '百听不厌的<em>周杰伦</em>',
            logo: 'http://qpic.y.qq.com/music_cover/a.jpg?n=1',
            nickname: '今晚月色很美',
            songnum: 99,
            listennum: 423167894,
            description: '99首&nbsp; 精选 &amp; &lt;经典&gt;',
            uin: 123,
          },
          {
            dissid: 555,
            dissname: '缺字段歌单',
            logo: '',
            nickname: '',
            songnum: '8',
            listennum: null,
            description: '',
          },
          { dissid: '', dissname: '缺 id 跳过' },
        ],
      },
    },
    { body: { item_songlist: [{ dissid: '600', dissname: '第二页' }] } },
  ];
  const res = await h.search.searchPlaylists('周杰伦', 1, 20);
  const request = h.requests.find((r) => r.body && r.body.req_0 &&
    r.body.req_0.module === 'music.search.SearchCgiService');
  assert.ok(request, '应请求 musicu 搜索模块');
  assert.equal(request.body.req_0.method, 'DoSearchForQQMusicMobile');
  assert.equal(request.body.req_0.param.query, '周杰伦');
  assert.equal(request.body.req_0.param.search_type, 3);
  assert.equal(request.body.req_0.param.num_per_page, 20);
  assert.equal(request.body.req_0.param.page_num, 1);
  assert.equal(request.body.req_0.param.highlight, 0);
  assert.equal(res.total, 87);
  assert.equal(res.hasMore, true);
  assert.equal(res.items.length, 2);
  const first = res.items[0];
  assert.equal(first.id, '7039749142');
  assert.equal(first.name, '百听不厌的周杰伦');
  assert.equal(first.coverUrl, 'https://qpic.y.qq.com/music_cover/a.jpg?n=1');
  assert.equal(first.creator, '今晚月色很美');
  assert.equal(first.trackCount, 99);
  assert.equal(first.playCount, 423167894);
  assert.equal(first.description, '99首 精选 & <经典>');
  assert.deepEqual(first.data, { dissid: '7039749142' });
  const second = res.items[1];
  assert.equal(second.id, '555');
  assert.equal(second.coverUrl, '');
  assert.equal(second.creator, '');
  assert.equal(second.trackCount, 8);
  assert.equal(second.playCount, 0);

  // 第二页：totalnum 缺失时退化为已加载条数，满页仍认为可能还有下一页
  const page2 = await h.search.searchPlaylists('周杰伦', 2, 20);
  assert.equal(page2.items.length, 1);
  assert.equal(page2.total, 21);
  assert.equal(page2.hasMore, false);

  const before = h.requests.length;
  const empty = await h.search.searchPlaylists('  ', 1, 20);
  assert.deepEqual(empty, { items: [], total: 0, hasMore: false });
  assert.equal(h.requests.length, before, '空关键词不发请求');

  // 用 musicu 返回 code=非 0 模拟接口错误
  const err = makeHarness();
  err.replies.playlistSearchErrorCode = -1;
  await assert.rejects(
    () => err.search.searchPlaylists('x', 1, 20),
    (e) => /QQ 音乐接口返回失败/.test(e.message),
  );
});

function publicPlaylistSongs() {
  const songs = [];
  for (let i = 1; i <= 3; i++) {
    songs.push({
      id: 900000 + i,
      mid: 'mid' + i,
      name: '<em>歌曲</em>' + i,
      title: '歌曲' + i,
      singer: [{ mid: 's' + i, name: '歌手' + i }],
      album: { mid: 'a' + i, name: '专辑' + i },
      interval: 200 + i,
      pay: { payplay: i === 2 ? 1 : 0 },
    });
  }
  return songs;
}

test('QQ 公开歌单取曲：匿名 CgiGetDiss 数字 disstid、按页读取、HTML 清洗与空歌单', async () => {
  const h = makeHarness();
  h.replies.publicDiss = {
    '9748705593': {
      code: 0,
      dirinfo: { id: 9748705593, title: '抖音DJ热歌：开车必备神曲' },
      songlist: publicPlaylistSongs(),
    },
    '999': {
      code: 0,
      dirinfo: { id: 999, title: '空歌单' },
      songlist: [],
    },
  };
  const playlist = { id: '9748705593', name: '抖音DJ热歌：开车必备神曲' };
  const page1 = await h.search.getPlaylistTracks(playlist, 1, 2);
  const primaryReqs = h.requests.filter(
    (r) => r.body && r.body.req_0 &&
      r.body.req_0.module === 'music.srfDissInfo.DissInfo' &&
      r.body.req_0.method === 'CgiGetDiss',
  );
  assert.equal(primaryReqs.length, 1);
  const req = primaryReqs[0];
  assert.equal(req.url, 'https://u.y.qq.com/cgi-bin/musicu.fcg');
  assert.equal(typeof req.body.req_0.param.disstid, 'number');
  assert.equal(req.body.req_0.param.disstid, 9748705593);
  assert.equal(req.body.req_0.param.dirid, 0);
  assert.equal(req.body.req_0.param.song_begin, 0);
  assert.equal(req.body.req_0.param.song_num, 2);
  assert.equal(req.options.cookies, false);
  assert.equal(req.options.headers.Referer, 'https://y.qq.com/n/ryqq/playlist/9748705593');
  assert.equal(
    h.requests.some((r) => String(r.url).includes('fcg_ucc_getcdinfo_byids_cp.fcg')),
    false,
    '新接口成功时不应再请求旧 CDINFO',
  );
  assert.equal(page1.total, 3);
  assert.equal(page1.items.length, 2);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.items[0].title, '歌曲1');
  assert.equal(page1.items[1].vip, true, 'payplay=1 映射为 VIP');
  assert.equal(page1.items[1].id, 'mid2');

  const page2 = await h.search.getPlaylistTracks(playlist, 2, 2);
  const primaryReqs2 = h.requests.filter(
    (r) => r.body && r.body.req_0 && r.body.req_0.method === 'CgiGetDiss',
  );
  assert.equal(primaryReqs2.length, 2);
  assert.equal(typeof primaryReqs2[1].body.req_0.param.disstid, 'number');
  assert.equal(primaryReqs2[1].body.req_0.param.song_begin, 2);
  assert.equal(primaryReqs2[1].body.req_0.param.song_num, 2);
  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].title, '歌曲3');
  assert.equal(page2.hasMore, false);

  const empty = await h.search.getPlaylistTracks({ id: '999' }, 1, 20);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.total, 0);
  assert.equal(empty.hasMore, false);
});

test('QQ 公开歌单取曲：CgiGetDiss 不认的歌单回退旧 CDINFO，仍失败才报 not-found', async () => {
  const h = makeHarness();
  h.replies.cdinfo = {
    '7039749142': {
      code: 0,
      cdnum: 1,
      cdlist: [{
        disstid: '7039749142',
        dissname: '百听不厌的周杰伦',
        songnum: 1,
        songlist: [{
          id: 900001,
          mid: 'mid1',
          name: '旧接口歌曲',
          singer: [{ mid: 's1', name: '歌手1' }],
          album: { mid: 'a1', name: '专辑1' },
          interval: 201,
          pay: { payplay: 0 },
        }],
      }],
    },
  };
  const legacy = await h.search.getPlaylistTracks({ id: '7039749142' }, 1, 20);
  assert.equal(legacy.total, 1);
  assert.equal(legacy.items.length, 1);
  assert.equal(legacy.items[0].title, '旧接口歌曲');
  const primaryReq = h.requests.find(
    (r) => r.body && r.body.req_0 && r.body.req_0.method === 'CgiGetDiss',
  );
  assert.ok(primaryReq, '应先尝试新版 CgiGetDiss');
  assert.equal(typeof primaryReq.body.req_0.param.disstid, 'number');
  const cdRequest = h.requests.find(
    (r) => String(r.url).includes('fcg_ucc_getcdinfo_byids_cp.fcg'),
  );
  assert.ok(cdRequest, '新版接口失败时应回退旧 CDINFO');
  assert.equal(cdRequest.options.query.disstid, '7039749142');
  assert.equal(cdRequest.options.query.type, '1');
  assert.equal(cdRequest.options.query.onlysong, '0');
  assert.equal(cdRequest.options.cookies, false);
  assert.equal(cdRequest.options.headers.Referer, 'https://y.qq.com/n/ryqq/playlist/7039749142');

  await assert.rejects(
    () => h.search.getPlaylistTracks({ id: '404' }, 1, 20),
    (e) => e.code === 'not-found',
  );
});

test('QQ 公开歌单取曲：缺 id / 非法 id 拒绝，网络异常直接抛出且不触发旧接口兜底', async () => {
  const h = makeHarness();
  await assert.rejects(() => h.search.getPlaylistTracks({}, 1, 20), /缺少歌单 id/);
  await assert.rejects(() => h.search.getPlaylistTracks({ id: 'abc' }, 1, 20), /缺少歌单 id/);

  const failing = makeHarness();
  failing.replies.publicDissError = new Error('网络断了');
  await assert.rejects(
    () => failing.search.getPlaylistTracks({ id: '9748705593' }, 1, 20),
    /网络断了/,
  );
  assert.equal(
    failing.requests.some((r) => String(r.url).includes('fcg_ucc_getcdinfo_byids_cp.fcg')),
    false,
    '网络异常不应回退旧接口重复请求',
  );
});

// ---------- 歌词 ----------

const QRC_FIXTURE_HEX = '0c8d67dd3e549974b64ed2680459f13881aa15d10db4cc8324b86311d0d741bd6af5d8724f2b75716c3a763afd2e129571af815a2be76f3587bfba344c3d5807e4a7705fee85ee3a0daa92650811905142f07887e05a5f8424f54f5055a9abdefa66bb033d9ee99f43bb286e01577bbce002e4f40015b0402247f4aa18dbe55db3e6484e589d47ddc6de04ad2bd70e999123941465752d8b53142ee21d7f42ae';

test('歌词：优先请求 QRC 逐字歌词并解密 XML；QRC 为空/失败或缺少 songID 时回退 LRC', async () => {
  const h = makeHarness();
  h.replies.qrcLyric = { code: 0, data: { qrc: 1, lyric: QRC_FIXTURE_HEX } };
  const qrc = await h.lyrics.getLyrics({
    id: '003aAYrm3GE0Ac',
    data: { qqSongId: 449205 },
  });
  assert.equal(qrc.format, 'qrc');
  assert.ok(qrc.raw.includes('[0,1000]你(0,500)好(500,500)'));
  assert.ok(qrc.raw.includes("'QAQ'"), 'XML 实体应反转义');
  const qrcReq = h.requests.find(
    (r) => r.body && r.body['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo'],
  );
  assert.ok(qrcReq, '应请求 QRC 歌词接口');
  assert.ok(String(qrcReq.url).includes('musicu.fcg?pcachetime='));
  assert.deepEqual(
    qrcReq.body['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo'].param,
    { crypt: 0, qrc: 1, songID: 449205 },
  );
  assert.equal(qrcReq.options.cookies, false);
  assert.equal(qrcReq.options.json['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo'].method, 'GetPlayLyricInfo');

  // QRC 返回空：回退旧 LRC 接口
  const emptyQrc = makeHarness();
  emptyQrc.replies.qrcLyric = { code: 0, data: { qrc: 0, lyric: '' } };
  emptyQrc.replies.lrcLyric = Buffer.from('[00:05.00]逐行歌词').toString('base64');
  const lrc = await emptyQrc.lyrics.getLyrics({
    id: '003aAYrm3GE0Ac',
    data: { qqSongId: 449205 },
  });
  assert.equal(lrc.format, 'lrc');
  assert.ok(lrc.raw.includes('[00:05.00]逐行歌词'));
  const lrcReq = emptyQrc.requests.find((r) => String(r.url).includes('fcg_query_lyric_new.fcg'));
  assert.ok(lrcReq, 'QRC 为空时应回退 LRC');
  assert.equal(lrcReq.options.query.songmid, '003aAYrm3GE0Ac');

  // 解密失败不能阻断旧 LRC
  const badQrc = makeHarness();
  badQrc.replies.qrcLyric = { code: 0, data: { qrc: 1, lyric: 'deadbeef' } };
  badQrc.replies.lrcLyric = Buffer.from('[00:01.00]兜底').toString('base64');
  const fallback = await badQrc.lyrics.getLyrics({
    id: '003aAYrm3GE0Ac',
    data: { qqSongId: 449205 },
  });
  assert.equal(fallback.format, 'lrc');
  assert.ok(fallback.raw.includes('兜底'));

  // 没有 qqSongId：不请求 QRC，直接走 LRC
  const noId = makeHarness();
  noId.replies.lrcLyric = Buffer.from('[00:02.00]仅有 LRC').toString('base64');
  const onlyLrc = await noId.lyrics.getLyrics({ id: '003aAYrm3GE0Ac' });
  assert.equal(onlyLrc.format, 'lrc');
  assert.equal(
    noId.requests.some((r) => r.body && r.body['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo']),
    false,
  );

  assert.equal(await h.lyrics.getLyrics({}), null);
  assert.equal(await h.lyrics.getLyrics({ data: { qqSongId: 0 } }), null);
});
