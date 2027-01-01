'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const pluginPath = path.join(__dirname, '..', 'plugins', 'netease', 'index.js');
const pluginCode = fs.readFileSync(pluginPath, 'utf8');
const manifestPath = path.join(__dirname, '..', 'plugins', 'netease', 'plugin.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const EAPI_KEY = 'e82ckenh8dichen8';
const EAPI_SEP = '-36cd479b6b5-';
const WEAPI_IV = '0102030405060708';
const WEAPI_PRESET_KEY = '0CoJUm6Qyw8W8jud';

function response(status, payload) {
  const raw =
    Buffer.isBuffer(payload) || payload instanceof Uint8Array
      ? Buffer.from(payload)
      : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  const text = raw.toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
    bytes: async () => new Uint8Array(raw),
  };
}

const X25519_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const XEAPI_STATIC_KEY_BUF = Buffer.from(
  'ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84',
  'hex',
);
const XEAPI_SIGN_KEY =
  'mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==';

function toBuf(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value && typeof value === 'object') {
    if (typeof value.hex === 'string') return Buffer.from(value.hex, 'hex');
    if (typeof value.base64 === 'string') return Buffer.from(value.base64, 'base64');
  }
  return Buffer.from(String(value), 'utf8');
}

function formatBytes(buf, output, fallback = 'hex') {
  const fmt = String(output || fallback).toLowerCase();
  if (fmt === 'bytes') return new Uint8Array(buf);
  if (fmt === 'base64') return buf.toString('base64');
  if (fmt === 'utf8' || fmt === 'text') return buf.toString('utf8');
  return buf.toString('hex');
}

function aesEcbEncryptBuf(data, keyBuf) {
  const cipher = crypto.createCipheriv(`aes-${keyBuf.length * 8}-ecb`, keyBuf, null);
  return Buffer.concat([cipher.update(toBuf(data)), cipher.final()]);
}

function aesEcbDecryptBuf(data, keyBuf) {
  const decipher = crypto.createDecipheriv(`aes-${keyBuf.length * 8}-ecb`, keyBuf, null);
  return Buffer.concat([decipher.update(toBuf(data)), decipher.final()]);
}

function decryptXeapiBody(rawBody, headerToken, serverPrivateKey, keyState) {
  const form = new URLSearchParams(rawBody);
  const C = form.get('C');
  const S = Buffer.from(form.get('S'), 'base64');
  const R = Buffer.from(form.get('R'), 'base64');
  assert.ok(C && S.length > 44 && R.length, 'xeapi 请求体必须包含 C/S/R');
  const ephPub = S.subarray(0, 32);
  const iv = S.subarray(32, 44);
  const box = S.subarray(44);
  const peerKey = crypto.createPublicKey({
    key: Buffer.concat([X25519_PREFIX, ephPub]),
    format: 'der',
    type: 'spki',
  });
  const shared = crypto.diffieHellman({ privateKey: serverPrivateKey, publicKey: peerKey });
  const prk = crypto.createHmac('sha256', Buffer.alloc(32)).update(shared).digest();
  const aesKey = crypto
    .createHmac('sha256', prk)
    .update(Buffer.concat([ephPub, Buffer.from([1])]))
    .digest()
    .subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-128-gcm', aesKey, iv);
  decipher.setAuthTag(box.subarray(box.length - 16));
  const secretText = Buffer.concat([
    decipher.update(box.subarray(0, box.length - 16)),
    decipher.final(),
  ]).toString('utf8');
  const parts = secretText.split('|');
  assert.equal(parts.length, 3, 'S 明文必须是 keyBase64|os|sk');
  assert.equal(parts[1], 'android');
  assert.equal(parts[2], keyState.sk, 'S 中 sk 必须与下发的 sk 一致');
  const dynamicKey = Buffer.from(parts[0], 'base64');
  assert.equal(dynamicKey.length, 16);
  const rPlain = aesEcbDecryptBuf(R, XEAPI_STATIC_KEY_BUF).toString('utf8');
  assert.equal(rPlain, `${keyState.version}|`);
  const mid = aesEcbDecryptBuf(Buffer.from(C, 'base64url'), dynamicKey);
  const rnd = mid.subarray(0, 16);
  const rest = mid.subarray(16);
  const rot = rest.length ? (rnd[0] & 0x0f) % rest.length : 0;
  const xored = Buffer.alloc(rest.length);
  for (let i = 0; i < rest.length; i++) xored[(i + rot) % rest.length] = rest[i];
  const inner = Buffer.alloc(rest.length);
  for (let i = 0; i < rest.length; i++) inner[i] = xored[i] ^ rnd[i & 0x0f];
  const fields = JSON.parse(aesEcbDecryptBuf(inner, XEAPI_STATIC_KEY_BUF).toString('utf8'));
  assert.equal(fields.queryString, 'e_r=true');
  const body = Object.fromEntries(new URLSearchParams(fields.content));
  return { body, headers: { token: headerToken } };
}

function aesEcbHex(data, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  return Buffer.concat([cipher.update(Buffer.from(data, 'utf8')), cipher.final()]).toString('hex');
}

function aesEcbDecryptUtf8(hex, key) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  return Buffer.concat([decipher.update(Buffer.from(hex, 'hex')), decipher.final()]).toString('utf8');
}

function aesCbcEncryptBase64(text, key) {
  const cipher = crypto.createCipheriv(
    'aes-128-cbc',
    Buffer.from(key, 'utf8'),
    Buffer.from(WEAPI_IV, 'utf8'),
  );
  return Buffer.concat([cipher.update(Buffer.from(text, 'utf8')), cipher.final()]).toString(
    'base64',
  );
}

function aesCbcDecryptUtf8(base64, key) {
  const decipher = crypto.createDecipheriv(
    'aes-128-cbc',
    Buffer.from(key, 'utf8'),
    Buffer.from(WEAPI_IV, 'utf8'),
  );
  return Buffer.concat([
    decipher.update(Buffer.from(base64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function parseWeapiBody(rawBody, reversedKey) {
  const form = new URLSearchParams(rawBody);
  const params = form.get('params');
  assert.ok(params, 'weapi 请求体缺少 params');
  assert.match(form.get('encSecKey') || '', /^[0-9a-f]+$/i, 'encSecKey 必须是十六进制');
  const secretKey = String(reversedKey || '').split('').reverse().join('');
  assert.equal(secretKey.length, 16, 'weapi 临时密钥必须是 16 位');
  const first = aesCbcDecryptUtf8(params, secretKey);
  const text = aesCbcDecryptUtf8(first, WEAPI_PRESET_KEY);
  return JSON.parse(text);
}

function parseEapiBody(rawBody) {
  assert.ok(rawBody.startsWith('params='), 'eapi 请求体必须以 params= 开头');
  const params = rawBody.slice('params='.length);
  assert.match(params, /^[0-9A-F]+$/, 'params 必须是大写十六进制');
  const plain = aesEcbDecryptUtf8(params, EAPI_KEY);
  const parts = plain.split(EAPI_SEP);
  assert.equal(parts.length, 3, '明文必须是 path-sep-text-sep-digest');
  const [apiPath, text, digest] = parts;
  const expected = crypto
    .createHash('md5')
    .update('nobody' + apiPath + 'use' + text + 'md5forencrypt')
    .digest('hex');
  assert.equal(digest, expected, 'eapi digest 必须与明文一致');
  return { apiPath, body: JSON.parse(text), digest };
}

function songFixture(id, extra = {}) {
  return Object.assign(
    {
      id,
      name: '歌曲' + id,
      ar: [{ name: '歌手' + id }],
      al: { name: '专辑' + id, picUrl: 'http://p1.music.126.net/' + id + '.jpg' },
      dt: 200000,
      fee: 0,
    },
    extra,
  );
}

function makeHarness(options = {}) {
  const storage = new Map();
  const secrets = new Map();
  const jar = [];
  const cookieCalls = [];
  const requests = [];
  const rsaInputs = [];
  const calls = [];
  const webSessions = [];
  const logs = [];
  const accountCalls = [];
  const replies = Object.assign(
    {
      account: {
        code: 200,
        profile: {
          userId: 123456,
          nickname: '云村测试',
          avatarUrl: 'http://p1.music.126.net/avatar.jpg',
          vipType: 11,
        },
      },
      refresh: { code: 200 },
      webSession: {
        url: 'https://music.163.com/',
        cookies: { MUSIC_U: 'mu-new', __csrf: 'csrf-new', NMTID: 'nmtid-new' },
      },
      webError: null,
      networkError: null,
    },
    options,
  );
  const routes = Object.assign(
    {
      '/api/w/nuser/account/get': () => {
        if (replies.account && replies.account.code !== 200) return replies.account;
        if (!currentSession()) {
          return { code: 200, account: { anonimousUser: true }, profile: null };
        }
        return Object.assign({ code: 200 }, replies.account);
      },
      '/api/login/token/refresh': () => replies.refresh,
    },
    options.routes || {},
  );

  const xeapiKeys = crypto.generateKeyPairSync('x25519');
  const xeapiRawPublic = Buffer.from(
    xeapiKeys.publicKey.export({ format: 'der', type: 'spki' }),
  ).subarray(-32);
  const xeapiKeyState = {
    publicKey: xeapiRawPublic.toString('base64'),
    version: 1000000000000,
    sk: crypto.randomBytes(16).toString('base64'),
    nextUpdateTime: Date.now() + 3600000,
  };
  let checkTokenSeq = 0;
  let lastCheckToken = '';
  const xeapiCalls = [];

  function findCookies(name) {
    return jar.filter((c) => c.name === name);
  }

  function currentSession() {
    const musicU = findCookies('MUSIC_U');
    return musicU.length ? musicU[0].value : '';
  }

  const host = {
    log: {
      info: (...a) => logs.push(a.join(' ')),
      warn: (...a) => logs.push(a.join(' ')),
      error: (...a) => logs.push(a.join(' ')),
    },
    codec: {
      hex: {
        encode: async (bytes) => Buffer.from(bytes).toString('hex'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'hex')),
      },
      base64: {
        encode: async (bytes, opts = {}) =>
          opts.url
            ? Buffer.from(bytes).toString('base64url')
            : Buffer.from(bytes).toString('base64'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'base64')),
      },
      utf8: {
        encode: async (text) => new Uint8Array(Buffer.from(String(text), 'utf8')),
        decode: async (bytes) => Buffer.from(bytes).toString('utf8'),
      },
      gzip: {
        decompress: async (bytes) => new Uint8Array(zlib.gunzipSync(Buffer.from(bytes))),
      },
    },
    crypto: {
      md5: async (data) =>
        crypto.createHash('md5').update(toBuf(typeof data === 'string' ? data : data)).digest('hex'),
      hmac: async (algo, key, data, output = 'hex') => {
        const digest = crypto.createHmac(algo, toBuf(key)).update(toBuf(data)).digest();
        return formatBytes(digest, output);
      },
      x25519: {
        publicKey: async (privateKey) => {
          const priv = toBuf(privateKey);
          const privKey = crypto.createPrivateKey({
            key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), priv]),
            format: 'der',
            type: 'pkcs8',
          });
          const pub = crypto.createPublicKey(privKey).export({ format: 'der', type: 'spki' });
          return new Uint8Array(pub.subarray(-32));
        },
        sharedSecret: async (privateKey, peerPublicKey) => {
          const privKey = crypto.createPrivateKey({
            key: Buffer.concat([
              Buffer.from('302e020100300506032b656e04220420', 'hex'),
              toBuf(privateKey),
            ]),
            format: 'der',
            type: 'pkcs8',
          });
          const peer = crypto.createPublicKey({
            key: Buffer.concat([X25519_PREFIX, toBuf(peerPublicKey)]),
            format: 'der',
            type: 'spki',
          });
          return new Uint8Array(crypto.diffieHellman({ privateKey: privKey, publicKey: peer }));
        },
      },
      aes: {
        encrypt: async (data, key, opts = {}) => {
          const keyBuf = toBuf(key);
          const dataBuf = toBuf(data);
          const mode = opts.mode || 'cbc';
          if (mode === 'cbc') {
            assert.equal(opts.iv, WEAPI_IV);
            const out = aesCbcEncryptBase64(dataBuf.toString('utf8'), keyBuf.toString('utf8'));
            return opts.output === 'hex' ? Buffer.from(out, 'base64').toString('hex') : out;
          }
          if (mode === 'ecb') {
            return formatBytes(aesEcbEncryptBuf(dataBuf, keyBuf), opts.output, 'base64');
          }
          assert.equal(mode, 'gcm');
          const iv = toBuf(opts.iv);
          const cipher = crypto.createCipheriv(`aes-${keyBuf.length * 8}-gcm`, keyBuf, iv);
          const out = Buffer.concat([cipher.update(dataBuf), cipher.final(), cipher.getAuthTag()]);
          return formatBytes(out, opts.output, 'base64');
        },
        decrypt: async (data, key, opts = {}) => {
          const keyBuf = toBuf(key);
          const dataBuf = toBuf(data);
          const mode = opts.mode || 'cbc';
          let out;
          if (mode === 'cbc') {
            out = Buffer.from(
              aesCbcDecryptUtf8(dataBuf.toString('utf8'), keyBuf.toString('utf8')),
              'utf8',
            );
          } else if (mode === 'ecb') {
            out = aesEcbDecryptBuf(dataBuf, keyBuf);
          } else {
            const iv = toBuf(opts.iv);
            const dec = crypto.createDecipheriv(`aes-${keyBuf.length * 8}-gcm`, keyBuf, iv);
            dec.setAuthTag(dataBuf.subarray(dataBuf.length - 16));
            out = Buffer.concat([
              dec.update(dataBuf.subarray(0, dataBuf.length - 16)),
              dec.final(),
            ]);
          }
          return formatBytes(out, opts.output, 'utf8');
        },
      },
      rsa: {
        encrypt: async (data, publicKey, opts = {}) => {
          rsaInputs.push({ data: String(data), publicKey, opts });
          return Buffer.from(String(data), 'utf8').toString('hex');
        },
      },
      randomBytes: async (n) => new Uint8Array(crypto.randomBytes(n)),
    },
    storage: {
      get: (key, fallback) => (storage.has(key) ? storage.get(key) : fallback),
      set: (key, value) => storage.set(key, value),
      remove: (key) => storage.delete(key),
    },
    secrets: {
      get: async (key) => secrets.get(key),
      set: async (key, value) => secrets.set(key, value),
      remove: async (key) => secrets.delete(key),
    },
    net: {
      cookies: {
        get: async (name) => {
          const found = findCookies(name);
          return found.length ? found[0].value : null;
        },
        set: async (name, value, opts = {}) => {
          cookieCalls.push({ op: 'set', name, value, opts });
          const domain = String(opts.domain || '').replace(/^\./, '');
          const cookiePath = opts.path || '/';
          const index = jar.findIndex(
            (c) => c.name === name && c.domain === domain && c.path === cookiePath,
          );
          const entry = { name, value: String(value), domain, path: cookiePath };
          if (index >= 0) jar[index] = entry;
          else jar.push(entry);
        },
        remove: async (name) => {
          cookieCalls.push({ op: 'remove', name });
          for (let i = jar.length - 1; i >= 0; i--) {
            if (jar[i].name === name) jar.splice(i, 1);
          }
        },
        clear: async () => {
          cookieCalls.push({ op: 'clear' });
          jar.length = 0;
        },
      },
      fetch: async (url, opts = {}) => {
        if (replies.networkError) throw replies.networkError;
        requests.push({ url, opts });
        const parsedUrl = new URL(url);
        let parsed;
        if (opts.method === 'GET') {
          if (parsedUrl.origin === 'https://ac.dun.163yun.com') {
            if (replies.checkTokenError) throw replies.checkTokenError;
            checkTokenSeq += 1;
            lastCheckToken = 'check-token-' + checkTokenSeq;
            return response(200, `null([200,${Date.now()},"${lastCheckToken}"])`);
          }
          throw new Error('unexpected GET url: ' + url);
        }
        assert.equal(opts.method, 'POST');
        if (
          parsedUrl.origin === 'https://interface.music.163.com' &&
          parsedUrl.pathname === '/api/bsr/sk/get'
        ) {
          const form = new URLSearchParams(opts.body || '');
          const nonce = form.get('nonce') || '';
          const ts = form.get('timestamp') || '';
          const expected = crypto
            .createHmac('sha256', XEAPI_SIGN_KEY)
            .update(ts + nonce)
            .digest('base64');
          assert.equal(form.get('signature'), expected, 'sk/get 请求签名必须正确');
          assert.ok(String(opts.headers.Cookie || '').includes('deviceId='));
          const respTs = Date.now();
          const encryptedData = aesEcbEncryptBuf(
            Buffer.from(JSON.stringify(xeapiKeyState), 'utf8'),
            XEAPI_STATIC_KEY_BUF,
          ).toString('base64');
          const signature = crypto
            .createHmac('sha256', XEAPI_SIGN_KEY)
            .update(String(respTs) + nonce)
            .digest('base64');
          return response(200, {
            code: 200,
            data: { encryptedData, signature, timestamp: respTs, code: 200, message: 'success' },
            message: '',
          });
        }
        if (parsedUrl.origin === 'https://interface3.music.163.com') {
          assert.ok(parsedUrl.pathname.startsWith('/xeapi/'));
          const apiPath = '/api/' + parsedUrl.pathname.slice('/xeapi/'.length);
          const decrypted = decryptXeapiBody(
            String(opts.body || ''),
            opts.headers['X-antiCheatToken'] || opts.headers['x-anticheattoken'] || '',
            xeapiKeys.privateKey,
            xeapiKeyState,
          );
          parsed = {
            apiPath,
            body: decrypted.body,
            crypto: 'xeapi',
            headers: opts.headers,
            cookie: opts.headers.Cookie || '',
          };
          calls.push(parsed);
          xeapiCalls.push(parsed);
          const handler = routes[apiPath];
          if (!handler) throw new Error('unexpected xeapi path: ' + apiPath);
          const out = typeof handler === 'function' ? await handler(parsed.body, parsed) : handler;
          if (out && out.ok !== undefined && out.status !== undefined) return out;
          const plain = Buffer.from(JSON.stringify(out), 'utf8');
          const payload = replies.gzipXeapi ? zlib.gzipSync(plain) : plain;
          return response(200, aesEcbEncryptBuf(payload, Buffer.from(EAPI_KEY, 'utf8')));
        }
        assert.equal(opts.headers['Content-Type'], 'application/x-www-form-urlencoded');
        if (typeof opts.body === 'string' && opts.body.includes('encSecKey=')) {
          assert.equal(parsedUrl.origin, 'https://music.163.com');
          assert.ok(parsedUrl.pathname.startsWith('/weapi/'));
          const apiPath = '/api/' + parsedUrl.pathname.slice('/weapi/'.length);
          assert.ok(rsaInputs.length > 0, 'weapi 请求前必须先做 RSA 加密');
          const rsa = rsaInputs[rsaInputs.length - 1];
          assert.equal(rsa.opts.padding, 'none');
          assert.match(rsa.publicKey, /BEGIN PUBLIC KEY/);
          const body = parseWeapiBody(opts.body, rsa.data);
          parsed = { apiPath, body, crypto: 'weapi' };
        } else if (parsedUrl.origin === 'https://interfacepc.music.163.com') {
          assert.ok(parsedUrl.pathname.startsWith('/eapi/'));
          parsed = parseEapiBody(opts.body);
          parsed.crypto = 'pc-eapi';
          parsed.url = parsedUrl;
        } else {
          assert.equal(parsedUrl.origin, 'https://interface.music.163.com');
          parsed = parseEapiBody(opts.body);
          parsed.crypto = 'eapi';
        }
        calls.push(parsed);
        if (parsed.apiPath === '/api/w/nuser/account/get') accountCalls.push(parsed);
        const handler = routes[parsed.apiPath];
        if (!handler) throw new Error('unexpected eapi path: ' + parsed.apiPath);
        const out = typeof handler === 'function' ? await handler(parsed.body, parsed) : handler;
        if (out && out.ok !== undefined && out.status !== undefined) return out;
        return response(200, out);
      },
    },
    ui: {
      openWebSession: async (opts) => {
        webSessions.push(opts);
        if (replies.webError) throw replies.webError;
        return replies.webSession;
      },
    },
    sources: {
      registered: null,
      register(registered) {
        this.registered = registered;
      },
      error(code, message) {
        const err = new Error(message);
        err.code = code;
        return err;
      },
    },
  };

  const moduleObj = { exports: {} };
  new Function('module', 'exports', 'host', pluginCode)(moduleObj, moduleObj.exports, host);
  moduleObj.exports.activate(host);
  const caps = host.sources.registered.capabilities;
  return {
    host,
    jar,
    storage,
    secrets,
    cookieCalls,
    requests,
    rsaInputs,
    calls,
    xeapiCalls,
    getLastCheckToken: () => lastCheckToken,
    webSessions,
    logs,
    accountCalls,
    replies,
    routes,
    caps,
    auth: caps['auth@1'],
    search: caps['search@1'],
    playback: caps['playback.audio@1'],
    lyrics: caps['lyrics@1'],
    library: caps['library@1'],
    recs: caps['recommendations@1'],
    mutations: caps['mutations@1'],
    comments: caps['comments@1'],
  };
}

async function loginAs(h, overrides = {}) {
  const creds = Object.assign({ v: 1, MUSIC_U: 'mu-login', userId: '123456' }, overrides);
  const session = await h.auth.restoreSession(creds);
  assert.ok(session, '登录应成功');
  return session;
}

function authError(code) {
  return (err) => err.code === code;
}

// ---------- 清单与能力注册 ----------

test('清单声明：完整能力契约、host >=1.0.12 <2.0.0、权限与 session 槽', () => {
  assert.equal(manifest.id, 'kesong-netease');
  assert.equal(manifest.version, '0.8.3');
  assert.equal(manifest.host, '>=1.0.12 <2.0.0');
  assert.ok(manifest.hosts.includes('ac.dun.163yun.com'), '评论安全校验需要放行网易易盾域名');
  assert.equal(manifest.permissions.includes('ui.web'), true, '手机号风控兜底需要打开官方登录网页');
  assert.ok(manifest.permissions.includes('net'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('secrets'));
  assert.deepEqual(manifest.secrets, ['session']);
  assert.match(manifest.description, /网易云音乐 App \/ 微信/);
  assert.match(manifest.description, /官方手机号登录/);
  assert.match(manifest.description, /歌曲评论（读取、发表、回复、删除与点赞）/);
  assert.equal(manifest.sources[0].id, 'netease');
  assert.deepEqual(manifest.sources[0].requires, [
    'search@1',
    'playback.audio@1',
    'lyrics@1',
    'auth@1',
    'library@1',
    'recommendations@1',
    'mutations@1',
    'comments@1',
  ]);
});

test('注册的能力与清单 requires 完全一致，且不注册云端不喜欢列表', () => {
  const h = makeHarness();
  assert.deepEqual(Object.keys(h.caps).sort(), [...manifest.sources[0].requires].sort());
  assert.equal(typeof h.playback.getAudioSource, 'function');
  assert.deepEqual(h.playback.qualities, ['standard', 'high', 'lossless']);
  assert.equal(h.playback.foreignSongs, false);
  assert.equal(h.playback.timeoutMs, 45000);
  assert.equal(typeof h.mutations.likeSong, 'function');
  assert.equal(typeof h.mutations.addSongToPlaylist, 'function');
  assert.equal(typeof h.mutations.removeSongFromPlaylist, 'function');
  assert.equal(typeof h.mutations.createPlaylist, 'function');
  assert.equal(typeof h.mutations.deletePlaylist, 'function');
  assert.equal(h.mutations.getDislikes, undefined);
  assert.equal(h.mutations.editDislikes, undefined);
  assert.equal(h.mutations.deletePlaylist !== undefined, true);
  for (const fn of [
    'getLoginMethods',
    'createQrLogin',
    'pollQrLogin',
    'sendSmsCode',
    'smsLogin',
    'webLogin',
    'restoreSession',
    'refreshSession',
    'logout',
  ]) {
    assert.equal(typeof h.auth[fn], 'function', 'auth@1 缺少 ' + fn);
  }
  assert.equal(typeof h.auth.webLogin, 'function', '网页登录用于手机号登录');
});

// ---------- 登录 ----------

test('登录方式：扫码登录（网易云音乐 App / 微信）+ 官方移动网页手机号登录', () => {
  const h = makeHarness();
  const methods = h.auth.getLoginMethods();
  assert.deepEqual(methods.map((m) => m.id), ['qr', 'web']);
  assert.deepEqual(methods.map((m) => m.kind), ['qr', 'web']);
  assert.deepEqual(methods.map((m) => m.label), ['扫码登录', '手机号登录']);
  assert.ok(methods.every((m) => m.label));
  assert.equal(methods.some((m) => m.kind === 'sms'), false, '直接短信登录会被网易云风控，不再作为登录方式');
});

test('发送短信验证码：weapi 加密请求、返回倒计时；风控返回官方验证页时透传 captchaUrl', async () => {
  const h = makeHarness();
  h.jar.push({ name: '__csrf', value: 'csrf-sms', domain: 'music.163.com', path: '/' });
  h.routes['/api/sms/captcha/sent'] = { code: 200 };
  const sent = await h.auth.sendSmsCode('138-0013-8000');
  assert.deepEqual(sent, { retryAfterMs: 60000 });
  const call = h.calls.at(-1);
  assert.equal(call.crypto, 'weapi');
  assert.equal(call.apiPath, '/api/sms/captcha/sent');
  assert.equal(call.body.cellphone, '13800138000');
  assert.equal(call.body.ctcode, '86');
  assert.equal(call.body.secrete, 'music_middleuser_pclogin');
  assert.equal(call.body.csrf_token, 'csrf-sms');
  assert.equal(h.requests.at(-1).url, 'https://music.163.com/weapi/sms/captcha/sent');
  assert.match(h.requests.at(-1).opts.headers['User-Agent'], /Chrome\/124/);

  h.routes['/api/sms/captcha/sent'] = {
    code: 8821,
    message: '需要行为验证',
    data: { securityURL: '//music.163.com/security?token=abc' },
  };
  const risk = await h.auth.sendSmsCode('13800138000');
  assert.equal(risk.captchaUrl, 'https://music.163.com/security?token=abc');

  h.routes['/api/sms/captcha/sent'] = {
    code: 8821,
    message: '需要行为验证',
    data: { securityURL: 'https://evil.example.com/security' },
  };
  await assert.rejects(() => h.auth.sendSmsCode('13800138000'), /行为验证.*扫码登录/);

  h.routes['/api/sms/captcha/sent'] = { code: -462, message: '操作频繁' };
  await assert.rejects(() => h.auth.sendSmsCode('13800138000'), /操作过于频繁/);
  h.routes['/api/sms/captcha/sent'] = { code: 400, message: '手机号格式错误' };
  await assert.rejects(() => h.auth.sendSmsCode('13800138000'), /手机号格式错误/);
  await assert.rejects(() => h.auth.sendSmsCode('123'), /11 位手机号/);
});

test('短信登录成功：weapi 走与发短信一致的网页环境、回灌前先删同名旧 Cookie、校验账号并保存会话', async () => {
  const h = makeHarness();
  h.jar.push({ name: 'MUSIC_U', value: 'mu-old', domain: 'music.163.com', path: '/' });
  h.jar.push({ name: '__csrf', value: 'csrf-old', domain: 'music.163.com', path: '/' });
  h.routes['/api/w/login/cellphone'] = { code: 200, token: 'mu-sms', __csrf: 'csrf-new' };

  const session = await h.auth.smsLogin('13800138000', '123456');

  const loginCall = h.calls[0];
  assert.equal(loginCall.crypto, 'weapi');
  assert.equal(loginCall.apiPath, '/api/w/login/cellphone');
  assert.equal(loginCall.body.phone, '13800138000');
  assert.equal(loginCall.body.captcha, '123456');
  assert.equal(loginCall.body.countrycode, '86');
  assert.equal(loginCall.body.type, '1');
  assert.equal(loginCall.body.remember, 'true');
  assert.equal(loginCall.body.https, 'true');
  assert.equal(loginCall.body.secureCaptcha, '');
  assert.equal(h.requests[0].url, 'https://music.163.com/weapi/w/login/cellphone');

  const removeIdx = h.cookieCalls.findIndex((c) => c.op === 'remove' && c.name === 'MUSIC_U');
  const setIdx = h.cookieCalls.findIndex((c) => c.op === 'set' && c.name === 'MUSIC_U');
  assert.ok(removeIdx >= 0 && setIdx > removeIdx, 'MUSIC_U 必须先删后写');
  const musicUs = h.jar.filter((c) => c.name === 'MUSIC_U');
  assert.equal(musicUs.length, 1, '同名 MUSIC_U 不能重复');
  assert.equal(musicUs[0].value, 'mu-sms');
  assert.equal(musicUs[0].domain, 'interface.music.163.com');
  assert.equal(h.jar.filter((c) => c.name === '__csrf').length, 1);

  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].url, 'https://interface.music.163.com/eapi/w/nuser/account/get');
  const parsed = h.accountCalls[0];
  assert.equal(parsed.apiPath, '/api/w/nuser/account/get');
  assert.equal(parsed.body.header.MUSIC_U, 'mu-sms');
  assert.equal(parsed.body.header.__csrf, 'csrf-new');
  assert.match(parsed.body.header.deviceId, /^[0-9A-F]{52}$/);
  assert.equal(parsed.body.header.appver, '3.1.17.204416');
  assert.equal(parsed.body.e_r, false);
  assert.equal(parsed.body.header.buildver, String(Math.floor(Date.now() / 1000)));

  assert.equal(session.userId, '123456');
  assert.equal(session.nickname, '云村测试');
  assert.equal(session.avatarUrl, 'https://p1.music.126.net/avatar.jpg');
  assert.equal(session.vipType, '11');
  assert.equal(session.isMember, true);
  assert.equal(session.membershipLabel, '黑胶VIP');
  assert.equal(session.credentials.MUSIC_U, 'mu-sms');
  assert.equal(session.credentials.__csrf, 'csrf-new');
  assert.equal(session.credentials.userId, '123456');
  const saved = JSON.parse(await h.secrets.get('session'));
  assert.equal(saved.userId, '123456');
  assert.equal(saved.credentials.MUSIC_U, 'mu-sms');

  const deviceId = h.storage.get('device.v1');
  assert.match(deviceId, /^[0-9A-F]{52}$/);
  await h.auth.restoreSession(session.credentials);
  assert.equal(h.accountCalls[1].body.header.deviceId, deviceId);
});

test('短信登录失败：验证码错误、风控 8821、限流、失效与未拿到凭证', async () => {
  const h = makeHarness();
  h.routes['/api/w/login/cellphone'] = { code: 503, message: '验证码错误' };
  await assert.rejects(() => h.auth.smsLogin('13800138000', '123456'), /验证码错误/);
  h.routes['/api/w/login/cellphone'] = { code: 8821, message: '需要行为验证' };
  assert.deepEqual(await h.auth.smsLogin('13800138000', '123456'), {
    webLoginRequired: true,
    message: '网易云要求行为验证，请在官方网页完成登录。',
  });
  h.routes['/api/w/login/cellphone'] = { code: 10004, message: '当前登录存在安全风险，请稍后再试' };
  assert.deepEqual(await h.auth.smsLogin('13800138000', '123456'), {
    webLoginRequired: true,
    message: '网易云登录存在安全风险，请在官方网页完成登录。',
  });
  h.routes['/api/w/login/cellphone'] = {
    code: 10004,
    message: '当前登录存在安全风险，请稍后再试',
    data: { securityURL: '//music.163.com/security?scope=login&token=xyz' },
  };
  const captcha = await h.auth.smsLogin('13800138000', '123456');
  assert.deepEqual(captcha, {
    captchaUrl: 'https://music.163.com/security?scope=login&token=xyz',
    retryAfterMs: 60000,
  });
  h.routes['/api/w/login/cellphone'] = {
    code: 10004,
    message: '当前登录存在安全风险，请稍后再试',
    data: { securityURL: 'https://evil.example.com/security' },
  };
  assert.equal(
    (await h.auth.smsLogin('13800138000', '123456')).webLoginRequired,
    true,
  );
  // 登录失败响应里的普通回跳地址（redirectUrl）不是安全验证页，不能弹网页。
  h.routes['/api/w/login/cellphone'] = {
    code: 10004,
    message: '当前登录存在安全风险，请稍后再试',
    data: { redirectUrl: 'https://music.163.com/login?next=%2Fmember' },
  };
  assert.equal(
    (await h.auth.smsLogin('13800138000', '123456')).webLoginRequired,
    true,
  );
  // 接口地址直接交给浏览器会得到 403，也不能当成验证页。
  h.routes['/api/w/login/cellphone'] = {
    code: 10004,
    message: '当前登录存在安全风险，请稍后再试',
    data: { securityURL: 'https://music.163.com/weapi/w/login/cellphone' },
  };
  assert.equal(
    (await h.auth.smsLogin('13800138000', '123456')).webLoginRequired,
    true,
  );
  h.routes['/api/w/login/cellphone'] = { code: -462, message: '操作频繁' };
  await assert.rejects(
    () => h.auth.smsLogin('13800138000', '123456'),
    authError('rate-limited'),
  );
  h.routes['/api/w/login/cellphone'] = { code: 301 };
  await assert.rejects(
    () => h.auth.smsLogin('13800138000', '123456'),
    authError('auth-required'),
  );
  h.routes['/api/w/login/cellphone'] = { code: 200 };
  await assert.rejects(
    () => h.auth.smsLogin('13800138000', '123456'),
    authError('auth-required'),
  );
  await assert.rejects(() => h.auth.smsLogin('13800138000', '12a'), /短信中的验证码/);
  await assert.rejects(() => h.auth.smsLogin('123', '123456'), /11 位手机号/);
});

test('官方手机号登录：打开移动版官方登录页并校验会话', async () => {
  const h = makeHarness({
    webSession: {
      url: 'https://music.163.com/',
      cookies: { MUSIC_U: 'mu-web', __csrf: 'csrf-web', NMTID: 'nmtid-web' },
    },
  });
  assert.deepEqual(
    h.auth.getLoginMethods().map((m) => m.id),
    ['qr', 'web'],
  );
  const session = await h.auth.webLogin();
  assert.equal(session.userId, '123456');
  assert.equal(h.webSessions.length, 1);
  assert.equal(h.webSessions[0].url, 'https://music.163.com/m/login');
  assert.deepEqual(h.webSessions[0].finish, { cookie: 'MUSIC_U' });
  assert.match(h.webSessions[0].userAgent, /iPhone/);
  assert.match(h.webSessions[0].userAgent, /Mobile/);
  const saved = JSON.parse(await h.secrets.get('session'));
  assert.equal(saved.credentials.MUSIC_U, 'mu-web');
});

test('非会员账号不误报会员', async () => {
  const h = makeHarness({
    account: {
      code: 200,
      profile: { userId: 42, nickname: '普通用户', avatarUrl: '', vipType: 0 },
    },
    routes: { '/api/w/login/cellphone': { code: 200, token: 'mu-normal' } },
  });
  const session = await h.auth.smsLogin('13800138000', '123456');
  assert.equal(session.isMember, false);
  assert.equal(session.membershipLabel, '');
  assert.equal(session.avatarUrl, '');
});

test('扫码登录：新版 PC 协议 type=5 + scanlogin 确认页 + 风控状态 -> 确认成功', async () => {
  const h = makeHarness();
  h.routes['/api/login/qrcode/unikey'] = { code: 200, unikey: 'KEYABC' };
  const ticket = await h.auth.createQrLogin();
  assert.equal(ticket.qrId, 'KEYABC');
  const deviceId = h.storage.get('device.v1');
  assert.match(deviceId, /^[0-9A-F]{52}$/);
  const qrUrl = new URL(ticket.qrText);
  assert.equal(qrUrl.origin + qrUrl.pathname, 'https://st.music.163.com/st/platform/scanlogin');
  assert.equal(qrUrl.searchParams.get('codekey'), 'KEYABC');
  const chainId = qrUrl.searchParams.get('chainId') || '';
  assert.match(chainId, new RegExp('^v1_' + deviceId.toLowerCase() + '_pc_login_\\d+$'));
  assert.equal(qrUrl.searchParams.get('hdw_device'), 'pc');
  assert.equal(qrUrl.searchParams.get('hdw_appid'), 'pc');
  assert.equal(qrUrl.searchParams.get('hitExp'), '1');
  assert.equal(ticket.pollIntervalMs, 3000);
  assert.equal(ticket.expiresInMs, 300000);
  assert.match(ticket.message, /网易云音乐 App/);
  assert.match(ticket.message, /微信/);

  assert.equal(h.calls[0].crypto, 'pc-eapi');
  assert.equal(h.calls[0].apiPath, '/api/login/qrcode/unikey');
  assert.equal(h.calls[0].body.type, 5);
  assert.equal(h.calls[0].body.e_r, false);
  assert.deepEqual(h.calls[0].body.header, {
    os: 'pc',
    appver: '3.1.40.205461',
    deviceId: deviceId.toLowerCase(),
    requestId: 0,
    osver: 'Microsoft-Windows-11-Enterprise-Edition-build-26200-64bit',
  });
  assert.equal(h.requests[0].url, 'https://interfacepc.music.163.com/eapi/login/qrcode/unikey');
  assert.equal(
    h.requests[0].opts.headers.Cookie,
    'os=pc; appver=3.1.40.205461; deviceId=' + deviceId.toLowerCase() +
      '; requestId=0; osver=Microsoft-Windows-11-Enterprise-Edition-build-26200-64bit',
  );
  assert.equal(h.requests[0].opts.cookies, true);

  // 创建二维码阶段被风控与缺少 unikey
  h.routes['/api/login/qrcode/unikey'] = { code: 8821 };
  await assert.rejects(() => h.auth.createQrLogin(), /安全验证.*手机号登录/);
  h.routes['/api/login/qrcode/unikey'] = { code: 200 };
  await assert.rejects(() => h.auth.createQrLogin(), /没有返回登录二维码/);

  let next = { code: 801 };
  h.routes['/api/login/qrcode/client/login'] = () => next;
  assert.equal((await h.auth.pollQrLogin(ticket.qrId)).status, 'pending');
  assert.equal(h.calls.at(-1).crypto, 'pc-eapi');
  assert.equal(h.calls.at(-1).apiPath, '/api/login/qrcode/client/login');
  assert.equal(h.calls.at(-1).body.key, 'KEYABC');
  assert.equal(h.calls.at(-1).body.type, 5);
  assert.equal(h.calls.at(-1).body.header.os, 'pc');
  assert.equal(h.requests.at(-1).opts.headers['X-loginMethod'], undefined);
  assert.equal(h.requests.at(-1).opts.headers['x-login-chain-id'], undefined);

  next = { code: 802 };
  const scanned = await h.auth.pollQrLogin(ticket.qrId);
  assert.equal(scanned.status, 'scanned');
  assert.ok(scanned.message);

  next = { code: 800 };
  assert.equal((await h.auth.pollQrLogin(ticket.qrId)).status, 'expired');
  next = { code: 810 };
  assert.equal((await h.auth.pollQrLogin(ticket.qrId)).status, 'expired');

  next = { code: 811 };
  const cancelled = await h.auth.pollQrLogin(ticket.qrId);
  assert.equal(cancelled.status, 'cancelled');
  assert.match(cancelled.message, /取消/);

  // 风控类返回统一收起二维码并引导手机号登录
  for (const riskCode of [8821, 8810, -462, -460]) {
    next = { code: riskCode, message: '需要行为验证' };
    const risk = await h.auth.pollQrLogin(ticket.qrId);
    assert.equal(risk.status, 'cancelled');
    assert.match(risk.message, /风控.*手机号登录/);
    assert.doesNotMatch(risk.message, /网页登录/);
  }
  assert.ok(h.logs.some((l) => l.includes('8821')));

  // 确认成功：优先使用响应体 cookie 字符串，按名清掉旧 Cookie 后回灌单条 hostOnly 到 API host
  h.routes['/api/login/qrcode/client/login'] = () => {
    h.jar.push({ name: 'MUSIC_U', value: 'mu-qr', domain: '.music.163.com', path: '/' });
    h.jar.push({ name: '__csrf', value: 'csrf-qr', domain: '.music.163.com', path: '/' });
    return { code: 803 };
  };
  const ok = await h.auth.pollQrLogin(ticket.qrId);
  assert.equal(ok.status, 'confirmed');
  assert.equal(ok.session.userId, '123456');
  const musicUs = h.jar.filter((c) => c.name === 'MUSIC_U');
  assert.equal(musicUs.length, 1);
  assert.equal(musicUs[0].value, 'mu-qr');
  assert.equal(musicUs[0].domain, 'interface.music.163.com');
  assert.equal(JSON.parse(await h.secrets.get('session')).credentials.MUSIC_U, 'mu-qr');
  assert.ok(h.logs.some((l) => l.includes('803')));

  // 803 响应体直接带 cookie 字符串时优先使用（不依赖 Set-Cookie 是否已进罐）
  h.jar.length = 0;
  h.routes['/api/login/qrcode/client/login'] = () => ({
    code: 803,
    cookie: 'MUSIC_U=mu-body; __csrf=csrf-body; NMTID=nmtid-body; Path=/',
  });
  const fromBody = await h.auth.pollQrLogin(ticket.qrId);
  assert.equal(fromBody.status, 'confirmed');
  assert.equal(JSON.parse(await h.secrets.get('session')).credentials.MUSIC_U, 'mu-body');
  assert.equal(h.jar.filter((c) => c.name === 'MUSIC_U').length, 1);

  // 确认但没拿到凭证
  h.routes['/api/login/qrcode/client/login'] = () => {
    h.jar.length = 0;
    return { code: 803 };
  };
  await assert.rejects(() => h.auth.pollQrLogin(ticket.qrId), authError('auth-required'));

  // 限流与未知错误
  next = { code: 405 };
  h.routes['/api/login/qrcode/client/login'] = () => next;
  await assert.rejects(() => h.auth.pollQrLogin(ticket.qrId), authError('rate-limited'));
  h.routes['/api/login/qrcode/client/login'] = () => ({ code: 999, message: '未知状态' });
  await assert.rejects(() => h.auth.pollQrLogin(ticket.qrId), /扫码登录失败/);
  await assert.rejects(() => h.auth.pollQrLogin(''), /二维码票据为空/);
  await assert.rejects(() => h.auth.pollQrLogin('|chain-only'), /二维码票据为空/);
});

test('恢复登录：凭证有效返回会话；账号接口 301 返回 null；网络错误抛出', async () => {
  const h = makeHarness();
  const ok = await h.auth.restoreSession({ v: 1, MUSIC_U: 'mu-restore', userId: '123456' });
  assert.equal(ok.userId, '123456');
  assert.equal(h.jar.filter((c) => c.name === 'MUSIC_U').length, 1);

  h.replies.account = { code: 301 };
  const expired = await h.auth.restoreSession({ v: 1, MUSIC_U: 'mu-restore', userId: '123456' });
  assert.equal(expired, null);

  h.replies.networkError = new Error('network down');
  await assert.rejects(
    () => h.auth.restoreSession({ v: 1, MUSIC_U: 'mu-restore', userId: '123456' }),
    /network down/,
  );

  assert.equal(await h.auth.restoreSession(null), null);
  assert.equal(await h.auth.restoreSession({}), null);
  assert.equal(await h.auth.restoreSession({ MUSIC_U: '  ' }), null);
});

test('续期：重新校验当前会话并刷新资料；失效返回 null；限流语义错误抛出', async () => {
  const h = makeHarness();
  const session = await h.auth.refreshSession({ v: 1, MUSIC_U: 'mu-refresh', userId: '123456' });
  assert.equal(session.userId, '123456');
  assert.equal(h.requests[0].url, 'https://interface.music.163.com/eapi/w/nuser/account/get');
  assert.equal(h.accountCalls.length, 1);
  assert.equal(
    h.calls.some((c) => c.apiPath === '/api/login/token/refresh'),
    false,
    '不再调用对网页 Cookie 会话不适用、会返回 400 的续期接口',
  );

  h.replies.account = { code: 301 };
  assert.equal(
    await h.auth.refreshSession({ v: 1, MUSIC_U: 'mu-refresh', userId: '123456' }),
    null,
  );

  h.replies.account = { code: -462 };
  await assert.rejects(
    () => h.auth.refreshSession({ v: 1, MUSIC_U: 'mu-refresh', userId: '123456' }),
    authError('rate-limited'),
  );
  assert.equal(await h.auth.refreshSession(null), null);
});

test('退出登录：清空 Cookie、会话密文与账号缓存', async () => {
  const h = makeHarness();
  await loginAs(h);
  assert.equal(h.jar.length, 1);
  assert.ok(h.secrets.has('session'));
  h.storage.set('playlists.v1', { owner: '123456', likedId: '1', items: [] });
  await h.auth.logout();
  assert.equal(h.jar.length, 0);
  assert.equal(h.secrets.has('session'), false);
  assert.equal(h.storage.has('playlists.v1'), false);
});

test('刷新接口 HTTP 失败按语义错误处理', async () => {
  const h = makeHarness();
  h.host.net.fetch = async () => response(503, 'bad gateway');
  await assert.rejects(
    () => h.auth.restoreSession({ v: 1, MUSIC_U: 'mu-fail', userId: '1' }),
    authError('network'),
  );
});

test('未登录调用账号能力：报 auth-required，不发请求', async () => {
  const h = makeHarness();
  await assert.rejects(() => h.library.getUserPlaylists(), authError('auth-required'));
  await assert.rejects(() => h.recs.getDailySongs(), authError('auth-required'));
  await assert.rejects(() => h.recs.getFmTracks('fm'), authError('auth-required'));
  await assert.rejects(() => h.mutations.likeSong({ id: 1 }, true), authError('auth-required'));
  assert.equal(h.calls.length, 0);
});

// ---------- 搜索 ----------

test('搜索：映射字段、分页 offset、空关键词不请求、风控 460 转语义错误', async () => {
  const h = makeHarness({
    routes: {
      '/api/cloudsearch/pc': {
        code: 200,
        result: {
          songCount: 42,
          songs: [
            songFixture(1001, {
              name: '晴天',
              ar: [{ name: '周杰伦' }],
              al: { name: '叶惠美', picUrl: 'http://p1.music.126.net/a.jpg' },
              dt: 269000,
              fee: 1,
              privilege: { fee: 1, maxBrLevel: 'lossless', pl: 0, st: 0 },
            }),
            songFixture(1002, { ar: [], al: {}, dt: 1000 }),
          ],
        },
      },
    },
  });
  const res = await h.search.searchSongs('晴天', 2, 20);
  assert.deepEqual(h.calls[0].body.s, '晴天');
  assert.equal(h.calls[0].body.type, 1);
  assert.equal(h.calls[0].body.limit, 20);
  assert.equal(h.calls[0].body.offset, 20);
  assert.equal(h.calls[0].body.total, true);
  assert.equal(res.total, 42);
  assert.equal(res.hasMore, true);
  assert.equal(res.items.length, 2);
  const first = res.items[0];
  assert.equal(first.id, '1001');
  assert.equal(first.title, '晴天');
  assert.deepEqual(first.artists, [{ name: '周杰伦' }]);
  assert.deepEqual(first.album, { name: '叶惠美' });
  assert.equal(first.durationMs, 269000);
  assert.equal(first.coverUrl, 'https://p1.music.126.net/a.jpg?param=400y400');
  assert.equal(first.vip, true);
  assert.equal(first.quality, 'flac');
  assert.equal(first.data.fee, 1);
  const second = res.items[1];
  assert.deepEqual(second.artists, [{ name: '未知歌手' }]);
  assert.equal(second.album, undefined);
  // 第 3 页只剩 2 条
  await h.search.searchSongs('晴天', 3, 20);
  assert.equal(h.calls[1].body.offset, 40);

  const empty = await h.search.searchSongs('   ', 1, 20);
  assert.deepEqual(empty, { items: [], total: 0, hasMore: false });
  assert.equal(h.calls.length, 2);

  // 平台限制 460
  const h2 = makeHarness({ routes: { '/api/cloudsearch/pc': { code: -460 } } });
  await assert.rejects(() => h2.search.searchSongs('x', 1, 20), authError('rate-limited'));
  // 最后一页
  const h3 = makeHarness({
    routes: { '/api/cloudsearch/pc': { code: 200, result: { songCount: 2, songs: [songFixture(1), songFixture(2)] } } },
  });
  const last = await h3.search.searchSongs('x', 1, 20);
  assert.equal(last.hasMore, false);
});

// ---------- 取流 ----------

test('取流：优先无损，无地址逐级降级；请求参数与返回字段正确', async () => {
  const levels = [];
  const h = makeHarness({
    routes: {
      '/api/song/enhance/player/url/v1': (body) => {
        levels.push(body.level);
        if (body.level === 'lossless') return { code: 200, data: [{ id: 1001, url: '', code: 200 }] };
        return {
          code: 200,
          data: [{ id: 1001, url: 'https://m7.music.126.net/audio.mp3', type: 'mp3', br: 320000 }],
        };
      },
    },
  });
  const src = await h.playback.getAudioSource({ id: '1001' }, 'lossless');
  assert.deepEqual(levels, ['lossless', 'exhigh']);
  assert.equal(h.calls[0].body.ids, '[1001]');
  assert.equal(h.calls[0].body.encodeType, 'flac');
  assert.equal(src.url, 'https://m7.music.126.net/audio.mp3');
  assert.equal(src.format, 'mp3');
  assert.equal(src.quality, 'high');
  assert.equal(src.bitrate, 320000);
  assert.equal(src.partial, false);
  assert.match(src.headers['User-Agent'], /NeteaseMusicDesktop/);
});

test('取流：标准音质不升档；试听片段返回 partial；无地址报 no-stream；缺 id 报错', async () => {
  const levels = [];
  const h = makeHarness({
    routes: {
      '/api/song/enhance/player/url/v1': (body) => {
        levels.push(body.level);
        if (body.level === 'standard' && body.ids === '[1001]') {
          return {
            code: 200,
            data: [
              {
                id: 1001,
                url: 'https://m7.music.126.net/trial.mp3',
                type: 'mp3',
                br: 128000,
                freeTrialInfo: { start: 0, end: 30 },
              },
            ],
          };
        }
        return { code: 200, data: [{ id: 1001, url: '', code: 200 }] };
      },
    },
  });
  const src = await h.playback.getAudioSource({ id: '1001' }, 'standard');
  assert.deepEqual(levels, ['standard']);
  assert.equal(src.quality, 'standard');
  assert.equal(src.partial, true);
  assert.equal(src.bitrate, 128000);

  assert.deepEqual(levels, ['standard']);
  await assert.rejects(() => h.playback.getAudioSource({ id: '9' }, 'high'), authError('no-stream'));
  // high 计划只降 standard
  assert.deepEqual(levels.slice(-2), ['exhigh', 'standard']);
  await assert.rejects(() => h.playback.getAudioSource({}, 'high'), /缺少歌曲 id/);
});

// ---------- 歌词 ----------

test('歌词：优先返回 YRC；没有 YRC 回退 LRC；纯音乐/空白返回 null；无需登录', async () => {
  const h = makeHarness({
    routes: {
      '/api/song/lyric': (body) => {
        if (body.id === 1002) return { code: 200, lrc: { lyric: '' } };
        if (body.id === 1003) {
          return {
            code: 200,
            lrc: { lyric: '[00:05.00]逐行' },
            yrc: { lyric: '[5000,1000](5000,500,0)逐(5500,500,0)行' },
          };
        }
        return { code: 200, lrc: { lyric: '[00:00.00]哦\n[00:05.00]歌词' } };
      },
    },
  });
  const yrc = await h.lyrics.getLyrics({ id: '1003' });
  assert.equal(yrc.format, 'yrc');
  assert.ok(yrc.raw.includes('(5000,500,0)逐'));
  assert.equal(h.calls[0].body.id, 1003);
  assert.equal(h.calls[0].body.lv, -1);
  assert.equal(h.calls[0].body.tv, -1);
  assert.equal(h.calls[0].body.yv, 1);
  assert.equal(h.calls[0].body.showRole, true);
  const lrc = await h.lyrics.getLyrics({ id: '1001' });
  assert.equal(lrc.format, 'lrc');
  assert.ok(lrc.raw.includes('[00:05.00]歌词'));
  assert.equal(await h.lyrics.getLyrics({ id: '1002' }), null);
  assert.equal(await h.lyrics.getLyrics({}), null);
});

// ---------- 歌曲评论（只读） ----------

function commentFixture(id, extra = {}) {
  return Object.assign(
    {
      commentId: id,
      content: '评论' + id,
      time: 1767000000000,
      likedCount: 12,
      liked: false,
      user: {
        userId: 900 + id,
        nickname: '云村' + id,
        avatarUrl: 'http://p1.music.126.net/c' + id + '.jpg',
      },
    },
    extra,
  );
}

test('评论：最热取 hotComments + total 且不翻页，空热评回退最新；字段映射与头像转 https', async () => {
  const h = makeHarness({
    routes: {
      '/api/v1/resource/comments/R_SO_4_347230': (body) => {
        assert.equal(body.rid, 347230);
        assert.equal(body.limit, 20);
        assert.equal(body.offset, 0);
        if (h.calls.length === 1) {
          return {
            code: 200,
            total: 70750,
            more: true,
            hotComments: [
              commentFixture(501, {
                replyCount: 3,
                beReplied: [
                  {
                    beRepliedCommentId: 88,
                    content: '原楼层内容',
                    user: { userId: 7, nickname: '被回复的人' },
                  },
                ],
              }),
              commentFixture(502, { content: '' }),
            ],
            comments: [commentFixture(601)],
          };
        }
        return {
          code: 200,
          total: 70750,
          more: true,
          hotComments: [],
          comments: [commentFixture(601)],
        };
      },
    },
  });
  const song = { id: '347230', source: 'netease', data: { id: 347230 } };
  const hot = await h.comments.getComments(song, 'hot', '', 20);
  assert.equal(h.calls[0].apiPath, '/api/v1/resource/comments/R_SO_4_347230');
  assert.equal(h.calls[0].crypto, 'eapi');
  assert.equal(hot.items.length, 1);
  assert.equal(hot.items[0].id, '501');
  assert.equal(hot.items[0].content, '评论501');
  assert.equal(hot.items[0].createdAtMs, 1767000000000);
  assert.equal(hot.items[0].user.nickname, '云村501');
  assert.equal(hot.items[0].user.id, '1401');
  assert.equal(hot.items[0].user.avatarUrl, 'https://p1.music.126.net/c501.jpg');
  assert.equal(hot.items[0].likedCount, 12);
  assert.equal(hot.items[0].liked, false);
  assert.equal(hot.items[0].replyCount, 3);
  assert.deepEqual(hot.items[0].replyTo, {
    commentId: '88',
    nickname: '被回复的人',
    content: '原楼层内容',
  });
  assert.equal(hot.hasMore, false);
  assert.equal(hot.nextCursor, undefined);
  assert.equal(hot.total, 70750);

  const fallback = await h.comments.getComments(song, 'hot', '', 20);
  assert.deepEqual(fallback.items.map((x) => x.id), ['601']);
  assert.equal(fallback.hasMore, false);
});

test('评论：最新分页按 offset 游标翻页，more=false / 空页终止；缺 song id 报错', async () => {
  const h = makeHarness({
    routes: {
      '/api/v1/resource/comments/R_SO_4_347230': (body) => {
        if (body.offset === 0) {
          return {
            code: 200,
            total: 45,
            more: true,
            hotComments: [],
            comments: [commentFixture(701), commentFixture(702)],
          };
        }
        if (body.offset === 2) {
          return {
            code: 200,
            total: 45,
            more: false,
            hotComments: [],
            comments: [commentFixture(703)],
          };
        }
        return { code: 200, more: true, hotComments: [], comments: [] };
      },
    },
  });
  const song = { id: '347230', source: 'netease', data: { id: 347230 } };
  const page1 = await h.comments.getComments(song, 'latest', '', 2);
  assert.equal(h.calls[0].body.limit, 2);
  assert.equal(h.calls[0].body.offset, 0);
  assert.deepEqual(page1.items.map((x) => x.id), ['701', '702']);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 'o:2');
  assert.equal(page1.total, 45);

  const page2 = await h.comments.getComments(song, 'latest', page1.nextCursor, 2);
  assert.equal(h.calls[1].body.offset, 2);
  assert.deepEqual(page2.items.map((x) => x.id), ['703']);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.nextCursor, undefined);

  const empty = await h.comments.getComments(song, 'latest', 'o:4', 2);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.hasMore, false);
  assert.equal(empty.nextCursor, undefined);

  await assert.rejects(() => h.comments.getComments({}, 'latest', '', 20), /缺少歌曲 id/);
});

test('评论：301 映射 auth-required，限流/网络错误映射语义码，不污染全局登录态', async () => {
  let mode = 'auth';
  const h = makeHarness({
    routes: {
      '/api/v1/resource/comments/R_SO_4_347230': () => {
        if (mode === 'auth') return { code: 301, message: '需要登录' };
        if (mode === 'rate') return { code: -460, message: '太频繁' };
        return { code: 500, message: '服务异常' };
      },
    },
  });
  const song = { id: '347230', source: 'netease' };
  await assert.rejects(
    () => h.comments.getComments(song, 'hot', '', 20),
    (err) => err.code === 'auth-required' && /登录/.test(err.message),
  );
  mode = 'rate';
  await assert.rejects(
    () => h.comments.getComments(song, 'hot', '', 20),
    (err) => err.code === 'rate-limited' && /频繁/.test(err.message),
  );
  mode = 'other';
  await assert.rejects(() => h.comments.getComments(song, 'hot', '', 20), /500/);

  h.replies.networkError = new Error('socket closed');
  await assert.rejects(
    () => h.comments.getComments(song, 'hot', '', 20),
    (err) => err.code === 'network' && /网络/.test(err.message),
  );
});

test('评论：楼中楼 floor/get 参数与分页游标、回复引用映射、空页终止', async () => {
  const h = makeHarness({
    routes: {
      '/api/resource/comment/floor/get': (body) => {
        assert.equal(body.parentCommentId, '5031795');
        assert.equal(body.threadId, 'R_SO_4_347230');
        assert.equal(body.time, -1);
        assert.equal(body.limit, 2);
        if (body.offset === 0) {
          return {
            code: 200,
            data: {
              ownerComment: commentFixture(5031795),
              comments: [
                commentFixture(801, {
                  time: 1767000000,
                  beReplied: [
                    {
                      beRepliedCommentId: 5031795,
                      content: '主楼',
                      user: { userId: 1, nickname: '楼主人' },
                    },
                  ],
                }),
                commentFixture(802),
              ],
              hasMore: true,
              totalCount: 3,
            },
          };
        }
        return {
          code: 200,
          data: { comments: [commentFixture(803)], hasMore: false, totalCount: 3 },
        };
      },
    },
  });
  const song = { id: '347230', source: 'netease' };
  const page1 = await h.comments.getReplies(song, '5031795', '', 2);
  assert.equal(h.calls[0].apiPath, '/api/resource/comment/floor/get');
  assert.equal(h.calls[0].crypto, 'eapi');
  assert.deepEqual(page1.items.map((x) => x.id), ['801', '802']);
  assert.equal(page1.items[0].createdAtMs, 1767000000000);
  assert.equal(page1.items[0].replyTo.nickname, '楼主人');
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 'o:2');
  assert.equal(page1.total, 3);

  const page2 = await h.comments.getReplies(song, '5031795', page1.nextCursor, 2);
  assert.equal(h.calls[1].body.offset, 2);
  assert.deepEqual(page2.items.map((x) => x.id), ['803']);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.nextCursor, undefined);

  await assert.rejects(
    () => h.comments.getReplies(song, '', '', 10),
    /缺少评论 id/,
  );
});

// ---------- 资料库 ----------

function libraryRoutes(state) {
  return {
    '/api/user/playlist': () => ({ code: 200, more: false, playlist: state.playlists }),
    '/api/v6/playlist/detail': (body) => {
      state.detailCalls.push(String(body.id));
      const entry = state.tracks[String(body.id)];
      return { code: 200, playlist: { id: body.id, trackIds: (entry || []).map((id) => ({ id })) } };
    },
    '/api/v3/song/detail': (body) => {
      const ids = JSON.parse(body.c).map((x) => Number(x.id));
      state.songDetailCalls.push(ids);
      // 故意打乱返回顺序，验证插件按歌单 trackIds 顺序还原
      const songs = ids
        .slice()
        .reverse()
        .map((id) => songFixture(id, { privilege: { maxBrLevel: 'exhigh', fee: 0 } }));
      return { code: 200, songs, privileges: songs.map((s) => s.privilege) };
    },
  };
}

function baseLibraryState() {
  return {
    detailCalls: [],
    songDetailCalls: [],
    playlists: [
      {
        id: 1,
        name: '我喜欢的音乐',
        userId: 123456,
        specialType: 5,
        trackCount: 2,
        coverImgUrl: 'http://p1.music.126.net/c.jpg',
      },
      { id: 2, name: '我的歌单', userId: 123456, specialType: 0, trackCount: 3 },
      { id: 3, name: '收藏的别人的', userId: 999, specialType: 0, trackCount: 0, subscribed: true },
    ],
    tracks: { 1: [1001, 1002], 2: [201, 202, 203] },
  };
}

test('账号歌单：映射 isLiked/isOwn，缓存后再次调用不再请求；歌单详情按顺序还原歌曲', async () => {
  const state = baseLibraryState();
  const h = makeHarness({ routes: libraryRoutes(state) });
  await loginAs(h);

  const lists = await h.library.getUserPlaylists();
  assert.equal(lists.length, 3);
  assert.equal(lists[0].id, '1');
  assert.equal(lists[0].isLiked, true);
  assert.equal(lists[0].isOwn, true);
  assert.equal(lists[0].coverUrl, 'https://p1.music.126.net/c.jpg?param=400y400');
  assert.equal(lists[1].isLiked, false);
  assert.equal(lists[1].isOwn, true);
  assert.equal(lists[2].isOwn, false);
  assert.equal(lists[2].data.subscribed, true);
  const playlistCalls = h.calls.filter((c) => c.apiPath === '/api/user/playlist').length;
  assert.equal(playlistCalls, 1);
  const cached = h.storage.get('playlists.v1');
  assert.equal(cached.owner, '123456');
  assert.equal(cached.likedId, '1');

  await h.library.getUserPlaylists();
  assert.equal(h.calls.filter((c) => c.apiPath === '/api/user/playlist').length, 1, '命中缓存');

  const page = await h.library.getPlaylistTracks('2', 1, 300);
  assert.equal(page.total, 3);
  assert.equal(page.hasMore, false);
  assert.deepEqual(page.items.map((s) => s.id), ['201', '202', '203']);
  assert.equal(page.items[0].quality, '320k');
  assert.deepEqual(state.detailCalls, ['2']);
  assert.deepEqual(state.songDetailCalls, [[201, 202, 203]]);
});

test('歌单分页：按 page/pageSize 切片，hasMore 正确；超过 200 首分批拉详情', async () => {
  const state = baseLibraryState();
  const bigIds = Array.from({ length: 205 }, (_, i) => 3000 + i);
  state.tracks[2] = bigIds;
  const h = makeHarness({ routes: libraryRoutes(state) });
  await loginAs(h);

  const p2 = await h.library.getPlaylistTracks('2', 2, 2);
  assert.deepEqual(p2.items.map((s) => s.id), ['3002', '3003']);
  assert.equal(p2.total, 205);
  assert.equal(p2.hasMore, true);

  const p1 = await h.library.getPlaylistTracks('2', 1, 300);
  assert.equal(p1.items.length, 205);
  assert.equal(p1.items[0].id, '3000');
  assert.equal(p1.items[204].id, '3204');
  assert.equal(p1.hasMore, false);
  const batches = state.songDetailCalls.filter((b) => b.length !== 2 && b.every((id) => id >= 3000));
  assert.deepEqual(batches.map((b) => b.length), [200, 5]);

  await assert.rejects(() => h.library.getPlaylistTracks('', 1, 300), /缺少歌单 id/);
});

test('我喜欢的音乐：使用缓存里的 likedId 拉取；无 likedId 时重拉歌单列表', async () => {
  const state = baseLibraryState();
  const h = makeHarness({ routes: libraryRoutes(state) });
  await loginAs(h);
  const liked = await h.library.getLikedSongs(1, 300);
  assert.deepEqual(liked.items.map((s) => s.id), ['1001', '1002']);
  assert.equal(state.detailCalls[0], '1');

  // 没有任何喜欢歌曲歌单：返回空
  const state2 = baseLibraryState();
  state2.playlists = [state2.playlists[1]];
  const h2 = makeHarness({ routes: libraryRoutes(state2) });
  await loginAs(h2);
  const empty = await h2.library.getLikedSongs(1, 300);
  assert.deepEqual(empty, { items: [], total: 0, hasMore: false });
});

test('有 secrets 里的旧会话但内存为空：首次调用自动加载并可用', async () => {
  const state = baseLibraryState();
  const h = makeHarness({ routes: libraryRoutes(state) });
  // 手工写入 Cookie 与 secrets，不调用 restoreSession
  h.jar.push({ name: 'MUSIC_U', value: 'mu-saved', domain: 'interface.music.163.com', path: '/' });
  await h.secrets.set(
    'session',
    JSON.stringify({ userId: '123456', credentials: { MUSIC_U: 'mu-saved', userId: '123456' } }),
  );
  const lists = await h.library.getUserPlaylists();
  assert.equal(lists.length, 3);
});

// ---------- 推荐 ----------

test('推荐歌单：读取当前账号个性化推荐并映射为公开歌单 DTO', async () => {
  const h = makeHarness({
    routes: {
      '/api/v1/discovery/recommend/resource': {
        code: 200,
        recommend: [
          {
            id: 991, type: 1, name: '夜晚的歌单', copywriter: '夜深了，听点慢的',
            picUrl: 'http://p1.music.126.net/a.jpg', trackCount: 30, playCount: 12345,
            creator: { nickname: '编辑' },
          },
          { id: 991, type: 1, name: '重复歌单' },
          { id: '', name: '缺 id' },
          { id: 992, type: 1, name: '' },
        ],
      },
    },
  });
  await assert.rejects(() => h.recs.getRecommendedPlaylists(), authError('auth-required'));
  await loginAs(h);
  const list = await h.recs.getRecommendedPlaylists();
  assert.deepEqual(list, [{
    id: '991',
    name: '夜晚的歌单',
    coverUrl: 'https://p1.music.126.net/a.jpg?param=400y400',
    creator: '编辑',
    trackCount: 30,
    playCount: 12345,
    description: '夜深了，听点慢的',
    data: { neteasePlaylistId: '991', type: 1 },
  }]);
  const call = h.calls.find((c) => c.apiPath === '/api/v1/discovery/recommend/resource');
  assert.ok(call, '应请求当前账号的推荐歌单接口');
  assert.equal(call.body.uid, undefined, '推荐歌单按登录态下发，不需要显式传 uid');
});

test('每日推荐：返回歌曲 DTO 列表', async () => {
  const h = makeHarness({
    routes: {
      '/api/v3/discovery/recommend/songs': {
        code: 200,
        data: { dailySongs: [songFixture(11), songFixture(12, { fee: 1 })] },
      },
    },
  });
  await loginAs(h);
  const songs = await h.recs.getDailySongs();
  assert.deepEqual(songs.map((s) => s.id), ['11', '12']);
  assert.equal(songs[1].vip, true);
});

test('私人漫游：频道与入口、取流批次、垃圾桶反馈带 songId/alg/time，普通切歌不调垃圾桶', async () => {
  const trash = [];
  let batch = 0;
  const h = makeHarness({
    routes: {
      '/api/v1/radio/get': () => {
        batch++;
        return { code: 200, data: [songFixture(500 + batch)] };
      },
      '/api/radio/trash/add': (body) => {
        trash.push(body);
        return { code: 200 };
      },
    },
  });
  await loginAs(h);
  const channels = h.recs.getFmChannels();
  assert.deepEqual(channels.map((c) => c.id), ['fm']);
  assert.equal(channels[0].personal, true);
  const entries = h.recs.getRecommendationEntries();
  assert.equal(entries[0].id, 'fm');
  assert.equal(entries[0].personal, true);
  assert.ok(entries[0].name);

  const first = await h.recs.getFmTracks('fm');
  assert.deepEqual(first.items.map((s) => s.id), ['501']);
  assert.equal(first.hasMore, true);

  const afterGarbage = await h.recs.reportFmFeedback({ id: '501' }, { action: 'garbage', playtime: 12 });
  assert.equal(trash.length, 1);
  assert.equal(trash[0].songId, 501);
  assert.equal(trash[0].alg, 'RT');
  assert.equal(trash[0].time, 25, '播放时长下限保护为 25 秒');
  assert.deepEqual(afterGarbage.map((s) => s.id), ['502']);

  const afterSkip = await h.recs.reportFmFeedback({ id: '502' }, { action: 'skip', playtime: 60 });
  assert.equal(trash.length, 1, '普通切歌不调用垃圾桶接口');
  assert.deepEqual(afterSkip.map((s) => s.id), ['503']);

  await h.recs.reportFmFeedback({ id: '503' }, { garbage: true, playtime: 80 });
  assert.equal(trash[1].time, 80);
  await assert.rejects(() => h.recs.reportFmFeedback({}, { action: 'garbage' }), /缺少歌曲 id/);
});

test('私人漫游可选项目录：听歌模式 3 项 + 场景模式 3 项，默认选中默认模式，非 fm 频道返回空目录', () => {
  const h = makeHarness();
  assert.equal(typeof h.recs.getFmOptions, 'function');
  const catalog = h.recs.getFmOptions('fm');
  assert.equal(catalog.selectedId, 'mode:DEFAULT');
  assert.ok(catalog.subtitle.length > 0);
  assert.deepEqual(catalog.groups.map((g) => [g.id, g.title, g.layout]), [
    ['mode', '听歌模式', 'chips'],
    ['scene', '场景模式', 'grid'],
  ]);
  assert.deepEqual(catalog.groups[0].options.map((o) => [o.id, o.name]), [
    ['mode:DEFAULT', '默认模式'],
    ['mode:FAMILIAR', '熟悉模式'],
    ['mode:EXPLORE', '探索模式'],
  ]);
  assert.deepEqual(catalog.groups[1].options.map((o) => [o.id, o.name]), [
    ['scene:EXERCISE', '运动'],
    ['scene:FOCUS', '专注'],
    ['scene:NIGHT_EMO', '夜间 emo'],
  ]);
  const ids = catalog.groups.flatMap((g) => g.options.map((o) => o.id));
  assert.equal(new Set(ids).size, ids.length, '选项 id 不能重复');
  assert.ok(ids.every((id) => id.length <= 32), '选项 id 不能超过宿主 32 字符上限');
  assert.ok(catalog.groups.flatMap((g) => g.options).every((o) => o.name.length <= 16));
  assert.equal(h.recs.getFmOptions('').groups.length, 2, '空频道按 fm 处理');
  assert.deepEqual(h.recs.getFmOptions('other'), { groups: [], selectedId: '', subtitle: '' });
});

test('私人漫游模式参数：听歌模式传 mode、场景模式传 mode+subMode，空选项保持旧请求；非法选项直接拒绝', async () => {
  const h = makeHarness({
    routes: {
      '/api/v1/radio/get': (body) => ({ code: 200, data: [songFixture(600 + h.calls.length, { name: body.mode || '默认' })] }),
    },
  });
  await loginAs(h);
  const radioBodies = () => h.calls.filter((c) => c.apiPath === '/api/v1/radio/get').map((c) => c.body);

  await h.recs.getFmTracks('fm');
  assert.equal(radioBodies()[0].mode, undefined, '不传选项时保持原请求，不带 mode/subMode');
  assert.equal(radioBodies()[0].subMode, undefined);

  await h.recs.getFmTracks('fm', 'mode:FAMILIAR');
  assert.equal(radioBodies()[1].mode, 'FAMILIAR');
  assert.equal(radioBodies()[1].subMode, undefined);

  await h.recs.getFmTracks('fm', 'mode:EXPLORE');
  assert.equal(radioBodies()[2].mode, 'EXPLORE');
  assert.equal(radioBodies()[2].subMode, undefined);

  await h.recs.getFmTracks('fm', 'scene:EXERCISE');
  assert.equal(radioBodies()[3].mode, 'SCENE_RCMD');
  assert.equal(radioBodies()[3].subMode, 'EXERCISE');

  await h.recs.getFmTracks('fm', ' scene:NIGHT_EMO ');
  assert.equal(radioBodies()[4].mode, 'SCENE_RCMD');
  assert.equal(radioBodies()[4].subMode, 'NIGHT_EMO');

  const before = h.calls.length;
  await assert.rejects(() => h.recs.getFmTracks('fm', 'abc'), /不支持的听歌模式或场景/);
  await assert.rejects(() => h.recs.getFmTracks('fm', 'mode:FOCUS'), /不支持的听歌模式或场景/);
  await assert.rejects(() => h.recs.getFmTracks('fm', 'SCENE_RCMD'), /不支持的听歌模式或场景/);
  assert.equal(h.calls.length, before, '非法选项不应发出网络请求');
});

test('私人漫游反馈沿用当前模式：切歌和不喜欢都带 optionId 续批，非法 optionId 不调垃圾桶', async () => {
  const trash = [];
  const h = makeHarness({
    routes: {
      '/api/v1/radio/get': (body) => ({
        code: 200,
        data: [songFixture(700 + h.calls.length, { name: (body.mode || '默认') + ':' + (body.subMode || '') })],
      }),
      '/api/radio/trash/add': (body) => {
        trash.push(body);
        return { code: 200 };
      },
    },
  });
  await loginAs(h);
  const radioBodies = () => h.calls.filter((c) => c.apiPath === '/api/v1/radio/get').map((c) => c.body);

  const skip = await h.recs.reportFmFeedback(
    { id: '701' },
    { action: 'skip', playtime: 50, optionId: 'mode:EXPLORE' },
  );
  assert.equal(radioBodies()[0].mode, 'EXPLORE');
  assert.equal(radioBodies()[0].subMode, undefined);
  assert.equal(skip.length, 1);
  assert.equal(trash.length, 0);

  const garbage = await h.recs.reportFmFeedback(
    { id: '702' },
    { action: 'garbage', playtime: 30, optionId: 'scene:NIGHT_EMO' },
  );
  assert.equal(trash.length, 1);
  assert.equal(trash[0].songId, 702);
  assert.equal(radioBodies()[1].mode, 'SCENE_RCMD');
  assert.equal(radioBodies()[1].subMode, 'NIGHT_EMO');
  assert.equal(garbage.length, 1);

  await h.recs.reportFmFeedback({ id: '703' }, { action: 'garbage', playtime: 30 });
  assert.equal(trash.length, 2);
  assert.equal(radioBodies()[2].mode, undefined, '没带选项时仍按原来的默认漫游续批');

  const before = h.calls.length;
  await assert.rejects(
    () => h.recs.reportFmFeedback({ id: '704' }, { action: 'garbage', playtime: 30, optionId: 'scene:UNKNOWN' }),
    /不支持的听歌模式或场景/,
  );
  assert.equal(h.calls.length, before, '非法选项在垃圾桶接口之前就被拦下');
});

test('每日推荐「不感兴趣」：新版登记并回填新歌；新版不带新歌时用旧接口补一首；旧接口失败不影响登记', async () => {
  // 新版接口直接返回替换新歌：不再调用旧接口。
  const h = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': {
        code: 200,
        data: { song: songFixture(9001, { name: '替换新歌' }) },
      },
    },
  });
  await loginAs(h);
  const items = await h.recs.reportDailyFeedback({ id: '11' });
  assert.equal(h.calls.at(-1).apiPath, '/api/v2/discovery/recommend/dislike');
  assert.deepEqual(h.calls.at(-1).body.resId, 11);
  assert.equal(h.calls.at(-1).body.resType, 4);
  assert.equal(h.calls.at(-1).body.sceneType, 1);
  assert.deepEqual(items.map((s) => s.id), ['9001']);
  assert.equal(items[0].title, '替换新歌');
  assert.ok(h.logs.some((l) => l.includes('新版接口') && l.includes('1 首')));

  // 真机实测：新版接口返回 200 但不带替换新歌 → 再用旧接口取一首补位歌。
  const h2 = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': { code: 200 },
      '/api/recommend/songs/dislike': (body) => ({
        code: 200,
        data: songFixture(Number(body.id) + 1000),
      }),
    },
  });
  await loginAs(h2);
  const items2 = await h2.recs.reportDailyFeedback({ id: '11' });
  assert.deepEqual(
    h2.calls.filter((c) => c.apiPath.includes('dislike')).map((c) => c.apiPath),
    ['/api/v2/discovery/recommend/dislike', '/api/recommend/songs/dislike'],
  );
  assert.equal(h2.calls.at(-1).body.id, 11);
  assert.deepEqual(items2.map((s) => s.id), ['1011']);
  assert.ok(h2.logs.some((l) => l.includes('旧接口') && l.includes('1 首')));

  // 新版登记成功、旧接口失败（或没给歌）：不抛错，返回空数组并记录告警。
  const h3 = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': { code: 200 },
      '/api/recommend/songs/dislike': { code: 404, message: 'not found' },
    },
  });
  await loginAs(h3);
  assert.deepEqual(await h3.recs.reportDailyFeedback({ id: '11' }), []);
  assert.ok(h3.logs.some((l) => l.includes('旧接口取补位歌失败')));

  const h3b = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': { code: 200 },
      '/api/recommend/songs/dislike': { code: 200 },
    },
  });
  await loginAs(h3b);
  assert.deepEqual(await h3b.recs.reportDailyFeedback({ id: '11' }), []);
  assert.ok(h3b.logs.some((l) => l.includes('旧接口没有返回替换新歌')));

  // 新版接口不认（非 200）时退回旧接口，以旧接口结果为准；旧接口也失败才报错。
  const h4 = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': { code: 404, message: 'not found' },
      '/api/recommend/songs/dislike': (body) => ({
        code: 200,
        data: songFixture(Number(body.id) + 1000),
      }),
    },
  });
  await loginAs(h4);
  const items4 = await h4.recs.reportDailyFeedback({ id: '11' });
  assert.deepEqual(items4.map((s) => s.id), ['1011']);

  const h4b = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': { code: 404, message: 'not found' },
      '/api/recommend/songs/dislike': { code: 400, message: 'bad' },
    },
  });
  await loginAs(h4b);
  await assert.rejects(() => h4b.recs.reportDailyFeedback({ id: '11' }), /每日推荐不感兴趣失败/);

  // 返回重复时去重。
  const h5 = makeHarness({
    routes: {
      '/api/v2/discovery/recommend/dislike': {
        code: 200,
        data: { songs: [songFixture(9002), songFixture(9002)] },
      },
    },
  });
  await loginAs(h5);
  assert.deepEqual((await h5.recs.reportDailyFeedback({ id: '11' })).map((s) => s.id), ['9002']);

  // 风控与登录失效
  const h6 = makeHarness({
    routes: { '/api/v2/discovery/recommend/dislike': { code: -462 } },
  });
  await loginAs(h6);
  await assert.rejects(() => h6.recs.reportDailyFeedback({ id: '11' }), authError('rate-limited'));
  const h7 = makeHarness({
    routes: { '/api/v2/discovery/recommend/dislike': { code: 301 } },
  });
  await loginAs(h7);
  await assert.rejects(() => h7.recs.reportDailyFeedback({ id: '11' }), authError('auth-required'));
  await assert.rejects(() => h7.recs.reportDailyFeedback({}), /缺少歌曲 id/);
});

// ---------- 云端写入 ----------

function mutationHarness() {
  const state = {
    playlists: [
      {
        id: 1,
        name: '我喜欢的音乐',
        userId: 123456,
        specialType: 5,
        trackCount: 0,
      },
      { id: 2, name: '我的歌单', userId: 123456, specialType: 0, trackCount: 2 },
      { id: 3, name: '收藏的别人的', userId: 999, specialType: 0, trackCount: 0, subscribed: true },
    ],
    tracks: { 1: [1001], 2: [201, 202] },
    manipulateCalls: [],
    likeCalls: [],
    createCalls: [],
    removeCalls: [],
    skipLikeEffect: false,
  };
  const routes = {
    '/api/user/playlist': () => ({ code: 200, more: false, playlist: state.playlists }),
    '/api/v6/playlist/detail': (body) => {
      const entry = state.tracks[String(body.id)];
      return { code: 200, playlist: { id: body.id, trackIds: (entry || []).map((id) => ({ id })) } };
    },
    '/api/v3/song/detail': (body) => {
      const ids = JSON.parse(body.c).map((x) => Number(x.id));
      const songs = ids.map((id) => songFixture(id));
      return { code: 200, songs, privileges: [] };
    },
    '/api/radio/like': (body) => {
      state.likeCalls.push(body);
      if (!state.skipLikeEffect) {
        const set = new Set(state.tracks['1']);
        if (body.like === true || body.like === 'true') set.add(Number(body.trackId));
        else set.delete(Number(body.trackId));
        state.tracks['1'] = [...set];
      }
      return { code: 200 };
    },
    '/api/playlist/manipulate/tracks': (body) => {
      state.manipulateCalls.push(body);
      const pid = String(body.pid);
      const ids = JSON.parse(body.trackIds).map(Number);
      const set = new Set(state.tracks[pid] || []);
      ids.forEach((id) => (body.op === 'add' ? set.add(id) : set.delete(id)));
      state.tracks[pid] = [...set];
      const pl = state.playlists.find((p) => String(p.id) === pid);
      if (pl) pl.trackCount = state.tracks[pid].length;
      return { code: 200, count: ids.length };
    },
    '/api/playlist/create': (body) => {
      state.createCalls.push(body);
      state.playlists.push({
        id: 888,
        name: body.name,
        userId: 123456,
        specialType: 0,
        trackCount: 0,
      });
      state.tracks['888'] = [];
      return { code: 200, id: 888 };
    },
    '/api/playlist/remove': (body) => {
      state.removeCalls.push(body);
      const ids = JSON.parse(body.ids);
      state.playlists = state.playlists.filter((p) => !ids.includes(Number(p.id)));
      return { code: 200 };
    },
  };
  const h = makeHarness({ routes });
  return { h, state };
}

test('喜欢/取消喜欢：写入后回查「我喜欢的音乐」确认，返回 changed；写入未生效时报错', async () => {
  const { h, state } = mutationHarness();
  await loginAs(h);
  const res = await h.mutations.likeSong({ id: '300', title: 'x' }, true);
  assert.equal(res.changed, true);
  assert.equal(res.song.id, '300');
  const call = state.likeCalls[0];
  assert.equal(call.trackId, 300);
  assert.equal(call.like, true);
  assert.equal(call.alg, 'itembased');
  assert.equal(call.time, '3');
  assert.ok(state.tracks['1'].includes(300));

  await h.mutations.likeSong({ id: '300' }, false);
  assert.equal(state.likeCalls[1].like, false);
  assert.ok(!state.tracks['1'].includes(300));

  // 接口 200 但列表里没变化 → 不谎报成功
  state.skipLikeEffect = true;
  await assert.rejects(() => h.mutations.likeSong({ id: '301' }, true), /没有确认写入成功/);
  state.skipLikeEffect = false;
  await assert.rejects(() => h.mutations.likeSong({}, true), /缺少歌曲 id/);
});

test('添加歌曲到歌单：已在歌单返回 changed=false 不请求；成功后更新缓存曲目数；非法目标拒绝', async () => {
  const { h, state } = mutationHarness();
  await loginAs(h);

  const added = await h.mutations.addSongToPlaylist('2', { id: '999', title: '新歌' });
  assert.equal(added.changed, true);
  assert.equal(state.manipulateCalls.length, 1);
  assert.equal(state.manipulateCalls[0].op, 'add');
  assert.equal(String(state.manipulateCalls[0].pid), '2');
  assert.equal(state.manipulateCalls[0].trackIds, '[999]');
  assert.equal(state.manipulateCalls[0].imme, 'true');
  assert.ok(state.tracks['2'].includes(999));
  const cached = h.storage.get('playlists.v1');
  assert.equal(cached.items.find((p) => p.id === '2').trackCount, 3);

  const again = await h.mutations.addSongToPlaylist('2', { id: '999' });
  assert.equal(again.changed, false);
  assert.equal(state.manipulateCalls.length, 1, '已在歌单内不重复请求');

  await assert.rejects(
    () => h.mutations.addSongToPlaylist('1', { id: '999' }),
    /我喜欢的音乐/,
  );
  await assert.rejects(
    () => h.mutations.addSongToPlaylist('3', { id: '999' }),
    /只能编辑自己创建的歌单/,
  );
  await assert.rejects(
    () => h.mutations.addSongToPlaylist('404', { id: '999' }),
    /找不到这个歌单/,
  );
  await assert.rejects(() => h.mutations.addSongToPlaylist('', { id: '999' }), /缺少歌单 id/);
  await assert.rejects(() => h.mutations.addSongToPlaylist('2', {}), /缺少歌曲 id/);
});

test('从歌单移除歌曲：成功后回查确认并减少缓存曲目数；未生效时报错', async () => {
  const { h, state } = mutationHarness();
  await loginAs(h);
  const out = await h.mutations.removeSongFromPlaylist('2', { id: '201' });
  assert.equal(out, null);
  assert.equal(state.manipulateCalls[0].op, 'del');
  assert.ok(!state.tracks['2'].includes(201));
  assert.equal(h.storage.get('playlists.v1').items.find((p) => p.id === '2').trackCount, 1);

  await assert.rejects(
    () => h.mutations.removeSongFromPlaylist('2', {}),
    /缺少歌曲 id/,
  );
});

test('创建歌单：校验名称、返回 CloudPlaylist DTO 并刷新缓存；空名/超长被拒', async () => {
  const { h, state } = mutationHarness();
  await loginAs(h);
  const created = await h.mutations.createPlaylist('  夜晚兜风  ');
  assert.equal(state.createCalls[0].name, '夜晚兜风');
  assert.equal(state.createCalls[0].privacy, '0');
  assert.equal(state.createCalls[0].type, 'NORMAL');
  assert.equal(created.id, '888');
  assert.equal(created.name, '夜晚兜风');
  assert.equal(created.isOwn, true);
  assert.equal(created.isLiked, false);
  assert.equal(created.trackCount, 0);
  assert.ok(h.storage.get('playlists.v1').items.some((p) => p.id === '888'));

  await assert.rejects(() => h.mutations.createPlaylist('   '), /歌单名不能为空/);
  await assert.rejects(() => h.mutations.createPlaylist('长'.repeat(41)), /最多 40 个字/);
  assert.equal(state.createCalls.length, 1);
});

test('删除歌单：只允许自己的普通歌单；删除后回查确认', async () => {
  const { h, state } = mutationHarness();
  await loginAs(h);
  assert.equal(await h.mutations.deletePlaylist('2'), null);
  assert.equal(state.removeCalls[0].ids, '[2]');
  assert.equal(state.playlists.some((p) => String(p.id) === '2'), false);

  await assert.rejects(() => h.mutations.deletePlaylist('1'), /我喜欢的音乐/);
  await assert.rejects(() => h.mutations.deletePlaylist('3'), /只能编辑自己创建/);
  await assert.rejects(() => h.mutations.deletePlaylist(''), /缺少歌单 id/);
});

test('换号登录清空旧账号歌单缓存；同一账号重登保留', async () => {
  const state = baseLibraryState();
  const h = makeHarness({ routes: libraryRoutes(state) });
  await loginAs(h);
  await h.library.getUserPlaylists();
  assert.ok(h.storage.has('playlists.v1'));

  // 同账号重登：缓存保留
  await loginAs(h, { MUSIC_U: 'mu-again' });
  assert.ok(h.storage.has('playlists.v1'));

  // 换号：缓存清空
  h.replies.account = {
    code: 200,
    profile: { userId: 987654, nickname: '另一个账号', avatarUrl: '', vipType: 0 },
  };
  const other = await loginAs(h, { MUSIC_U: 'mu-other' });
  assert.equal(other.userId, '987654');
  assert.equal(h.storage.has('playlists.v1'), false);
});

// ---------- 搜索歌单 / 公开歌单取曲（M113） ----------

test('歌单搜索 searchPlaylists：type=1000、分页 offset、字段映射、空词不请求、限流语义错误与末页', async () => {
  const h = makeHarness({
    routes: {
      '/api/cloudsearch/pc': (body) => {
        if (body.s === '末页') {
          return {
            code: 200,
            result: {
              playlistCount: 1,
              playlists: [
                { id: 7, name: '末页歌单', coverImgUrl: '', creator: {}, trackCount: 3, playCount: 0 },
                { id: null, name: '缺 id 应跳过' },
              ],
            },
          };
        }
        return {
          code: 200,
          result: {
            playlistCount: 35,
            playlists: [
              {
                id: 8200996862,
                name: '世界之旅',
                coverImgUrl: 'http://p1.music.126.net/cover.jpg',
                creator: { nickname: '云村编辑部', userId: 1 },
                trackCount: 36,
                playCount: 1284000,
                description: '长'.repeat(350),
                specialType: 5,
                subscribed: true,
              },
              {
                id: 99,
                name: '缺字段歌单',
                coverImgUrl: '',
                creator: null,
                trackCount: '12',
                playCount: null,
                description: null,
              },
            ],
          },
        };
      },
    },
  });
  const res = await h.search.searchPlaylists('世界之旅', 2, 10);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].body.s, '世界之旅');
  assert.equal(h.calls[0].body.type, 1000);
  assert.equal(h.calls[0].body.limit, 10);
  assert.equal(h.calls[0].body.offset, 10);
  assert.equal(h.calls[0].body.total, true);
  assert.equal(res.total, 35);
  assert.equal(res.hasMore, true);
  assert.equal(res.items.length, 2);
  const first = res.items[0];
  assert.equal(first.id, '8200996862');
  assert.equal(first.name, '世界之旅');
  assert.equal(first.coverUrl, 'https://p1.music.126.net/cover.jpg?param=400y400');
  assert.equal(first.creator, '云村编辑部');
  assert.equal(first.trackCount, 36);
  assert.equal(first.playCount, 1284000);
  assert.equal(first.description.length, 300);
  assert.equal(first.data.specialType, 5);
  assert.equal(first.data.subscribed, true);
  const second = res.items[1];
  assert.equal(second.id, '99');
  assert.equal(second.coverUrl, '');
  assert.equal(second.creator, '');
  assert.equal(second.trackCount, 12);
  assert.equal(second.playCount, 0);
  assert.equal(second.description, '');
  assert.equal(second.data.subscribed, false);

  const last = await h.search.searchPlaylists('末页', 1, 20);
  assert.equal(last.items.length, 1, '缺 id 的歌单应被过滤');
  assert.equal(last.hasMore, false);

  const before = h.calls.length;
  const empty = await h.search.searchPlaylists('   ', 1, 20);
  assert.deepEqual(empty, { items: [], total: 0, hasMore: false });
  assert.equal(h.calls.length, before, '空关键词不发请求');

  const limited = makeHarness({ routes: { '/api/cloudsearch/pc': { code: -460 } } });
  await assert.rejects(() => limited.search.searchPlaylists('x', 1, 20), authError('rate-limited'));
  // 单页无 playlistCount 时退化为当前条数，不会谎报还有更多。
  const noCount = makeHarness({
    routes: {
      '/api/cloudsearch/pc': {
        code: 200,
        result: { playlists: [{ id: 1, name: '无总数' }] },
      },
    },
  });
  const fallback = await noCount.search.searchPlaylists('x', 1, 20);
  assert.equal(fallback.total, 1);
  assert.equal(fallback.hasMore, false);
});

test('公开歌单取曲：未登录也能按 id 取并分页，library@1 仍需登录', async () => {
  const h = makeHarness({
    routes: {
      '/api/v6/playlist/detail': (body) => ({
        code: 200,
        playlist: {
          id: Number(body.id),
          trackIds: [{ id: 3003 }, { id: 3001 }, { id: 3002 }],
        },
      }),
      '/api/v3/song/detail': (body) => {
        const ids = JSON.parse(body.c).map((x) => Number(x.id));
        return { code: 200, songs: ids.map((id) => songFixture(id)), privileges: [] };
      },
    },
  });
  const playlist = { id: '8200996862', name: '世界之旅' };
  const page1 = await h.search.getPlaylistTracks(playlist, 1, 2);
  assert.ok(!h.jar.some((c) => c.name === 'MUSIC_U'), '公开取曲不应要求登录 cookie');
  assert.equal(page1.total, 3);
  assert.equal(page1.items.length, 2);
  assert.equal(page1.items[0].id, '3003');
  assert.equal(page1.items[1].id, '3001');
  assert.equal(page1.hasMore, true);

  const page2 = await h.search.getPlaylistTracks(playlist, 2, 2);
  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, '3002');
  assert.equal(page2.hasMore, false);

  // 同一来源的 library@1 仍走账号能力，未登录报 auth-required
  await assert.rejects(
    () => h.library.getPlaylistTracks('8200996862', 1, 20),
    authError('auth-required'),
  );

  await assert.rejects(() => h.search.getPlaylistTracks({}, 1, 20), /缺少歌单 id/);
  await assert.rejects(() => h.search.getPlaylistTracks('', 1, 20), /缺少歌单 id/);

  const missing = makeHarness({
    routes: { '/api/v6/playlist/detail': { code: 200, playlist: null } },
  });
  await assert.rejects(
    () => missing.search.getPlaylistTracks({ id: '404' }, 1, 20),
    /没有返回这个歌单/,
  );
});

// ---------- 歌曲评论写入（xeapi + checkToken，0.7.0；点赞 weapi，0.8.0） ----------

function commentWriteHarness(extraRoutes = {}, extraOptions = {}) {
  const created = {
    commentId: 9001,
    content: '这条评论好听',
    time: 1798524000,
    user: {
      userId: 123456,
      nickname: '云村测试',
      avatarUrl: 'http://p1.music.126.net/avatar.jpg',
    },
    likedCount: 0,
  };
  const h = makeHarness({
    ...extraOptions,
    routes: {
      '/api/resource/comments/add': () => ({ code: 200, comment: created }),
      '/api/v1/resource/comments/reply': () => ({ code: 200, comment: created }),
      '/api/resource/comments/delete': () => ({ code: 200 }),
      ...extraRoutes,
    },
  });
  return { h, created };
}

test('发评论：checkToken 实时获取、xeapi 解密字段正确、返回评论 DTO 且复用公钥', async () => {
  const { h, created } = commentWriteHarness();
  await loginAs(h);
  const song = { id: '347230', name: '测试歌曲' };
  const out = await h.comments.postComment(song, '  这条评论好听  ');
  assert.equal(h.xeapiCalls.length, 1);
  const call = h.xeapiCalls[0];
  assert.equal(call.apiPath, '/api/resource/comments/add');
  assert.equal(call.crypto, 'xeapi');
  assert.equal(call.body.threadId, 'R_SO_4_347230');
  assert.equal(call.body.content, '这条评论好听');
  assert.equal(call.body.resourceType, '0');
  assert.equal(call.body.expressionPicId, '-1');
  assert.equal(call.body.bubbleId, '-1');
  assert.equal(call.headers['X-Client-Enc-State'], 'ENCRYPTED');
  assert.equal(call.headers['x-aeapi'], 'true');
  assert.equal(call.headers['x-os'], 'android');
  assert.equal(call.headers['x-deviceid'], call.headers['x-sdeviceid']);
  assert.ok(call.headers.Cookie.includes('MUSIC_U=mu-login'));
  assert.equal(call.headers['x-music-u'], 'mu-login');
  assert.equal(call.headers['X-antiCheatToken'], h.getLastCheckToken());
  assert.match(call.headers['X-antiCheatToken'], /^check-token-\d+$/);
  assert.equal(out.comment.id, '9001');
  assert.equal(out.comment.content, '这条评论好听');
  assert.equal(out.comment.createdAtMs, 1798524000000);
  assert.equal(out.comment.user.nickname, '云村测试');
  assert.equal(out.comment.user.avatarUrl, 'https://p1.music.126.net/avatar.jpg');
  assert.equal(out.comment.canDelete, true);
  assert.equal(out.comment.id, String(created.commentId));

  const tokenCallsBefore = h.requests.filter((r) => r.opts.method === 'GET').length;
  const skCallsBefore = h.requests.filter((r) => r.url.includes('/api/bsr/sk/get')).length;
  assert.equal(tokenCallsBefore, 1);
  assert.equal(skCallsBefore, 1);

  const second = await h.comments.postComment(song, '第二条评论');
  assert.equal(second.comment.id, '9001');
  assert.equal(h.xeapiCalls.length, 2);
  assert.equal(
    h.requests.filter((r) => r.opts.method === 'GET').length,
    tokenCallsBefore + 1,
    '每次发评论都要拿新 token',
  );
  assert.notEqual(
    h.xeapiCalls[1].headers['X-antiCheatToken'],
    h.xeapiCalls[0].headers['X-antiCheatToken'],
  );
  assert.equal(
    h.requests.filter((r) => r.url.includes('/api/bsr/sk/get')).length,
    skCallsBefore,
    '公钥未过期时复用，不重复注册',
  );
});

test('发评论：xeapi 250 时校验会话并回退 weapi；xeapi Cookie 带齐防关联字段', async () => {
  const { h, created } = commentWriteHarness({
    '/api/resource/comments/add': (body, parsed) =>
      parsed.crypto === 'xeapi'
        ? { code: 250, message: '抱歉，评论发布失败，请稍后重试' }
        : { code: 200, comment: created },
  });
  await loginAs(h);
  const out = await h.comments.postComment({ id: '347230' }, '好听');
  assert.equal(out.comment.id, '9001');
  assert.equal(h.xeapiCalls.length, 1);
  const xeapi = h.xeapiCalls[0];
  assert.ok(xeapi.headers.Cookie.includes('__remember_me=true'));
  assert.ok(xeapi.headers.Cookie.includes('_ntes_nuid='));
  assert.ok(xeapi.headers.Cookie.includes('WNMCID='));
  assert.ok(xeapi.headers.Cookie.includes('channel=netease'));
  assert.ok(xeapi.headers.Cookie.includes('uid=123456'));
  const weapi = h.calls.find((c) => c.crypto === 'weapi' && c.apiPath === '/api/resource/comments/add');
  assert.ok(weapi, 'xeapi 250 后应回退 weapi 发评');
  assert.equal(weapi.body.threadId, 'R_SO_4_347230');
  assert.equal(weapi.body.content, '好听');
});

test('发评论：空内容、纯空格、超过 140 字在本地拒绝且不发请求', async () => {
  const { h } = commentWriteHarness();
  await loginAs(h);
  const before = h.requests.length;
  await assert.rejects(() => h.comments.postComment({ id: '1' }, '   '), authError('invalid-argument'));
  await assert.rejects(() => h.comments.postComment({ id: '1' }, ''), authError('invalid-argument'));
  await assert.rejects(
    () => h.comments.postComment({ id: '1' }, '字'.repeat(141)),
    authError('invalid-argument'),
  );
  await assert.rejects(() => h.comments.postComment({}, '内容'), /缺少歌曲 id/);
  assert.equal(h.requests.length, before, '本地校验失败不应触发网络');
  const ok = await h.comments.postComment({ id: '1' }, '字'.repeat(140));
  assert.equal(ok.comment.id, '9001');
});

test('发评论：未登录本地拒绝；服务端 301 auth-required / -460 rate-limited / 业务错误透传', async () => {
  const notLogged = commentWriteHarness();
  await assert.rejects(
    () => notLogged.h.comments.postComment({ id: '1' }, '未登录'),
    authError('auth-required'),
  );
  assert.equal(notLogged.h.requests.length, 0);

  const authExpired = commentWriteHarness({
    '/api/resource/comments/add': () => ({ code: 301, message: '需要登录' }),
  });
  await loginAs(authExpired.h);
  await assert.rejects(
    () => authExpired.h.comments.postComment({ id: '1' }, '登录过期'),
    authError('auth-required'),
  );

  const limited = commentWriteHarness({
    '/api/resource/comments/add': () => ({ code: -460, message: '安全验证' }),
  });
  await loginAs(limited.h);
  await assert.rejects(
    () => limited.h.comments.postComment({ id: '1' }, '太频繁'),
    authError('rate-limited'),
  );

  const rejected = commentWriteHarness({
    '/api/resource/comments/add': () => ({ code: 400, message: '评论内容包含敏感信息' }),
  });
  await loginAs(rejected.h);
  await assert.rejects(
    () => rejected.h.comments.postComment({ id: '1' }, '敏感内容'),
    /网易云评论发布失败（400）：评论内容包含敏感信息/,
  );
});

test('回复评论：xeapi 字段与 checkToken；响应缺 comment 时按已知字段回退 DTO', async () => {
  const { h } = commentWriteHarness({
    '/api/v1/resource/comments/reply': () => ({
      code: 200,
      data: { commentId: 9555, nickname: '被回复的人' },
    }),
  });
  await loginAs(h);
  const out = await h.comments.postReply({ id: '347230' }, '9001', '  回复内容  ');
  assert.equal(h.xeapiCalls.length, 1);
  const call = h.xeapiCalls[0];
  assert.equal(call.apiPath, '/api/v1/resource/comments/reply');
  assert.equal(call.body.threadId, 'R_SO_4_347230');
  assert.equal(call.body.commentId, '9001');
  assert.equal(call.body.content, '回复内容');
  assert.equal(call.body.resourceType, '0');
  assert.equal(call.headers['X-antiCheatToken'], h.getLastCheckToken());
  assert.equal(out.comment.id, '9555');
  assert.equal(out.comment.content, '回复内容');
  assert.equal(out.comment.user.nickname, '云村测试');
  assert.equal(out.comment.canDelete, true);
  assert.equal(out.comment.replyTo.commentId, '9001');
  assert.equal(out.comment.replyTo.nickname, '被回复的人');
  await assert.rejects(
    () => h.comments.postReply({ id: '347230' }, '', '回复'),
    /缺少评论 id/,
  );
  await assert.rejects(
    () => h.comments.postReply({ id: '347230' }, '9001', '  '),
    authError('invalid-argument'),
  );
});

test('删除评论：不取 checkToken，xeapi 字段正确，兼容 gzip 响应；未登录拒绝', async () => {
  const { h } = commentWriteHarness({}, { gzipXeapi: true });
  await loginAs(h);
  const out = await h.comments.deleteComment({ id: '347230' }, '9001');
  assert.deepEqual(out, { deleted: true });
  assert.equal(h.xeapiCalls.length, 1);
  const call = h.xeapiCalls[0];
  assert.equal(call.apiPath, '/api/resource/comments/delete');
  assert.equal(call.body.threadId, 'R_SO_4_347230');
  assert.equal(call.body.commentId, '9001');
  assert.equal(call.headers['X-antiCheatToken'], undefined);
  assert.equal(h.requests.filter((r) => r.opts.method === 'GET').length, 0);
  await assert.rejects(() => h.comments.deleteComment({ id: '347230' }, ''), /缺少评论 id/);
  await assert.rejects(() => h.comments.deleteComment({}, '9001'), /缺少歌曲 id/);

  const notLogged = commentWriteHarness();
  await assert.rejects(
    () => notLogged.h.comments.deleteComment({ id: '1' }, '2'),
    authError('auth-required'),
  );
  assert.equal(notLogged.h.xeapiCalls.length, 0);
});

test('评论列表 canDelete 按当前登录用户标记；checkToken 获取失败返回 network', async () => {
  const h = makeHarness({
    routes: {
      '/api/v1/resource/comments/R_SO_4_347230': () => ({
        code: 200,
        total: 2,
        more: false,
        comments: [
          { commentId: 1, content: '我的评论', time: 1798524000, user: { userId: 123456, nickname: '我' } },
          { commentId: 2, content: '别人的评论', time: 1798524000, user: { userId: 999, nickname: '别人' } },
        ],
      }),
      '/api/resource/comments/add': () => ({ code: 200, comment: { commentId: 3, content: 'x' } }),
    },
  });
  await loginAs(h);
  const page = await h.comments.getComments({ id: '347230' }, 'latest', '', 20);
  assert.equal(page.items[0].canDelete, true);
  assert.equal(page.items[1].canDelete, false);

  const tokenFail = commentWriteHarness({}, { checkTokenError: new Error('offline') });
  await loginAs(tokenFail.h);
  await assert.rejects(
    () => tokenFail.h.comments.postComment({ id: '1' }, '发不出去'),
    authError('network'),
  );
  assert.equal(tokenFail.h.xeapiCalls.length, 0);
});


test('评论点赞/取消点赞：weapi 路径与 threadId/commentId，显式登录 Cookie，响应字段解析', async () => {
  const { h } = commentWriteHarness({
    '/api/v1/comment/like': () => ({ code: 200, data: { liked: true, likedCount: 13 } }),
    '/api/v1/comment/unlike': () => ({ code: 200, data: { liked: false, likedCount: 12 } }),
  });
  await loginAs(h);

  const liked = await h.comments.likeComment({ id: '347230' }, '5001', true);
  assert.deepEqual(liked, { liked: true, likedCount: 13 });
  const likeCall = h.calls.at(-1);
  assert.equal(likeCall.apiPath, '/api/v1/comment/like');
  assert.equal(likeCall.crypto, 'weapi');
  assert.equal(likeCall.body.threadId, 'R_SO_4_347230');
  assert.equal(likeCall.body.commentId, '5001');
  assert.equal(typeof likeCall.body.csrf_token, 'string');
  const likeReq = h.requests.at(-1);
  assert.equal(likeReq.opts.cookies, false);
  assert.match(likeReq.opts.headers.Cookie, /(^|; )os=pc(;|$)/);
  assert.match(likeReq.opts.headers.Cookie, /MUSIC_U=mu-login/);

  const unliked = await h.comments.likeComment({ id: '347230' }, '5001', false);
  assert.deepEqual(unliked, { liked: false, likedCount: 12 });
  const unlikeCall = h.calls.at(-1);
  assert.equal(unlikeCall.apiPath, '/api/v1/comment/unlike');
  assert.equal(unlikeCall.body.threadId, 'R_SO_4_347230');
  assert.equal(unlikeCall.body.commentId, '5001');
});

test('评论点赞：缺参数/未登录本地拒绝，服务端 301/-460/业务错误映射', async () => {
  const { h } = commentWriteHarness();
  await loginAs(h);
  await assert.rejects(() => h.comments.likeComment({}, '5001', true), /缺少歌曲 id/);
  await assert.rejects(() => h.comments.likeComment({ id: '347230' }, '', true), /缺少评论 id/);

  const notLogged = commentWriteHarness();
  await assert.rejects(
    () => notLogged.h.comments.likeComment({ id: '347230' }, '5001', true),
    authError('auth-required'),
  );
  assert.equal(notLogged.h.requests.length, 0);

  const expired = commentWriteHarness({
    '/api/v1/comment/like': () => ({ code: 301, message: '需要登录' }),
  });
  await loginAs(expired.h);
  await assert.rejects(
    () => expired.h.comments.likeComment({ id: '347230' }, '5001', true),
    authError('auth-required'),
  );

  const limited = commentWriteHarness({
    '/api/v1/comment/like': () => ({ code: -460, message: '安全验证' }),
  });
  await loginAs(limited.h);
  await assert.rejects(
    () => limited.h.comments.likeComment({ id: '347230' }, '5001', true),
    authError('rate-limited'),
  );

  const failed = commentWriteHarness({
    '/api/v1/comment/like': () => ({ code: 400, message: '评论不存在' }),
  });
  await loginAs(failed.h);
  await assert.rejects(
    () => failed.h.comments.likeComment({ id: '347230' }, '5001', true),
    /网易云评论点赞失败（400）：评论不存在/,
  );
});
