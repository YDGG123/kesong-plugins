'use strict';

// 可颂官方插件：QQ 音乐（搜索 / 取流 / 歌词 / 账号资料库与云端写入）。
// 扫码登录与账号接口按 yakult-green-tea/qq-music-api（MIT，原作者 Rain120）的协议实现移植；
// 手机号验证码登录的接口流程与错误码参考 L-1124/QQMusicApi（GPL-3.0）与 SoundIsle（GPL-3.0），
// 由本插件独立实现，不依赖外部服务。来源与许可证说明见仓库 docs/QQ_LOGIN_SOURCES.md。
module.exports.activate = function (host) {
  var SOURCE_ID = 'qq';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1';
  var UA_BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  var UA_ANDROID = 'QQMusic 14090008(android 10)';
  var REFERER = 'https://y.qq.com/';
  var GUID = '10000';
  var SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/search_cp';
  var CDINFO = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg';
  var VKEY = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
  var MUSICU = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
  var MUSICS = 'https://u.y.qq.com/cgi-bin/musics.fcg';
  var LYRIC = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg';
  var QIMEI_URL = 'https://api.tencentmusic.com/tme/trpc/proxy';
  var QIMEI_SECRET = 'ZdJqM15EeO2zWc08';
  var QIMEI_APP_KEY = '0AND0HD6FE4HY80F';
  var QIMEI_RSA_MODULUS_HEX =
    'c4231830a2eb5fc2827170641e79d80fec51bda9a22e4b4ab37d1f205a4ae44d928cda25879f66a3429051663312a12' +
    '7faf8a246bdaaf63918417e90d7c95b5908aa6a2d0f852e4a6770294a548ac1c2fe8f1f252fb826f4ac86ab9a00e7ce4' +
    '7d002a56e7c4b51eb889acc60ca6adbc9f72e81f4d31b1dd7464805264530ab1d';
  var QIMEI_TTL_MS = 24 * 60 * 60 * 1000;
  var ANDROID_CT = 11;
  var ANDROID_VERSION = 14090008;
  var ANDROID_VERSION_NAME = '14.9.0.8';
  var CHANNEL_ID = '10003505';
  var PACKAGE_ID = 'com.tencent.qqmusic';
  var PTLOGIN_HOST = 'https://xui.ptlogin2.qq.com';
  var PTLOGIN_APP_ID = '716027609';
  var CONNECT_CLIENT_ID = '100497308';
  var QQ_LOGIN_JUMP = 'https://graph.qq.com/oauth2.0/login_jump';
  var QQ_AUTHORIZE = 'https://graph.qq.com/oauth2.0/authorize';
  var QQ_REDIRECT = 'https://y.qq.com/portal/wx_redirect.html';
  var WECHAT_APP_ID = 'wx48db31d50e334801';
  var WECHAT_CONNECT = 'https://open.weixin.qq.com/connect/qrconnect';
  var WECHAT_IMAGE = 'https://open.weixin.qq.com/connect/qrcode/';
  var WECHAT_POLL = 'https://lp.open.weixin.qq.com/connect/l/qrconnect';
  var WECHAT_REDIRECT_URI = 'https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/';
  var WECHAT_STYLE_HREF = 'https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css#wechat_redirect';
  var FAVORITE_JSON = {
    iVipFlag: true, iSuperVip: true, iNewSuperVip: true, iNewVip: true,
    HugeVip: true, AdVipFlag: true, AdActiveFlag: true, AdSigned: true,
    MainAdsFreeEndTs: true, OverseaFlag: true, iYellowVip: true,
    iMusicLevel: true, iCurLevel: true, UnionFreeEndTs: true, SongTiyanEndts: true
  };
  var CREDENTIAL_REJECT_CODES = [1000, 104400, 104401];

  var sessionCache = null;
  var deviceCache = null;
  var playlistMap = null;
  var qrMethodMap = {};
  var fmCursor = { uid: '', lastGuessAt: 0 };

  function resetFmCursor() {
    fmCursor = { uid: '', lastGuessAt: 0 };
  }

  function ensureFmCursor(session) {
    var uid = String(userIdOf(session && session.credential));
    if (fmCursor.uid !== uid) resetFmCursor();
    fmCursor.uid = uid;
    return fmCursor;
  }

  // ---------- 基础工具 ----------

  function extend(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined) target[k] = src[k];
      }
    }
    return target;
  }

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  function intOrNull(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    if (typeof v === 'string' && v.trim() !== '') {
      var n = parseInt(v, 10);
      return isNaN(n) ? null : n;
    }
    return null;
  }

  function asText(v) {
    if (v == null) return '';
    return String(v).trim();
  }

  function nonEmpty(v) {
    var text = asText(v);
    return text || null;
  }

  function firstText(list) {
    for (var i = 0; i < list.length; i++) {
      var text = asText(list[i]);
      if (text) return text;
    }
    return '';
  }

  function plainText(v) {
    var text = v == null ? '' : String(v);
    text = text.replace(/<[^>]*>/g, '');
    text = text
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'");
    return text.replace(/\s+/g, ' ').trim();
  }

  function httpsImage(url) {
    var text = asText(url);
    if (!text) return null;
    if (!/^https?:\/\//i.test(text)) return null;
    return text.replace(/^http:\/\//i, 'https://');
  }

  function clampInt(v, min, max, fallback) {
    var n = intOrNull(v);
    if (n == null) n = fallback;
    return Math.max(min, Math.min(max, n));
  }

  async function md5Hex(text) {
    return await host.crypto.md5(String(text), 'hex');
  }

  async function randomHex(length) {
    var bytes = await host.crypto.randomBytes(Math.ceil(length / 2));
    return (await host.codec.hex.encode(bytes)).slice(0, length);
  }

  async function randomDigits(length) {
    var bytes = await host.crypto.randomBytes(length);
    var out = '';
    for (var i = 0; i < length; i++) out += String(bytes[i] % 10);
    return out;
  }

  function pageOf(items, total, hasMore) {
    return { items: items, total: total == null ? items.length : total, hasMore: hasMore === true };
  }

  function buildQuery(params) {
    var parts = [];
    for (var k in params) {
      if (!Object.prototype.hasOwnProperty.call(params, k) || params[k] === undefined) continue;
      parts.push(encodeURIComponent(String(k)) + '=' + encodeURIComponent(String(params[k])));
    }
    return parts.join('&');
  }

  function buildUrl(base, params) {
    var q = buildQuery(params || {});
    return q ? base + '?' + q : base;
  }

  function parseUrl(url) {
    var text = asText(url);
    var m = /^(https?):\/\/([^\/?#]+)([^?#]*)(?:\?([^#]*))?/.exec(text);
    if (!m) return null;
    return { scheme: m[1].toLowerCase(), host: m[2].toLowerCase(), path: m[3] || '/', query: m[4] || '' };
  }

  function queryParam(query, name) {
    var parts = String(query || '').split('&');
    for (var i = 0; i < parts.length; i++) {
      var idx = parts[i].indexOf('=');
      var key = idx >= 0 ? parts[i].slice(0, idx) : parts[i];
      if (key !== name) continue;
      var raw = idx >= 0 ? parts[i].slice(idx + 1) : '';
      try { return decodeURIComponent(raw); } catch (e) { return raw; }
    }
    return null;
  }

  function hash33(value, initial) {
    var result = initial || 0;
    var text = String(value || '');
    for (var i = 0; i < text.length; i++) result += (result << 5) + text.charCodeAt(i);
    return result & 0x7fffffff;
  }

  function setCookieMap(res) {
    var raw = '';
    try {
      raw = res && res.headers && res.headers.get ? res.headers.get('set-cookie') : '';
    } catch (e) {}
    var map = {};
    if (!raw) return map;
    var parts = String(raw).split(/,\s*(?=[A-Za-z0-9_\-]+=)/);
    for (var i = 0; i < parts.length; i++) {
      var first = parts[i].split(';')[0];
      var idx = first.indexOf('=');
      if (idx <= 0) continue;
      var name = first.slice(0, idx).trim();
      var value = first.slice(idx + 1).trim();
      if (name && !map[name]) map[name] = value;
    }
    return map;
  }

  function responseCookie(res, name) {
    var map = setCookieMap(res);
    return map[name] || '';
  }

  function imageMagic(bytes) {
    if (!bytes || bytes.length < 8) return '';
    var head = '';
    for (var i = 0; i < Math.min(8, bytes.length); i++) head += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    if (head.indexOf('89504e470d0a1a0a') === 0) return 'image/png';
    if (head.indexOf('ffd8ff') === 0) return 'image/jpeg';
    return '';
  }

  function isCredentialRejected(err) {
    if (!err) return false;
    var code = intOrNull(err.qqCode);
    return code != null && CREDENTIAL_REJECT_CODES.indexOf(code) >= 0;
  }

  function qqError(message, code, global) {
    var err = new Error(message);
    err.qqCode = code;
    err.qqGlobal = global;
    return err;
  }

  function authRequired(code, global) {
    var err = host.sources.error('auth-required', 'QQ 音乐登录已失效，请重新登录');
    if (code != null) err.qqCode = code;
    if (global != null) err.qqGlobal = global;
    return err;
  }

  // ---------- 会话缓存 ----------

  async function readStoredSession() {
    try {
      var raw = await host.secrets.get('session');
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.credential && parsed.credential.musickey && parsed.userid) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  async function ensureSession() {
    if (sessionCache) return sessionCache;
    var s = await readStoredSession();
    if (s) {
      sessionCache = s;
      if (s.device && typeof s.device === 'object') deviceCache = s.device;
    }
    return sessionCache;
  }

  async function saveSessionState(session) {
    if (fmCursor.uid && String(userIdOf(session && session.credential)) !== fmCursor.uid) {
      resetFmCursor();
    }
    sessionCache = session;
    if (session && session.device) {
      deviceCache = session.device;
      try { host.storage.set('device.v1', session.device); } catch (e) {}
    }
    try {
      if (session) await host.secrets.set('session', JSON.stringify(session));
    } catch (e) {}
  }

  async function requireSession() {
    var s = await ensureSession();
    if (!s || !s.credential || !s.credential.musickey || !s.userid) throw authRequired();
    return s;
  }

  function currentSession() {
    return sessionCache;
  }

  // ---------- 设备与 QIMEI ----------

  function loadStoredDevice() {
    try {
      var d = host.storage.get('device.v1');
      if (d && typeof d === 'object' && d.androidId && d.openUdid && d.imei) return d;
    } catch (e) {}
    return null;
  }

  async function createDevice() {
    var imeiDigits = await randomDigits(14);
    var digits = [];
    var sum = 0;
    for (var i = 0; i < 14; i++) {
      var digit = parseInt(imeiDigits.charAt(i), 10);
      if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
      sum += digit;
      digits.push(digit);
    }
    digits.push((10 - (sum % 10)) % 10);
    var imei = '';
    for (var j = 0; j < digits.length; j++) imei += String(digits[j]);
    return {
      display: 'QMAPI.' + (await randomDigits(6)) + '.001',
      product: 'iarim',
      device: 'sagit',
      board: 'eomam',
      model: 'MI 6',
      fingerprint: 'xiaomi/iarim/sagit:10/eomam.200122.001/' + (await randomDigits(7)) + ':user/release-keys',
      procVersion: 'Linux 5.4.0-54-generic-' + (await randomHex(8)) + ' (android-build@google.com)',
      imei: imei,
      brand: 'Xiaomi',
      androidId: await randomHex(16),
      openUdid: await randomHex(32),
      osRelease: '10',
      sdk: 29,
      qimei: '',
      qimei36: '',
      qimeiSavedAt: 0,
      sessionUid: '',
      sessionSid: '',
      sessionVkey: 0
    };
  }

  async function ensureDevice() {
    if (deviceCache && deviceCache.androidId) return deviceCache;
    var stored = loadStoredDevice();
    deviceCache = stored || (await createDevice());
    try { host.storage.set('device.v1', deviceCache); } catch (e) {}
    return deviceCache;
  }

  function persistDevice(device) {
    deviceCache = device;
    try { host.storage.set('device.v1', device); } catch (e) {}
    if (sessionCache) {
      sessionCache.device = device;
      try { host.storage.set('device.v1', device); } catch (e) {}
    }
  }

  async function buildBeaconId(nowMs) {
    var iso = new Date(nowMs).toISOString();
    var month = iso.slice(0, 7) + '-01';
    var first = await randomDigits(6);
    var second = await randomDigits(9);
    var dated = { 1: 1, 2: 1, 13: 1, 14: 1, 17: 1, 18: 1, 21: 1, 22: 1, 25: 1, 26: 1, 29: 1, 30: 1, 33: 1, 34: 1, 37: 1, 38: 1 };
    var fields = [];
    for (var key = 1; key <= 40; key++) {
      if (dated[key]) fields.push('k' + key + ':' + month + first + '.' + second);
      else if (key === 3) fields.push('k3:0000000000000000');
      else if (key === 4) fields.push('k4:' + (await randomHex(16)).replace(/0/g, '1'));
      else {
        var b = await host.crypto.randomBytes(2);
        fields.push('k' + key + ':' + (((b[0] << 8) | b[1]) % 10000));
      }
    }
    return fields.join(';') + ';';
  }

  async function buildQimeiPayload(device, nowMs) {
    var b = await host.crypto.randomBytes(2);
    var offsetSec = ((b[0] << 8) | b[1]) % 14401;
    var uptime = new Date(nowMs - offsetSec * 1000).toISOString().replace('T', ' ').slice(0, 19);
    var reserved = {
      harmony: '0', clone: '0', containe: '',
      oz: 'UhYmelwouA+V2nPWbOvLTgN2/m8jwGB+yUB5v9tysQg=',
      oo: 'Xecjt+9S1+f8Pz2VLSxgpw==', kelong: '0', uptimes: uptime,
      multiUser: '0', bod: device.brand, dv: device.device, firstLevel: '',
      manufact: device.brand, name: device.model, host: 'se.infra', kernel: device.procVersion
    };
    return {
      androidId: device.androidId, platformId: 1, appKey: QIMEI_APP_KEY,
      appVersion: ANDROID_VERSION_NAME, beaconIdSrc: await buildBeaconId(nowMs),
      brand: device.brand, channelId: CHANNEL_ID, cid: '', imei: device.imei,
      imsi: '', mac: '', model: device.model, networkType: 'unknown', oaid: '',
      osVersion: 'Android ' + device.osRelease + ',level ' + device.sdk,
      qimei: '', qimei36: '', sdkVersion: '1.2.13.6', targetSdkVersion: '33',
      audit: '', userId: '{}', packageId: PACKAGE_ID, deviceType: 'Phone',
      sdkName: '', reserved: JSON.stringify(reserved)
    };
  }

  async function rsaEncryptQimei(bytes) {
    var k = QIMEI_RSA_MODULUS_HEX.length / 2;
    if (bytes.length > k - 11) throw new Error('QIMEI key 过长');
    var padLen = k - bytes.length - 3;
    var pad = [];
    while (pad.length < padLen) {
      var batch = await host.crypto.randomBytes(padLen - pad.length);
      for (var i = 0; i < batch.length && pad.length < padLen; i++) {
        if (batch[i] !== 0) pad.push(batch[i]);
      }
    }
    var headHex = '0002';
    for (var p = 0; p < pad.length; p++) headHex += (pad[p] < 16 ? '0' : '') + pad[p].toString(16);
    var msgHex = await host.codec.hex.encode(bytes);
    var blockHex = headHex + '00' + msgHex;
    var out = await host.crypto.rsa.encrypt({ hex: blockHex }, QIMEI_RSA_MODULUS_HEX, { padding: 'none', output: 'hex' });
    var hex = String(out || '').toLowerCase();
    while (hex.length < k * 2) hex = '0' + hex;
    return await host.codec.base64.encode({ hex: hex });
  }

  async function qimeiRequest(device, signedAtMs) {
    var cryptKey = await randomHex(16);
    var nonce = await randomHex(16);
    var timestamp = Math.floor(signedAtMs / 1000);
    var key = await rsaEncryptQimei(await host.codec.utf8.encode(cryptKey));
    var plain = JSON.stringify(await buildQimeiPayload(device, signedAtMs));
    var params = await host.crypto.aes.encrypt(await host.codec.utf8.encode(plain), cryptKey, {
      mode: 'cbc', iv: cryptKey, padding: true, output: 'base64'
    });
    var extra = '{"appKey":"' + QIMEI_APP_KEY + '"}';
    var sign = await md5Hex('qimei_qq_androidpzAuCmaFAaFaHrdakPjLIEqKrGnSOOvH' + String(timestamp));
    var body = {
      app: 0,
      os: 1,
      qimeiParams: {
        key: key, params: params, time: String(timestamp), nonce: nonce,
        sign: await md5Hex(key + params + String(timestamp * 1000) + nonce + QIMEI_SECRET + extra),
        extra: extra
      }
    };
    var res = await host.net.fetch(QIMEI_URL, {
      method: 'POST',
      headers: {
        method: 'GetQimei',
        service: 'trpc.tme_datasvr.qimeiproxy.QimeiProxy',
        appid: 'qimei_qq_android',
        sign: sign,
        timestamp: String(timestamp)
      },
      userAgent: 'QQMusic',
      json: body,
      timeout: 12000,
      cookies: false
    });
    var text = await res.text();
    var outer = null;
    try { outer = JSON.parse(text); } catch (e) { outer = null; }
    var inner = outer && outer.data;
    if (typeof inner === 'string') {
      try { inner = JSON.parse(inner); } catch (e) { inner = null; }
    }
    var data = inner && typeof inner === 'object' ? inner.data : null;
    var date = null;
    try { date = res.headers.get('date'); } catch (e) {}
    var serverAt = date ? Date.parse(date) : NaN;
    return {
      ok: res.ok,
      qimei: data && data.q16 ? String(data.q16) : '',
      qimei36: data && data.q36 ? String(data.q36) : '',
      outerCode: outer ? intOrNull(outer.code) : null,
      innerCode: inner ? intOrNull(inner.code) : null,
      skewMs: isFinite(serverAt) ? serverAt - signedAtMs : null
    };
  }

  async function ensureQimei(device, force) {
    if (!device) return false;
    var now = Date.now();
    if (!force && device.qimei && device.qimei36 && device.qimeiSavedAt && now - device.qimeiSavedAt < QIMEI_TTL_MS) return false;
    if (!force && device.qimeiFailAt && now - device.qimeiFailAt < 5 * 60 * 1000) return false;
    try {
      var r = await qimeiRequest(device, now);
      if ((!r.qimei || !r.qimei36) && r.skewMs != null && Math.abs(r.skewMs) > 60 * 1000) {
        r = await qimeiRequest(device, now + r.skewMs);
      }
      if (!r.qimei || !r.qimei36) {
        device.qimeiFailAt = now;
        persistDevice(device);
        return false;
      }
      device.qimei = r.qimei;
      device.qimei36 = r.qimei36;
      device.qimeiSavedAt = now;
      device.qimeiFailAt = 0;
      persistDevice(device);
      return true;
    } catch (e) {
      device.qimeiFailAt = now;
      persistDevice(device);
      return false;
    }
  }

  function userIdOf(credential) {
    if (!credential || typeof credential !== 'object') return '';
    var sid = asText(credential.str_musicid);
    var mid = asText(credential.musicid);
    if (sid && sid !== '0') return sid;
    if (mid && mid !== '0') return mid;
    return sid || mid;
  }

  function credentialCookieHeader(credential) {
    var uid = userIdOf(credential);
    var key = asText(credential && credential.musickey);
    return 'uin=' + uid + '; qqmusic_uin=' + uid + '; qm_keyst=' + key + '; qqmusic_key=' + key;
  }

  function buildAndroidComm(device, credential, overrides) {
    var comm = {
      ct: ANDROID_CT, cv: ANDROID_VERSION, v: ANDROID_VERSION, chid: CHANNEL_ID,
      tmeAppID: 'qqmusic', QIMEI: device.qimei || '', QIMEI36: device.qimei36 || '',
      OpenUDID: device.openUdid, udid: device.openUdid, OpenUDID2: device.openUdid,
      aid: device.androidId, os_ver: device.osRelease, phonetype: device.model,
      devicelevel: String(device.sdk), newdevicelevel: String(device.sdk), rom: device.fingerprint
    };
    if (device.sessionUid) comm.uid = device.sessionUid;
    if (device.sessionSid) comm.sid = device.sessionSid;
    if (credential) {
      comm.qq = userIdOf(credential);
      comm.authst = credential.musickey;
      comm.tmeLoginType = intOrNull(credential.loginType) || 1;
    }
    return extend(comm, overrides || {});
  }

  // ---------- 签名路（musics.fcg?sign=zzc） ----------
  // 账号偏好类接口（如 music.feedback.FeedbackBlack 不喜欢家族）走签名路：请求体与 musicu.fcg 相同，
  // 但必须用账号 app 档案（ct=20/cv=1770/uin/g_tk）并把 zzc 签名挂到 URL 上；
  // 服务端按收到的原始字节校验签名，所以请求体只序列化一次，签名与发送共用同一串文本。
  var ZZC_HEAD_INDEXES = [23, 14, 6, 36, 16, 7, 19];
  var ZZC_TAIL_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5];
  var ZZC_MASK = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];

  async function zzcSign(bodyText) {
    // 统一走 {hex} 传字节，避免 JS 数组跨宿主桥时的类型差异。
    var bodyHex = await host.codec.hex.encode(await host.codec.utf8.encode(bodyText));
    var hex = String(await host.crypto.sha1({ hex: bodyHex }, 'hex')).toUpperCase();
    var part1 = '';
    var part2 = '';
    for (var i = 0; i < ZZC_HEAD_INDEXES.length; i++) part1 += hex.charAt(ZZC_HEAD_INDEXES[i]);
    for (var j = 0; j < ZZC_TAIL_INDEXES.length; j++) part2 += hex.charAt(ZZC_TAIL_INDEXES[j]);
    var mixedHex = '';
    for (var k = 0; k < ZZC_MASK.length; k++) {
      var mixedByte = parseInt(hex.substr(k * 2, 2), 16) ^ ZZC_MASK[k];
      mixedHex += (mixedByte < 16 ? '0' : '') + mixedByte.toString(16);
    }
    var b64 = String(await host.codec.base64.encode({ hex: mixedHex }));
    var kept = '';
    for (var n = 0; n < b64.length; n++) {
      var ch = b64.charAt(n);
      if (ch !== '=' && ch !== '/' && ch !== '+') kept += ch;
    }
    return ('zzc' + part1 + kept + part2).toLowerCase();
  }

  // 签名路账号公参：与 HelperNext 真机验证过的 Web 档案一致（format/inCharset/outCharset/notice + uin 字符串 + g_tk + cv/ct/platform/needNewCode）。
  function buildSignedWebComm(credential) {
    var key = asText(credential && credential.musickey);
    return {
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: 0,
      uin: userIdOf(credential) || '0',
      g_tk: hash33(key, 5381),
      cv: 4747474,
      ct: 24,
      platform: 'yqq.json',
      needNewCode: 1
    };
  }

  async function callFeedbackSigned(method, param, credential, timeout) {
    var body = JSON.stringify({
      comm: buildSignedWebComm(credential),
      req_0: { module: DISLIKE_MODULE, method: method, param: param || {} }
    });
    var sign = await zzcSign(body);
    var headers = {
      'User-Agent': UA_BROWSER,
      'Content-Type': 'application/json',
      'Referer': 'https://y.qq.com/',
      'Origin': 'https://y.qq.com',
      'Cookie': credentialCookieHeader(credential)
    };
    var url = MUSICS + '?_=' + Date.now() + '&sign=' + encodeURIComponent(sign);
    var res;
    try {
      res = await host.net.fetch(url, {
        method: 'POST', headers: headers, body: body, timeout: timeout || 18000, cookies: false
      });
    } catch (e) {
      throw new Error('QQ 音乐接口请求失败：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw new Error('QQ 音乐接口失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!json || typeof json !== 'object') throw new Error('QQ 音乐接口返回格式异常');
    var globalCode = intOrNull(json.code);
    var item = json.req_0 && typeof json.req_0 === 'object' ? json.req_0 : null;
    var code = item ? intOrNull(item.code) : null;
    if (globalCode !== 0 || !item) {
      var topErr = qqError('QQ 音乐接口返回失败（' + (code != null ? code : (globalCode != null ? globalCode : '未知')) + '）',
        code != null ? code : globalCode, globalCode);
      if (isCredentialRejected(topErr)) throw authRequired(topErr.qqCode, topErr.qqGlobal);
      throw topErr;
    }
    var data = item.data;
    if (!data || typeof data !== 'object') {
      var emptyErr = qqError('QQ 音乐接口返回失败（' + (code != null ? code : '未知') + '）', code, globalCode);
      if (isCredentialRejected(emptyErr)) throw authRequired(emptyErr.qqCode, emptyErr.qqGlobal);
      throw emptyErr;
    }
    if (code != null && code !== 0 && intOrNull(data.Retcode) == null) {
      var innerErr = qqError('QQ 音乐接口返回失败（' + code + '）', code, globalCode);
      if (isCredentialRejected(innerErr)) throw authRequired(innerErr.qqCode, innerErr.qqGlobal);
      throw innerErr;
    }
    return data;
  }

  async function callMusicuEnvelope(moduleName, method, param, credential, overrides, timeout) {
    var device = await ensureDevice();
    if (!device.qimei || !device.qimei36) await ensureQimei(device, false);
    var headers = { 'User-Agent': 'QQMusic ' + ANDROID_VERSION + '(android ' + device.osRelease + ')' };
    if (credential) headers.Cookie = credentialCookieHeader(credential);
    var body = {
      comm: buildAndroidComm(device, credential, overrides || {}),
      req_0: { module: moduleName, method: method, param: param || {} }
    };
    var res;
    try {
      res = await host.net.fetch(MUSICU, {
        method: 'POST', headers: headers, json: body, timeout: timeout || 18000, cookies: false
      });
    } catch (e) {
      throw new Error('QQ 音乐接口请求失败：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw new Error('QQ 音乐接口失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!json || typeof json !== 'object') throw new Error('QQ 音乐接口返回格式异常');
    var globalCode = intOrNull(json.code);
    var item = json.req_0 && typeof json.req_0 === 'object' ? json.req_0 : null;
    var code = item ? intOrNull(item.code) : null;
    if (globalCode !== 0 || !item) {
      throw qqError('QQ 音乐接口返回失败（' + (code != null ? code : (globalCode != null ? globalCode : '未知')) + '）',
        code != null ? code : globalCode, globalCode);
    }
    return { code: code, globalCode: globalCode, data: item.data, item: item, text: text };
  }

  async function callMusicuRaw(moduleName, method, param, credential, overrides, timeout) {
    var env = await callMusicuEnvelope(moduleName, method, param, credential, overrides, timeout);
    if (env.code !== 0 || !env.data) {
      var err = qqError('QQ 音乐接口返回失败（' + (env.code != null ? env.code : (env.globalCode != null ? env.globalCode : '未知')) + '）',
        env.code != null ? env.code : env.globalCode, env.globalCode);
      if (isCredentialRejected(err)) throw authRequired(err.qqCode, err.qqGlobal);
      throw err;
    }
    return { data: env.data, text: env.text };
  }

  async function callMusicu(moduleName, method, param, credential, overrides, timeout) {
    var raw = await callMusicuRaw(moduleName, method, param, credential, overrides, timeout);
    return raw.data;
  }

  async function refreshAndroidSession(device) {
    try {
      var data = await callMusicu('music.getSession.session', 'GetSession', {
        uid: device.sessionUid || '', vkey: 0, caller: 0
      }, null, null, 12000);
      var sess = data && typeof data === 'object' ? data.session : null;
      if (sess && sess.uid && sess.sid) {
        device.sessionUid = asText(sess.uid);
        device.sessionSid = asText(sess.sid);
        device.sessionVkey = sess.vkey;
        persistDevice(device);
      }
    } catch (e) {}
  }

  async function prepareDeviceSoft() {
    var device = await ensureDevice();
    await ensureQimei(device, false);
    if (!device.sessionUid || !device.sessionSid) await refreshAndroidSession(device);
    return device;
  }

  // ---------- 凭证与个人资料 ----------

  function credentialExpiryMs(credential, nowMs) {
    if (!credential || typeof credential !== 'object') return nowMs + 24 * 3600 * 1000;
    var created = intOrNull(credential.musickeyCreateTime);
    var expiresIn = intOrNull(credential.keyExpiresIn);
    if (created != null && expiresIn != null && created > 0 && expiresIn > 0) {
      if (created > 100000000000) created = Math.floor(created / 1000);
      var at = (created + expiresIn) * 1000;
      if (at > 0) return at;
    }
    return nowMs + 24 * 3600 * 1000;
  }

  function extractExactMusicId(text) {
    if (!text) return '';
    var m = /"str_musicid"\s*:\s*"(\d{1,32})"/.exec(text);
    if (m) return m[1];
    m = /"musicid"\s*:\s*"?(\d{1,32})"?/.exec(text);
    return m ? m[1] : '';
  }

  function normalizeCredential(data, defaultLoginType, rawText) {
    if (!data || typeof data !== 'object') throw new Error('QQ 音乐登录凭证格式异常');
    var cred = extend({}, data);
    var exact = extractExactMusicId(rawText || '');
    if (exact) {
      if (!asText(cred.str_musicid) || asText(cred.str_musicid) === '0') cred.str_musicid = exact;
      // JSON 解析会丢 19 位 id 的精度，真实值在 str_musicid 里。
      if (asText(cred.musicid) !== exact && /^\d{17,}$/.test(exact)) cred.musicid = exact;
    }
    if (!asText(cred.musickey)) throw new Error('QQ 音乐登录凭证缺少 musickey');
    var uid = userIdOf(cred);
    if (!uid) throw new Error('QQ 音乐登录凭证缺少账号 id');
    var lt = intOrNull(cred.loginType);
    cred.loginType = lt && lt > 0 ? lt : defaultLoginType;
    return cred;
  }

  function buildSession(credential, device, profile, vip) {
    var session = {
      userid: userIdOf(credential),
      nickname: firstText([
        profile && profile.nickname, profile && profile.nick,
        credential.nickname, credential.nick
      ]) || 'QQ 音乐用户',
      avatar: firstText([
        profile && profile.avatarUrl, profile && profile.avatar, profile && profile.logo,
        credential.avatarUrl, credential.logo
      ]),
      vipType: '',
      membershipLabel: '',
      isMember: null,
      expireAtMs: credentialExpiryMs(credential, Date.now()),
      credential: credential,
      device: device,
      encryptUin: asText(credential.encryptUin),
      updatedAt: Date.now()
    };
    applyVipFlags(session, vip);
    return session;
  }

  function applyVipFlags(session, flags) {
    if (!flags || typeof flags !== 'object') return;
    var huge = intOrNull(flags.HugeVip);
    var vip = intOrNull(flags.iVipFlag);
    var level = 'unknown';
    if (huge === 1) level = 'super';
    else if (huge === 0) level = vip === 1 ? 'green' : (vip === 0 ? 'free' : 'unknown');
    session.vipType = level;
    if (level === 'super') {
      session.isMember = true;
      session.membershipLabel = '超级会员';
    } else if (level === 'green') {
      session.isMember = true;
      session.membershipLabel = '绿钻会员';
    } else if (level === 'free') {
      session.isMember = false;
      session.membershipLabel = '普通用户';
    } else {
      session.isMember = null;
      session.membershipLabel = '';
    }
  }

  async function fetchLoginProfile(credential) {
    var data = await callMusicu('music.UserInfo.userInfoServer', 'GetLoginUserInfo', {}, credential);
    var info = data && data.info && typeof data.info === 'object' ? data.info : {};
    return {
      nickname: firstText([info.nick, info.nickname, info.name, data && data.nickname, data && data.nick]),
      avatarUrl: firstText([info.logo, info.avatarUrl, info.avatar, info.headUrl, data && data.avatarUrl, data && data.avatar]),
      raw: data
    };
  }

  async function fetchVipFlags(credential) {
    var uid = userIdOf(credential);
    var data = await callMusicu('userInfo.VipQueryServer', 'SRFVipQuery_V2', { uin_list: [uid] }, credential);
    var infoMap = data && data.infoMap && typeof data.infoMap === 'object' ? data.infoMap : null;
    if (!infoMap) return null;
    var info = infoMap[uid];
    if (!info) {
      var keys = Object.keys(infoMap);
      for (var i = 0; i < keys.length; i++) {
        if (String(keys[i]) === String(uid)) { info = infoMap[keys[i]]; break; }
      }
    }
    if (!info && keys && keys.length) info = infoMap[keys[0]];
    if (!info || typeof info !== 'object') return null;
    var flags = {};
    for (var k in info) {
      if (Object.prototype.hasOwnProperty.call(info, k) && FAVORITE_JSON[k] && info[k] != null) flags[k] = info[k];
    }
    return flags;
  }

  async function hydrateSession(session) {
    var profile = await fetchLoginProfile(session.credential);
    session.nickname = firstText([profile.nickname, session.nickname]) || 'QQ 音乐用户';
    session.avatar = firstText([profile.avatarUrl, session.avatar]);
    try {
      var flags = await fetchVipFlags(session.credential);
      if (flags) applyVipFlags(session, flags);
    } catch (e) {
      // 会员状态拿不到不阻塞登录，保留未知状态而不是误报免费。
    }
    session.expireAtMs = credentialExpiryMs(session.credential, Date.now());
    session.updatedAt = Date.now();
  }

  async function finalizeLogin(credential) {
    var device = await prepareDeviceSoft();
    var session = buildSession(credential, device, null, null);
    try {
      await hydrateSession(session);
    } catch (e) {
      if (isCredentialRejected(e) && (asText(credential.refresh_key) || asText(credential.refresh_token))) {
        var refreshed = await refreshCredentialRaw(session);
        session.credential = refreshed;
        await hydrateSession(session);
      } else {
        throw e;
      }
    }
    await saveSessionState(session);
    return session;
  }

  async function refreshCredentialRaw(session) {
    var old = session.credential;
    var uid = userIdOf(old);
    var param = {
      openid: asText(old.openid),
      refresh_token: asText(old.refresh_token),
      str_musicid: asText(old.str_musicid) || uid,
      musickey: asText(old.musickey),
      unionid: asText(old.unionid),
      refresh_key: asText(old.refresh_key),
      loginMode: 2
    };
    var raw = await callMusicuRaw('music.login.LoginServer', 'Login', param, old, {
      tmeLoginType: intOrNull(old.loginType) || 1
    });
    var fresh = normalizeCredential(raw.data, intOrNull(old.loginType) || 1, raw.text);
    return extend({}, old, fresh);
  }

  function sessionOut(session) {
    var out = { userId: String(session.userid || '') };
    if (session.nickname) out.nickname = session.nickname;
    if (session.avatar) out.avatarUrl = httpsImage(session.avatar) || session.avatar;
    if (session.vipType) out.vipType = session.vipType;
    if (session.membershipLabel) out.membershipLabel = session.membershipLabel;
    if (typeof session.isMember === 'boolean') out.isMember = session.isMember;
    if (typeof session.expireAtMs === 'number' && session.expireAtMs > 0) out.expireAtMs = session.expireAtMs;
    out.credentials = {
      credential: session.credential,
      device: session.device,
      userid: String(session.userid || ''),
      nickname: session.nickname || '',
      avatar: session.avatar || '',
      vipType: session.vipType || '',
      membershipLabel: session.membershipLabel || '',
      isMember: typeof session.isMember === 'boolean' ? session.isMember : null,
      expireAtMs: session.expireAtMs || 0
    };
    return out;
  }

  function sessionFromCredentials(credentials) {
    var c = credentials && typeof credentials === 'object' ? credentials : {};
    if (!c.credential && c.session && typeof c.session === 'object') c = extend({}, c.session, c);
    var credential = c.credential && typeof c.credential === 'object' ? c.credential : (c.musickey ? c : null);
    if (!credential || !asText(credential.musickey)) return null;
    var uid = userIdOf(credential) || asText(c.userid || c.userId);
    if (!uid) return null;
    var device = c.device && typeof c.device === 'object' && c.device.androidId ? c.device : null;
    if (!device) {
      var stored = loadStoredDevice();
      device = stored || null;
    }
    return {
      userid: uid,
      nickname: asText(c.nickname),
      avatar: asText(c.avatar || c.avatarUrl),
      vipType: asText(c.vipType),
      membershipLabel: asText(c.membershipLabel),
      isMember: typeof c.isMember === 'boolean' ? c.isMember : null,
      expireAtMs: intOrNull(c.expireAtMs) || credentialExpiryMs(credential, Date.now()),
      credential: credential,
      device: device,
      encryptUin: asText(credential.encryptUin),
      updatedAt: Date.now()
    };
  }

  // ---------- 登录方式与扫码 ----------

  function getLoginMethods() {
    return [
      { id: 'wechat', label: '微信扫码', kind: 'qr' },
      { id: 'qq', label: '手机 QQ 扫码', kind: 'qr' },
      { id: 'qqmusic', label: 'QQ 音乐 App 扫码', kind: 'qr' },
      { id: 'sms', label: '手机号验证码', kind: 'sms' }
    ];
  }

  // ---------- 手机号验证码登录 ----------

  function normalizePhone(phone) {
    var digits = asText(phone).replace(/\s+/g, '');
    if (!/^1\d{10}$/.test(digits)) throw new Error('请输入正确的 11 位手机号');
    return digits;
  }

  function normalizeSmsCode(code) {
    var digits = asText(code).replace(/\s+/g, '');
    if (!/^\d{4,8}$/.test(digits)) throw new Error('请输入短信中的验证码');
    return digits;
  }

  /// 只接受腾讯官方 HTTPS 安全验证页，避免插件把宿主跳到任意地址。
  function trustedCaptchaUrl(raw) {
    var text = asText(raw).trim();
    if (!text || text.length > 2048) return null;
    if (text.indexOf('//') === 0) text = 'https:' + text;
    if (/^http:\/\//i.test(text)) text = 'https://' + text.slice(7);
    var m = /^https:\/\/([^\/?#]+)(?:[\/?#]|$)/i.exec(text);
    if (!m) return null;
    var authority = m[1].toLowerCase();
    if (authority.indexOf('@') >= 0) return null;
    var host = authority;
    var colon = authority.lastIndexOf(':');
    if (colon >= 0) {
      host = authority.slice(0, colon);
      var port = authority.slice(colon + 1);
      if (port !== '443') return null;
    }
    var trusted = host === 'qq.com' || host.slice(-7) === '.qq.com' ||
      host === 'tencent.com' || host.slice(-12) === '.tencent.com';
    return trusted ? text : null;
  }

  function smsErrorText(code) {
    switch (code) {
      case 1000:
      case 104400:
      case 104401:
        return '登录已失效，请重新获取验证码';
      case 20261:
        return '登录参数错误，请检查手机号后重试';
      case 20271:
        return '验证码错误或已过期，请检查后重试';
      case 20272:
      case 20274:
        return '这个手机号还没有正确绑定 QQ 音乐账号，请先在官方客户端完成绑定';
      case 20277:
      case 20278:
      case 20450:
        return 'QQ 音乐暂不允许该账号登录，请前往官方客户端检查账号状态';
      case 20279:
        return 'QQ 音乐登录设备已达上限，请在官方客户端管理设备';
      case 104604:
        return '操作过于频繁，请稍后重试';
      case 2001:
      case 20276:
        return 'QQ 音乐要求安全验证，请重新获取验证码并完成官方验证';
      default:
        return '登录失败（错误码 ' + (code == null ? '未知' : code) + '），请稍后重试';
    }
  }

  async function sendSmsCode(phone) {
    var normalized = normalizePhone(phone);
    var env = await callMusicuEnvelope(
      'music.login.LoginServer',
      'SendPhoneAuthCode',
      { tmeAppid: 'qqmusic', areaCode: '86', phoneNo: normalized },
      null,
      { tmeLoginMethod: 3 },
      15000
    );
    var code = intOrNull(env.code);
    if (code === 0) return { retryAfterMs: 60000 };
    if (code === 20276) {
      var data = env.data && typeof env.data === 'object' ? env.data : null;
      var captchaUrl = trustedCaptchaUrl(data && data.securityURL);
      if (!captchaUrl) {
        throw new Error('触发腾讯安全验证，但没拿到官方验证页面，请改用扫码登录');
      }
      return { captchaUrl: captchaUrl };
    }
    if (code === 100001 || code === 104604) {
      throw new Error('操作过于频繁，请稍后再试');
    }
    if (code === 20261) {
      throw new Error('手机号格式有误，请检查后重试');
    }
    throw new Error('获取验证码失败（错误码 ' + (code == null ? '未知' : code) + '），请稍后再试');
  }

  async function smsLogin(phone, code) {
    var normalized = normalizePhone(phone);
    var smsCode = normalizeSmsCode(code);
    var raw;
    try {
      raw = await callMusicuRaw(
        'music.login.LoginServer',
        'Login',
        { code: smsCode, loginMode: 1, phoneNo: normalized },
        null,
        { tmeLoginMethod: 3, tmeLoginType: 0 },
        18000
      );
    } catch (e) {
      var errCode = intOrNull(e && e.qqCode);
      if (errCode != null && errCode !== 0) throw new Error(smsErrorText(errCode));
      throw e;
    }
    var data = raw.data && typeof raw.data === 'object' ? raw.data : {};
    var bizCode = intOrNull(data.code);
    if (bizCode !== null && bizCode !== 0) throw new Error(smsErrorText(bizCode));
    var credential;
    try {
      var key = asText(data.musickey);
      var defaultType = key.indexOf('W_X') === 0 ? 1 : 2;
      credential = normalizeCredential(data, defaultType, raw.text);
    } catch (e) {
      throw new Error('QQ 音乐没有返回有效登录凭证，请确认手机号已绑定 QQ 音乐账号');
    }
    var session = await finalizeLogin(credential);
    return sessionOut(session);
  }

  async function createWechatQr() {
    var url = buildUrl(WECHAT_CONNECT, {
      appid: WECHAT_APP_ID, redirect_uri: WECHAT_REDIRECT_URI, response_type: 'code',
      scope: 'snsapi_login', state: 'STATE', href: WECHAT_STYLE_HREF
    });
    var res = await host.net.fetch(url, {
      headers: { 'User-Agent': UA_BROWSER, 'Referer': REFERER },
      timeout: 12000, cookies: false
    });
    if (!res.ok) throw new Error('微信扫码二维码获取失败（HTTP ' + res.status + '）');
    var html = await res.text();
    var m = /uuid=([^"'&<>\s]+)/.exec(html);
    if (!m || !m[1]) throw new Error('微信扫码二维码解析失败');
    var uuid = m[1];
    var imageRes = await host.net.fetch(WECHAT_IMAGE + encodeURIComponent(uuid), {
      headers: { 'User-Agent': UA_BROWSER, 'Referer': WECHAT_CONNECT },
      timeout: 12000, cookies: false
    });
    if (!imageRes.ok) throw new Error('微信二维码图片获取失败（HTTP ' + imageRes.status + '）');
    var bytes = await imageRes.bytes();
    var mime = imageMagic(bytes);
    if (!mime) throw new Error('微信二维码图片格式异常');
    var b64 = await host.codec.base64.encode(bytes);
    return {
      qrId: uuid,
      imageDataUrl: 'data:' + mime + ';base64,' + b64,
      message: '请用微信扫一扫登录',
      expiresInMs: 180000,
      pollIntervalMs: 800
    };
  }

  async function createQqQr() {
    var url = buildUrl(PTLOGIN_HOST + '/ssl/ptqrshow', {
      appid: PTLOGIN_APP_ID, e: '2', l: 'M', s: '3', d: '72', v: '4',
      t: String(Math.random()), daid: '383', pt_3rd_aid: CONNECT_CLIENT_ID, u1: QQ_LOGIN_JUMP
    });
    var res = await host.net.fetch(url, {
      headers: { 'User-Agent': UA_BROWSER }, timeout: 12000, cookies: false
    });
    if (!res.ok) throw new Error('手机 QQ 扫码二维码获取失败（HTTP ' + res.status + '）');
    var bytes = await res.bytes();
    if (imageMagic(bytes) !== 'image/png') throw new Error('手机 QQ 扫码二维码格式异常');
    var qrsig = responseCookie(res, 'qrsig');
    if (!qrsig) throw new Error('手机 QQ 扫码票据缺失');
    var b64 = await host.codec.base64.encode(bytes);
    return {
      qrId: qrsig,
      imageDataUrl: 'data:image/png;base64,' + b64,
      message: '请用手机 QQ 扫码登录',
      expiresInMs: 120000,
      pollIntervalMs: 1500
    };
  }

  // ---------- QQ 音乐 App 扫码登录（CreateQRCode + MQTT 5 over WSS） ----------

  // 协议参考 L-1124/QQMusicApi（GPL-3.0）的 login.py / mqtt.py：
  // 先用 music.login.LoginServer/CreateQRCode 取得二维码，再连接 mu.y.qq.com 的
  // MQTT 5 over WebSocket 长连接并订阅 management.qrcode_login/{qrcodeID}，
  // 收到 cookies 推送后调用 music.login.LoginServer/Login（tmeLoginType=6）换取凭证。
  var MQTT_WS_BASE = 'wss://mu.y.qq.com:443';
  var MQTT_WS_PATH = '/ws/handshake';
  var MQTT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';
  var MQTT_HEADERS = {
    'Origin': 'https://y.qq.com',
    'Referer': 'https://y.qq.com/',
    'User-Agent': MQTT_UA
  };
  var appQrMap = {};
  var mqttEncoder = new TextEncoder();
  var mqttDecoder = new TextDecoder('utf-8');

  function mqttVarInt(value) {
    var out = [];
    var n = value;
    do {
      var b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b = b | 0x80;
      out.push(b);
    } while (n > 0);
    return out;
  }

  function mqttU16(value) {
    return [(value >> 8) & 0xff, value & 0xff];
  }

  function mqttUtf8Bytes(text) {
    var bytes = mqttEncoder.encode(String(text));
    var out = mqttU16(bytes.length);
    for (var i = 0; i < bytes.length; i++) out.push(bytes[i]);
    return out;
  }

  function mqttUserProp(key, value) {
    return [0x26].concat(mqttUtf8Bytes(key), mqttUtf8Bytes(value));
  }

  function mqttPacket(first, body) {
    var bytes = new Uint8Array(1 + mqttVarInt(body.length).length + body.length);
    var pos = 0;
    bytes[pos++] = first;
    var lenBytes = mqttVarInt(body.length);
    for (var i = 0; i < lenBytes.length; i++) bytes[pos++] = lenBytes[i];
    for (var j = 0; j < body.length; j++) bytes[pos++] = body[j];
    return bytes;
  }

  function mqttConcat(a, b) {
    if (!a || a.length === 0) return b;
    if (!b || b.length === 0) return a;
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function mqttHeaderInfo(bytes) {
    if (!bytes || bytes.length < 2) return null;
    var first = bytes[0];
    var len = 0;
    var mult = 1;
    var i = 1;
    while (true) {
      if (i >= bytes.length) return { incomplete: true };
      var b = bytes[i++];
      len += (b & 0x7f) * mult;
      if ((b & 0x80) === 0) break;
      mult *= 128;
      if (i > 5) throw new Error('QQ 音乐登录消息格式异常');
    }
    if (len > 256 * 1024) throw new Error('QQ 音乐登录消息过大');
    return {
      first: first,
      type: first >> 4,
      flags: first & 0x0f,
      bodyStart: i,
      total: i + len
    };
  }

  function mqttDrain(state) {
    while (state.packets.length < 32) {
      var info = mqttHeaderInfo(state.buffer);
      if (!info || info.incomplete) break;
      if (state.buffer.length < info.total) break;
      var copy = new Uint8Array(info.total);
      copy.set(state.buffer.subarray(0, info.total), 0);
      state.packets.push(copy);
      state.buffer = state.buffer.subarray(info.total);
    }
  }

  function mqttReader(bytes, start, end) {
    return {
      bytes: bytes,
      pos: start,
      end: end,
      byte: function () {
        if (this.pos >= this.end) throw new Error('QQ 音乐登录消息格式异常');
        return this.bytes[this.pos++];
      },
      u16: function () {
        var hi = this.byte();
        var lo = this.byte();
        return (hi << 8) | lo;
      },
      u32: function () {
        var a = this.byte();
        var b = this.byte();
        var c = this.byte();
        var d = this.byte();
        return ((a * 16777216) + (b << 16) + (c << 8) + d);
      },
      varint: function () {
        var value = 0;
        var mult = 1;
        for (var i = 0; i < 4; i++) {
          var b = this.byte();
          value += (b & 0x7f) * mult;
          if ((b & 0x80) === 0) return value;
          mult *= 128;
        }
        throw new Error('QQ 音乐登录消息格式异常');
      },
      raw: function (len) {
        if (len < 0 || this.pos + len > this.end) throw new Error('QQ 音乐登录消息格式异常');
        var out = this.bytes.subarray(this.pos, this.pos + len);
        this.pos += len;
        return out;
      },
      utf8: function () {
        var len = this.u16();
        return mqttDecoder.decode(this.raw(len));
      },
      rest: function () {
        return this.raw(this.end - this.pos);
      }
    };
  }

  function mqttReadProperties(reader) {
    var result = {
      userProps: {},
      authMethod: '',
      serverReference: '',
      serverKeepAlive: 0,
      reasonString: ''
    };
    if (reader.pos >= reader.end) return result;
    var propsLen = reader.varint();
    var propsEnd = reader.pos + propsLen;
    if (propsEnd > reader.end) throw new Error('QQ 音乐登录消息格式异常');
    var limitReader = mqttReader(reader.bytes, reader.pos, propsEnd);
    while (limitReader.pos < limitReader.end) {
      var id = limitReader.byte();
      if (id === 0x26) {
        var key = limitReader.utf8();
        result.userProps[key] = limitReader.utf8();
      } else if (id === 0x15) {
        result.authMethod = limitReader.utf8();
      } else if (id === 0x1c) {
        result.serverReference = limitReader.utf8();
      } else if (id === 0x1f) {
        result.reasonString = limitReader.utf8();
      } else if (id === 0x13) {
        result.serverKeepAlive = limitReader.u16();
      } else if (id === 0x21 || id === 0x22 || id === 0x23) {
        limitReader.u16();
      } else if (id === 0x02 || id === 0x11 || id === 0x18 || id === 0x27) {
        limitReader.u32();
      } else if (id === 0x01 || id === 0x17 || id === 0x19 || id === 0x24 ||
                 id === 0x25 || id === 0x28 || id === 0x29 || id === 0x2a) {
        limitReader.byte();
      } else if (id === 0x0b) {
        limitReader.varint();
      } else if (id === 0x03 || id === 0x08 || id === 0x12 || id === 0x1a) {
        limitReader.utf8();
      } else if (id === 0x09 || id === 0x16) {
        var n = limitReader.u16();
        limitReader.raw(n);
      } else {
        throw new Error('QQ 音乐登录消息包含不支持的属性');
      }
    }
    reader.pos = propsEnd;
    return result;
  }

  function mqttBuildConnect(qrcodeId) {
    var clientId = String(Date.now()) + String(1000 + Math.floor(Math.random() * 9000));
    var props = []
      .concat([0x15], mqttUtf8Bytes('pass'))
      .concat(mqttUserProp('tmeAppID', 'qqmusic'))
      .concat(mqttUserProp('business', 'management'))
      .concat(mqttUserProp('hashTag', qrcodeId))
      .concat(mqttUserProp('clientTag', 'management.user'))
      .concat(mqttUserProp('userID', qrcodeId));
    var body = []
      .concat(mqttU16(4), [0x4d, 0x51, 0x54, 0x54]) // "MQTT"
      .concat([5, 0x02], mqttU16(45))
      .concat(mqttVarInt(props.length), props)
      .concat(mqttUtf8Bytes(clientId));
    return mqttPacket(0x10, body);
  }

  function mqttBuildSubscribe(topic) {
    var props = []
      .concat(mqttUserProp('authorization', 'tmelogin'))
      .concat(mqttUserProp('pubsub', 'unicast'));
    var body = []
      .concat(mqttU16(1))
      .concat(mqttVarInt(props.length), props)
      .concat(mqttUtf8Bytes(topic), [0]);
    return mqttPacket(0x82, body);
  }

  function mqttRedirectPath(path, serverReference) {
    var ref = asText(serverReference);
    if (!ref || !/^[A-Za-z0-9_.:\-]+$/.test(ref)) throw new Error('QQ 音乐登录重定向地址异常');
    var trimmed = String(path || MQTT_WS_PATH).replace(/\/+$/, '');
    var parts = trimmed.split('/');
    if (parts.length && parts[parts.length - 1].indexOf(':') >= 0) {
      parts[parts.length - 1] = ref;
      var replaced = parts.join('/');
      return replaced.charAt(0) === '/' ? replaced : '/' + replaced;
    }
    return trimmed + '/' + ref;
  }

  function mqttParseConnack(packet) {
    var info = mqttHeaderInfo(packet);
    if (!info || info.type !== 2) throw new Error('QQ 音乐登录握手响应异常');
    var reader = mqttReader(packet, info.bodyStart, info.total);
    reader.byte(); // acknowledge flags
    var reasonCode = reader.byte();
    var props = mqttReadProperties(reader);
    return {
      reasonCode: reasonCode,
      serverReference: props.serverReference,
      serverKeepAlive: props.serverKeepAlive,
      reasonString: props.reasonString
    };
  }

  function mqttParseSuback(packet) {
    var info = mqttHeaderInfo(packet);
    if (!info || info.type !== 9) throw new Error('QQ 音乐登录订阅响应异常');
    var reader = mqttReader(packet, info.bodyStart, info.total);
    reader.u16(); // packet identifier
    mqttReadProperties(reader);
    if (reader.pos >= reader.end) throw new Error('QQ 音乐登录订阅响应异常');
    while (reader.pos < reader.end) {
      var code = reader.byte();
      if (code >= 0x80) throw new Error('QQ 音乐登录订阅被拒绝');
    }
  }

  function mqttParsePublish(packet) {
    var info = mqttHeaderInfo(packet);
    if (!info || info.type !== 3) return null;
    var qos = (info.flags >> 1) & 0x03;
    var reader = mqttReader(packet, info.bodyStart, info.total);
    var topic = reader.utf8();
    if (qos > 0) reader.u16();
    var props = mqttReadProperties(reader);
    var payloadBytes = reader.rest();
    var payload = null;
    var text = mqttDecoder.decode(payloadBytes);
    if (text) {
      try { payload = JSON.parse(text); } catch (e) { payload = null; }
    }
    return {
      topic: topic,
      userProps: props.userProps,
      payload: payload,
      text: text
    };
  }

  function mqttAppQrState(qrId) {
    return appQrMap[asText(qrId)] || null;
  }

  async function mqttCloseState(state) {
    if (!state) return;
    var wsId = state.wsId;
    state.wsId = '';
    state.connected = false;
    state.buffer = new Uint8Array(0);
    state.packets = [];
    state.path = MQTT_WS_PATH;
    if (wsId) {
      try { await host.net.websocket.close(wsId); } catch (e) {}
    }
  }

  async function mqttSend(state, bytes) {
    if (!state.wsId) throw new Error('QQ 音乐登录连接未建立');
    await host.net.websocket.send(state.wsId, bytes);
    state.lastSendAt = Date.now();
  }

  async function mqttNextPacket(state, waitMs) {
    var deadline = Date.now() + Math.max(0, waitMs);
    while (true) {
      mqttDrain(state);
      if (state.packets.length > 0) return state.packets.shift();
      var remain = deadline - Date.now();
      if (remain <= 0) return null;
      if (!state.wsId) throw new Error('QQ 音乐登录连接未建立');
      var ev = await host.net.websocket.receive(state.wsId, Math.min(remain, 3000));
      if (!ev || typeof ev !== 'object') continue;
      if (ev.type === 'timeout') return null;
      if (ev.type === 'closed' || ev.type === 'error') {
        throw new Error('QQ 音乐登录连接已断开');
      }
      if (ev.type !== 'message') continue;
      var chunk = ev.binary ? ev.data : mqttEncoder.encode(asText(ev.data));
      if (!chunk || typeof chunk.length !== 'number') continue;
      if (state.buffer.length + chunk.length > 256 * 1024) {
        throw new Error('QQ 音乐登录消息过大');
      }
      state.buffer = mqttConcat(state.buffer, chunk);
    }
  }

  function mqttAwaitHost(promise, ms, onLateResolve) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        if (onLateResolve) {
          promise.then(function (value) {
            try { onLateResolve(value); } catch (e) {}
          }, function () {});
        }
        reject(new Error('QQ 音乐登录连接超时'));
      }, Math.max(1, ms));
      promise.then(function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }, function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async function mqttSubscribe(state, deadline) {
    await mqttSend(state, mqttBuildSubscribe('management.qrcode_login/' + state.qrId));
    deadline = Math.min(deadline || Date.now() + 6000, Date.now() + 6000);
    while (Date.now() < deadline) {
      var pkt = await mqttNextPacket(state, Math.max(1, deadline - Date.now()));
      if (!pkt) throw new Error('QQ 音乐登录订阅超时');
      var type = pkt[0] >> 4;
      if (type === 9) {
        mqttParseSuback(pkt);
        return;
      }
      if (type === 14) throw new Error('QQ 音乐登录连接被断开');
      if (type === 3) state.packets.push(pkt);
    }
    throw new Error('QQ 音乐登录订阅超时');
  }

  async function mqttConnectState(state, deadline) {
    // 整个握手（含重定向、CONNECT/CONNACK 与 SUBACK）限制在 12 秒内，避免超过宿主 20 秒的 invoke 超时。
    deadline = deadline || Date.now() + 12000;
    var redirects = 0;
    while (true) {
      if (Date.now() >= deadline) throw new Error('QQ 音乐登录连接超时');
      var wsId = '';
      var opening;
      try {
        opening = host.net.websocket.open(MQTT_WS_BASE + state.path, {
          headers: MQTT_HEADERS,
          protocols: ['mqtt']
        });
      } catch (e) {
        throw new Error('QQ 音乐登录连接失败：' + (e && e.message ? e.message : String(e)));
      }
      try {
        wsId = await mqttAwaitHost(opening, Math.min(6000, deadline - Date.now()), function (lateId) {
          if (!lateId) return;
          try {
            var closing = host.net.websocket.close(lateId);
            if (closing && typeof closing.catch === 'function') closing.catch(function () {});
          } catch (e) {}
        });
      } catch (e) {
        if (e && e.message === 'QQ 音乐登录连接超时') throw e;
        throw new Error('QQ 音乐登录连接失败：' + (e && e.message ? e.message : String(e)));
      }
      if (!wsId) throw new Error('QQ 音乐登录连接失败');
      state.wsId = wsId;
      state.buffer = new Uint8Array(0);
      state.packets = [];
      state.connected = false;
      try {
        await mqttSend(state, mqttBuildConnect(state.qrId));
        var connectDeadline = Math.min(deadline, Date.now() + 6000);
        var ack = null;
        while (Date.now() < connectDeadline) {
          var pkt = await mqttNextPacket(state, Math.max(1, connectDeadline - Date.now()));
          if (!pkt) break;
          if ((pkt[0] >> 4) === 2) { ack = pkt; break; }
        }
        if (!ack) throw new Error('QQ 音乐登录连接超时');
        var result = mqttParseConnack(ack);
        if (result.reasonCode === 0) {
          if (result.serverKeepAlive > 0) {
            state.keepAliveMs = result.serverKeepAlive * 1000;
          }
          await mqttSubscribe(state, deadline);
          state.connected = true;
          state.lastSendAt = Date.now();
          return;
        }
        if ((result.reasonCode === 0x9c || result.reasonCode === 0x9d) && result.serverReference) {
          var nextPath = mqttRedirectPath(state.path, result.serverReference);
          await mqttCloseState(state);
          redirects++;
          if (redirects > 3) throw new Error('QQ 音乐登录连接重定向次数过多');
          state.path = nextPath;
          continue;
        }
        throw new Error('QQ 音乐登录连接被拒绝（' + result.reasonCode + '）');
      } catch (e) {
        await mqttCloseState(state);
        state.connected = false;
        throw e;
      }
    }
  }

  async function closeAllAppQr() {
    var ids = Object.keys(appQrMap);
    var states = [];
    for (var i = 0; i < ids.length; i++) states.push(appQrMap[ids[i]]);
    appQrMap = {};
    for (var j = 0; j < states.length; j++) {
      await mqttCloseState(states[j]);
    }
  }

  async function cleanupAppQr(qrId) {
    var id = asText(qrId);
    var state = appQrMap[id];
    if (state) {
      delete appQrMap[id];
      await mqttCloseState(state);
    }
    delete qrMethodMap[id];
  }

  async function createAppQr() {
    if (!host.net.websocket || typeof host.net.websocket.open !== 'function') {
      throw new Error('当前可颂音乐版本不支持 QQ 音乐 App 扫码，请更新 App 后再试');
    }
    var raw = await callMusicuRaw(
      'music.login.LoginServer',
      'CreateQRCode',
      { tmeAppID: 'qqmusic', ct: 11, cv: 20090008 },
      null,
      { ct: 23, cv: 0 },
      15000
    );
    var data = raw.data && typeof raw.data === 'object' ? raw.data : {};
    var qrcode = asText(data.qrcode);
    var qrcodeId = asText(data.qrcodeID);
    if (!qrcode || !qrcodeId) throw new Error('QQ 音乐 App 扫码二维码获取失败');
    var b64 = qrcode.indexOf(',') >= 0 ? qrcode.slice(qrcode.lastIndexOf(',') + 1) : qrcode;
    var bytes;
    try {
      bytes = await host.codec.base64.decode(b64);
    } catch (e) {
      throw new Error('QQ 音乐 App 扫码二维码解析失败');
    }
    var mime = imageMagic(bytes);
    if (!mime) throw new Error('QQ 音乐 App 扫码二维码格式异常');
    await closeAllAppQr();
    appQrMap[qrcodeId] = {
      qrId: qrcodeId,
      wsId: '',
      path: MQTT_WS_PATH,
      buffer: new Uint8Array(0),
      packets: [],
      connected: false,
      keepAliveMs: 45000,
      lastSendAt: 0,
      scanned: false
    };
    var expiresIn = intOrNull(data.expiresIn);
    var expiresInMs = expiresIn && expiresIn > 0
      ? Math.min(Math.max(expiresIn * 1000, 60000), 900000)
      : 300000;
    return {
      qrId: qrcodeId,
      imageDataUrl: 'data:' + mime + ';base64,' + await host.codec.base64.encode(bytes),
      message: '请用 QQ 音乐 App 扫码登录',
      expiresInMs: expiresInMs,
      pollIntervalMs: 1500
    };
  }

  async function mqttKeepAlive(state) {
    var interval = Math.min(Math.max(Math.floor(state.keepAliveMs / 2), 5000), 20000);
    if (Date.now() - state.lastSendAt >= interval) {
      await mqttSend(state, new Uint8Array([0xc0, 0x00]));
    }
  }

  async function pollAppQr(qrId) {
    var id = asText(qrId);
    var state = mqttAppQrState(id);
    if (!state) return { status: 'cancelled', message: '二维码已失效，请重新获取' };
    try {
      if (!state.connected) {
        await mqttConnectState(state, Date.now() + 12000);
        return {
          status: 'pending',
          message: state.scanned ? '已扫码，请在 QQ 音乐 App 上确认登录' : '请用 QQ 音乐 App 扫码登录'
        };
      }
      await mqttKeepAlive(state);
      var deadline = Date.now() + 1200;
      while (Date.now() < deadline) {
        var pkt = await mqttNextPacket(state, Math.max(1, deadline - Date.now()));
        if (!pkt) break;
        var type = pkt[0] >> 4;
        if (type === 12) continue; // PINGRESP
        if (type === 14) {
          await cleanupAppQr(id);
          throw new Error('QQ 音乐登录连接被断开');
        }
        if (type !== 3) continue;
        var message = mqttParsePublish(pkt);
        if (!message) continue;
        var eventType = asText(message.userProps.type);
        if (eventType === 'scanned') {
          state.scanned = true;
          return { status: 'pending', message: '已扫码，请在 QQ 音乐 App 上确认登录' };
        }
        if (eventType === 'canceled') {
          await cleanupAppQr(id);
          return { status: 'cancelled', message: '已取消 QQ 音乐 App 扫码登录' };
        }
        if (eventType === 'timeout') {
          await cleanupAppQr(id);
          return { status: 'expired', message: '二维码已过期' };
        }
        if (eventType === 'loginFailed') {
          await cleanupAppQr(id);
          return { status: 'cancelled', message: 'QQ 音乐 App 登录失败，请重新扫码' };
        }
        if (eventType !== 'cookies') continue;
        var payload = message.payload && typeof message.payload === 'object' ? message.payload : {};
        var cookies = payload.cookies && typeof payload.cookies === 'object' ? payload.cookies : {};
        var uinItem = cookies.qqmusic_uin && typeof cookies.qqmusic_uin === 'object' ? cookies.qqmusic_uin : null;
        var keyItem = cookies.qqmusic_key && typeof cookies.qqmusic_key === 'object' ? cookies.qqmusic_key : null;
        var uin = uinItem ? asText(uinItem.value) : '';
        var key = keyItem ? asText(keyItem.value) : '';
        if (!uin || !key) {
          await cleanupAppQr(id);
          return { status: 'cancelled', message: '获取登录凭据失败，请重新扫码' };
        }
        await cleanupAppQr(id);
        var session;
        try {
          var musicid = Number(uin);
          if (!/^\d{1,16}$/.test(uin) || !isFinite(musicid) || musicid <= 0) {
            throw new Error('QQ 音乐登录账号异常');
          }
          var raw = await callMusicuRaw(
            'music.login.LoginServer',
            'Login',
            { musicid: musicid, qrCodeID: id, token: key },
            null,
            { tmeLoginType: 6 },
            18000
          );
          var data = raw.data && typeof raw.data === 'object' ? raw.data : {};
          var musickey = asText(data.musickey);
          var defaultType = musickey.indexOf('W_X') === 0 ? 1 : 2;
          var credential = normalizeCredential(data, defaultType, raw.text);
          if (credentialExpiryMs(credential, Date.now()) <= Date.now()) {
            throw new Error('QQ 音乐登录凭证已过期，请重试');
          }
          session = await finalizeLogin(credential);
        } catch (e) {
          return {
            status: 'cancelled',
            message: 'QQ 音乐 App 登录失败：' + (e && e.message ? e.message : String(e))
          };
        }
        return { status: 'confirmed', session: sessionOut(session) };
      }
      return {
        status: 'pending',
        message: state.scanned ? '已扫码，请在 QQ 音乐 App 上确认登录' : '等待扫码…'
      };
    } catch (e) {
      await mqttCloseState(state);
      state.connected = false;
      throw e;
    }
  }

  async function createQrLogin(methodId) {
    var method = asText(methodId) || 'wechat';
    var ticket;
    if (method === 'qq') ticket = await createQqQr();
    else if (method === 'qqmusic') ticket = await createAppQr();
    else {
      method = 'wechat';
      ticket = await createWechatQr();
    }
    ticket.methodId = method;
    qrMethodMap[ticket.qrId] = method;
    return ticket;
  }

  async function cancelLogin(qrId) {
    var id = asText(qrId);
    if (id) {
      delete qrMethodMap[id];
      var state = appQrMap[id];
      if (state) {
        delete appQrMap[id];
        await mqttCloseState(state);
      }
    } else {
      qrMethodMap = {};
      await closeAllAppQr();
    }
  }

  async function pollWechatQr(qrId) {
    var url = buildUrl(WECHAT_POLL, { uuid: qrId, _: String(Date.now()) });
    var res;
    try {
      res = await host.net.fetch(url, {
        headers: { 'User-Agent': UA_BROWSER, 'Referer': 'https://open.weixin.qq.com/' },
        timeout: 8000, cookies: false
      });
    } catch (e) {
      var msg = e && e.message ? String(e.message) : '';
      if (msg.indexOf('超时') >= 0 || /timeout/i.test(msg)) return { status: 'pending', message: '等待扫码…' };
      throw e;
    }
    if (!res.ok) {
      if (res.status === 408) return { status: 'pending' };
      throw new Error('微信扫码状态查询失败（HTTP ' + res.status + '）');
    }
    var text = await res.text();
    var m = /window\.wx_errcode=(\d+);window\.wx_code='([^']*)'/.exec(text);
    if (!m) return { status: 'pending' };
    var code = parseInt(m[1], 10);
    var authCode = m[2] || '';
    if (code === 408) return { status: 'pending', message: '等待扫码…' };
    if (code === 404) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
    if (code === 402) return { status: 'expired', message: '二维码已过期' };
    if (code === 403) return { status: 'cancelled', message: '已取消微信扫码登录' };
    if (code === 405) {
      if (!authCode) return { status: 'pending' };
      await prepareDeviceSoft();
      var raw;
      try {
        raw = await callMusicuRaw('music.login.LoginServer', 'Login', {
          code: authCode, strAppid: WECHAT_APP_ID
        }, null, { tmeLoginType: 1 });
      } catch (e) {
        throw new Error('微信登录换取 QQ 音乐凭证失败：' + (e && e.message ? e.message : String(e)));
      }
      var credential = normalizeCredential(raw.data, 1, raw.text);
      var session = await finalizeLogin(credential);
      return { status: 'confirmed', session: sessionOut(session) };
    }
    return { status: 'pending' };
  }

  function ptuiArguments(body) {
    var outer = /^\s*ptuiCB\((.*)\);?\s*$/.exec(String(body || ''));
    if (!outer) return null;
    var rest = outer[1].trim();
    var values = [];
    while (rest) {
      var m = /^'((?:[^'\\\r\n]|\\(?:['\\nrt]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}))*)'\s*/.exec(rest);
      if (!m) return null;
      values.push(m[1]
        .replace(/\\x([0-9a-fA-F]{2})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
        .replace(/\\u([0-9a-fA-F]{4})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
        .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')
        .replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
      rest = rest.slice(m[0].length);
      if (!rest) break;
      if (rest.charAt(0) !== ',' || values.length >= 7) return null;
      rest = rest.slice(1).trim();
      if (!rest) return null;
    }
    if (values.length < 6 || values.length > 7 || !/^\d{1,9}$/.test(values[0])) return null;
    return values;
  }

  function trustedHttpsUrl(raw, expectedHost, expectedPath) {
    var p = parseUrl(raw);
    if (!p || p.scheme !== 'https' || p.host !== expectedHost || p.path !== expectedPath) return null;
    return raw;
  }

  async function exchangePtloginCredential(checkSigUrl) {
    var checked = await host.net.fetch(checkSigUrl, {
      headers: { 'User-Agent': UA_BROWSER }, timeout: 10000, cookies: false, redirect: 'manual'
    });
    if (checked.status !== 302) throw new Error('QQ 登录校验未通过');
    var jumpLoc = '';
    try { jumpLoc = checked.headers.get('location') || ''; } catch (e) {}
    var jump = trustedHttpsUrl(jumpLoc, 'graph.qq.com', '/oauth2.0/login_jump');
    if (!jump) throw new Error('QQ 登录跳转地址异常');
    var cookies = setCookieMap(checked);
    var names = ['p_uin', 'p_skey', 'pt_oauth_token'];
    var cookieParts = [];
    for (var i = 0; i < names.length; i++) {
      if (!cookies[names[i]]) throw new Error('QQ 登录凭证不完整');
      cookieParts.push(names[i] + '=' + cookies[names[i]]);
    }
    var cookie = cookieParts.join('; ');
    var jumped = await host.net.fetch(jump, {
      headers: { 'User-Agent': UA_BROWSER }, timeout: 10000, cookies: false, redirect: 'manual'
    });
    if (jumped.status !== 200) throw new Error('QQ 登录跳转失败');
    var state = await randomHex(32);
    var redirectUri = QQ_REDIRECT + '?' + buildQuery({ login_type: '1', surl: 'https://y.qq.com/' });
    var form = buildQuery({
      response_type: 'code', client_id: CONNECT_CLIENT_ID, redirect_uri: redirectUri,
      scope: 'get_user_info,get_app_friends', state: state, switch: '',
      from_ptlogin: '1', src: '1', update_auth: '1', openapi: '1010_1030',
      g_tk: String(hash33(cookies.p_skey, 5381)), auth_time: String(Date.now()),
      ui: await host.crypto.uuid()
    });
    var authorized = await host.net.fetch(QQ_AUTHORIZE, {
      method: 'POST',
      headers: { 'User-Agent': UA_BROWSER, 'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form, timeout: 10000, cookies: false, redirect: 'manual'
    });
    if (authorized.status !== 302) throw new Error('QQ 授权失败');
    var backLoc = '';
    try { backLoc = authorized.headers.get('location') || ''; } catch (e) {}
    var back = parseUrl(backLoc);
    if (!back || back.scheme !== 'https' || back.host !== 'y.qq.com' || back.path !== '/portal/wx_redirect.html') {
      throw new Error('QQ 授权回跳地址异常');
    }
    var code = queryParam(back.query, 'code');
    var backState = queryParam(back.query, 'state');
    if (!code || !/^[A-Fa-f0-9]{16,64}$/.test(code)) throw new Error('QQ 授权码缺失');
    if (backState !== state) throw new Error('QQ 授权状态不匹配');
    var res = await host.net.fetch(MUSICU, {
      method: 'POST',
      headers: { 'User-Agent': UA_BROWSER, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: JSON.stringify({
        comm: { g_tk: 5381, platform: 'yqq', ct: 24, cv: 0 },
        req: { module: 'QQConnectLogin.LoginServer', method: 'QQLogin', param: { code: code } }
      }),
      timeout: 12000, cookies: false
    });
    if (!res.ok) throw new Error('QQ 音乐登录失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var body = null;
    try { body = JSON.parse(text); } catch (e) { body = null; }
    if (!body || intOrNull(body.code) !== 0 || !body.req || intOrNull(body.req.code) !== 0 || !body.req.data) {
      throw new Error('QQ 音乐登录被拒绝，请重试');
    }
    var cred = normalizeCredential(body.req.data, 2, text);
    if (intOrNull(cred.loginType) !== 2) throw new Error('QQ 音乐登录凭证类型异常');
    if (credentialExpiryMs(cred, Date.now()) <= Date.now()) throw new Error('QQ 音乐登录凭证已过期，请重试');
    return cred;
  }

  async function pollQqQr(qrId) {
    var token = String(hash33(qrId, 0));
    var url = buildUrl(PTLOGIN_HOST + '/ssl/ptqrlogin', {
      u1: QQ_LOGIN_JUMP, from_ui: '1', aid: PTLOGIN_APP_ID, daid: '383',
      pt_3rd_aid: CONNECT_CLIENT_ID, ptqrtoken: token
    });
    var res = await host.net.fetch(url, {
      headers: { 'User-Agent': UA_BROWSER, 'Cookie': 'qrsig=' + qrId },
      timeout: 10000, cookies: false, redirect: 'manual'
    });
    if (!res.ok) throw new Error('手机 QQ 扫码状态查询失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var args = ptuiArguments(text);
    if (!args) throw new Error('手机 QQ 扫码返回异常');
    var code = parseInt(args[0], 10);
    if (code === 66) return { status: 'pending', message: '等待扫码…' };
    if (code === 67) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
    if (code === 65) return { status: 'expired', message: '二维码已过期' };
    if (code !== 0) return { status: 'cancelled', message: args[4] || '已取消手机 QQ 扫码登录' };
    var checkSigUrl = trustedHttpsUrl(args[2] || '', 'ssl.ptlogin2.graph.qq.com', '/check_sig');
    if (!checkSigUrl) throw new Error('手机 QQ 登录校验地址异常');
    var credential = await exchangePtloginCredential(checkSigUrl);
    await prepareDeviceSoft();
    var session = await finalizeLogin(credential);
    return { status: 'confirmed', session: sessionOut(session) };
  }

  async function pollQrLogin(qrId, methodId) {
    var id = asText(qrId);
    if (!id) throw new Error('二维码票据为空');
    var method = asText(methodId) || qrMethodMap[id] || 'wechat';
    if (method === 'qqmusic') return await pollAppQr(id);
    delete qrMethodMap[id];
    if (method === 'qq') return await pollQqQr(id);
    return await pollWechatQr(id);
  }

  async function refreshSession(credentials) {
    var cached = await ensureSession();
    var session = sessionFromCredentials(credentials) || cached;
    if (!session) return null;
    if (!session.device) session.device = await prepareDeviceSoft();
    deviceCache = session.device;
    if (!asText(session.credential.refresh_key) && !asText(session.credential.refresh_token)) {
      throw new Error('当前 QQ 音乐登录不支持续期，请重新登录');
    }
    var fresh;
    try {
      fresh = await refreshCredentialRaw(session);
    } catch (e) {
      if (isCredentialRejected(e)) return null;
      throw new Error('QQ 音乐续期失败：' + (e && e.message ? e.message : String(e)));
    }
    session.credential = fresh;
    session.userid = userIdOf(fresh) || session.userid;
    try {
      await hydrateSession(session);
    } catch (e) {
      if (isCredentialRejected(e)) return null;
      throw new Error('QQ 音乐续期后校验失败：' + (e && e.message ? e.message : String(e)));
    }
    await saveSessionState(session);
    return sessionOut(session);
  }

  async function restoreSession(credentials) {
    var session = sessionFromCredentials(credentials);
    if (!session) return null;
    var cached = await readStoredSession();
    if (cached && cached.userid === session.userid && cached.device && cached.device.qimei && session.device) {
      if (!session.device.qimei || (cached.device.qimeiSavedAt || 0) > (session.device.qimeiSavedAt || 0)) {
        session.device = cached.device;
      }
    }
    if (!session.device) session.device = await ensureDevice();
    deviceCache = session.device;
    sessionCache = session;
    if (session.expireAtMs && session.expireAtMs > Date.now()) {
      await saveSessionState(session);
      return sessionOut(session);
    }
    if (!asText(session.credential.refresh_key) && !asText(session.credential.refresh_token)) return null;
    var fresh;
    try {
      fresh = await refreshCredentialRaw(session);
    } catch (e) {
      if (isCredentialRejected(e)) return null;
      throw new Error('QQ 音乐恢复登录失败：' + (e && e.message ? e.message : String(e)));
    }
    session.credential = fresh;
    session.userid = userIdOf(fresh) || session.userid;
    try {
      await hydrateSession(session);
    } catch (e) {
      if (isCredentialRejected(e)) return null;
      throw new Error('QQ 音乐恢复登录校验失败：' + (e && e.message ? e.message : String(e)));
    }
    await saveSessionState(session);
    return sessionOut(session);
  }

  async function logout() {
    sessionCache = null;
    playlistMap = null;
    resetFmCursor();
    if (deviceCache && typeof deviceCache === 'object') {
      deviceCache.sessionUid = '';
      deviceCache.sessionSid = '';
      deviceCache.sessionVkey = 0;
      persistDevice(deviceCache);
    }
    try { await host.secrets.remove('session'); } catch (e) {}
    try { host.storage.remove('playlists.v1'); } catch (e) {}
    try { await host.net.cookies.clear(); } catch (e) {}
  }

  // ---------- 歌曲映射与歌单读取 ----------

  function qualityOfPlaylist(raw) {
    var file = raw && raw.file && typeof raw.file === 'object' ? raw.file : {};
    if (asInt(file.size_flac) > 0 || asInt(raw.size_flac) > 0 || asInt(raw.sizeflac) > 0) return 'flac';
    if (asInt(file.size_320mp3) > 0 || asInt(raw.size_320mp3) > 0 || asInt(raw.size320) > 0) return '320k';
    return '128k';
  }

  function singerNamesOf(raw) {
    var names = [];
    if (Array.isArray(raw.singer)) {
      for (var i = 0; i < raw.singer.length; i++) {
        var item = raw.singer[i];
        var name = item && typeof item === 'object' ? asText(item.name || item.title) : asText(item);
        if (name) names.push(name);
      }
    } else if (raw.singer && typeof raw.singer === 'object') {
      var single = asText(raw.singer.name);
      if (single) names.push(single);
    } else if (typeof raw.singer === 'string' && raw.singer.trim()) {
      names.push(raw.singer.trim());
    }
    return names;
  }

  function songFromPlaylistRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var mid = asText(raw.mid || raw.songmid);
    if (!mid) return null;
    var title = firstText([raw.name, raw.title, raw.songname]);
    if (!title) return null;
    var id = asInt(raw.id != null ? raw.id : raw.songid);
    var singers = singerNamesOf(raw);
    var album = raw.album && typeof raw.album === 'object' ? raw.album : {};
    var albumMid = firstText([album.mid, album.albummid, raw.albummid]);
    var albumName = firstText([album.name, album.title, raw.albumname]);
    var duration = asInt(raw.interval);
    var cover = albumMid
      ? 'https://y.qq.com/music/photo_new/T002R300x300M000' + albumMid + '.jpg'
      : null;
    var pay = raw.pay && typeof raw.pay === 'object' ? raw.pay : {};
    var vip = asInt(pay.pay_play) === 1 || asInt(pay.payplay) === 1 || asInt(raw.pay_play) === 1;
    var data = {
      qqSongMid: mid,
      qqSongName: title,
      qqSinger: singers.join('、'),
      qqAlbumMid: albumMid
    };
    if (id > 0) {
      data.qqSongId = id;
      data.dislikeRef = String(id);
    }
    var song = {
      id: mid,
      title: title,
      artists: singers.length ? singers.map(function (n) { return { name: n }; }) : [{ name: '未知歌手' }],
      quality: qualityOfPlaylist(raw),
      vip: vip,
      data: data
    };
    if (albumName) song.album = { name: albumName };
    if (cover) song.coverUrl = cover;
    if (duration > 0) song.durationMs = duration * 1000;
    return song;
  }

  function songsOfPageData(data) {
    var list = data && Array.isArray(data.songlist) ? data.songlist : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var song = songFromPlaylistRow(list[i]);
      if (song) out.push(song);
    }
    var totalRaw = intOrNull(data && (data.total_song_num != null ? data.total_song_num : data.total));
    var hasMoreRaw = data && (data.hasmore === true || asInt(data.hasmore) === 1);
    return { items: out, total: totalRaw == null ? out.length : totalRaw, hasMore: hasMoreRaw };
  }

  async function fetchOwnedPlaylists(session) {
    var data = await callMusicu('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', {
      uin: userIdOf(session.credential)
    }, session.credential);
    return data && Array.isArray(data.v_playlist) ? data.v_playlist : [];
  }

  async function fetchFavoritePlaylists(session) {
    var encryptedUin = asText(session.credential.encryptUin);
    if (!encryptedUin) return [];
    var out = [];
    var seen = {};
    var offset = 0;
    for (var page = 0; page < 10 && offset < 1000; page++) {
      var data;
      try {
        data = await callMusicu('music.musicasset.PlaylistFavRead', 'CgiGetPlaylistFavInfo', {
          uin: encryptedUin, offset: offset, size: 100
        }, session.credential);
      } catch (e) {
        if (page === 0 && isCredentialRejected(e)) throw e;
        break;
      }
      var list = data && Array.isArray(data.v_list) ? data.v_list : [];
      if (!list.length) break;
      var fresh = 0;
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || typeof item !== 'object') continue;
        var id = asText(item.tid != null ? item.tid : item.dirId);
        if (id && seen[id]) continue;
        if (id) seen[id] = true;
        out.push(item);
        fresh++;
      }
      offset += list.length;
      var hasMore = data && (data.hasmore === true || asInt(data.hasmore) === 1 || (intOrNull(data.total) || 0) > offset);
      if (!hasMore || !fresh) break;
    }
    return out;
  }

  function playlistFromOwnedRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var tid = asInt(raw.tid);
    var dirId = asInt(raw.dirId);
    var id = tid > 0 ? String(tid) : (dirId > 0 ? 'liked-' + dirId : '');
    if (!id) return null;
    var name = firstText([raw.dirName, raw.name]) || '未命名歌单';
    var isLiked = dirId === 201 || name === '我喜欢';
    var cover = httpsImage(raw.bigpicUrl || raw.picUrl || raw.picurl || raw.coverUrl || raw.logo);
    var count = asInt(raw.songNum != null ? raw.songNum : raw.songnum);
    var item = {
      id: id,
      name: name,
      trackCount: count,
      isOwn: true,
      isLiked: isLiked,
      data: { tid: tid, dirId: dirId, kind: isLiked ? 'liked' : 'owned' }
    };
    if (cover) item.coverUrl = cover;
    return item;
  }

  function playlistFromFavoriteRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var tid = asInt(raw.tid);
    var dirId = asInt(raw.dirId);
    var id = tid > 0 ? String(tid) : (dirId > 0 ? 'fav-' + dirId : '');
    if (!id) return null;
    var name = firstText([raw.name, raw.dirName]) || '未命名歌单';
    if (name === '我喜欢' || dirId === 201) return null;
    var dirType = asInt(raw.dirType);
    var official = dirType === 2 || dirType === 3;
    var cover = httpsImage(raw.bigpicUrl || raw.picUrl || raw.picurl || raw.logo || raw.albumPicUrl);
    var item = {
      id: id,
      name: name,
      trackCount: asInt(raw.songnum != null ? raw.songnum : raw.songNum),
      isOwn: false,
      isLiked: false,
      data: { tid: tid, dirId: dirId, dirType: dirType, kind: 'fav', official: official }
    };
    if (cover) item.coverUrl = cover;
    return item;
  }

  function rememberPlaylists(items) {
    var map = {};
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || !item.id) continue;
      map[item.id] = {
        id: item.id,
        tid: asInt(item.data && item.data.tid),
        dirId: asInt(item.data && item.data.dirId),
        dirType: asInt(item.data && item.data.dirType),
        kind: asText(item.data && item.data.kind),
        official: !!(item.data && item.data.official),
        name: item.name,
        isOwn: item.isOwn !== false,
        isLiked: item.isLiked === true
      };
    }
    playlistMap = map;
    try { host.storage.set('playlists.v1', map); } catch (e) {}
  }

  function loadPlaylistMap() {
    if (playlistMap) return playlistMap;
    try {
      var stored = host.storage.get('playlists.v1');
      if (stored && typeof stored === 'object') {
        playlistMap = stored;
        return playlistMap;
      }
    } catch (e) {}
    return {};
  }

  async function getUserPlaylists() {
    var session = await requireSession();
    var owned = await fetchOwnedPlaylists(session);
    var favorites = await fetchFavoritePlaylists(session);
    var out = [];
    var seen = {};
    for (var i = 0; i < owned.length; i++) {
      var item = playlistFromOwnedRow(owned[i]);
      if (!item || seen[item.id]) continue;
      seen[item.id] = true;
      out.push(item);
    }
    for (var j = 0; j < favorites.length; j++) {
      var fav = playlistFromFavoriteRow(favorites[j]);
      if (!fav || seen[fav.id]) continue;
      seen[fav.id] = true;
      out.push(fav);
    }
    rememberPlaylists(out);
    return out;
  }

  async function ensurePlaylistMap(session) {
    var map = loadPlaylistMap();
    if (map && Object.keys(map).length) return map;
    await getUserPlaylists();
    return loadPlaylistMap();
  }

  function findLikedPlaylist(map) {
    var keys = Object.keys(map || {});
    for (var i = 0; i < keys.length; i++) {
      var entry = map[keys[i]];
      if (entry && (entry.isLiked || entry.kind === 'liked' || entry.dirId === 201)) return entry;
    }
    return null;
  }

  async function resolvePlaylist(playlistId, session, refresh) {
    var id = asText(playlistId);
    var map = await ensurePlaylistMap(session);
    if ((!map || !Object.keys(map).length) || refresh) {
      await getUserPlaylists();
      map = loadPlaylistMap();
    }
    if (id && id !== 'liked' && map[id]) return map[id];
    if (!id || id === 'liked') return findLikedPlaylist(map);
    return null;
  }

  async function fetchSongChunk(session, playlist, offset, limit) {
    var enc = asText(session.credential.encryptUin);
    if (!enc) throw new Error('QQ 音乐登录凭证缺少资料库参数，请重新登录');
    if (playlist.kind === 'liked') {
      return await callMusicu('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
        disstid: 0, dirid: 201, tag: true, song_begin: offset, song_num: limit,
        userinfo: true, orderlist: true, enc_host_uin: enc
      }, session.credential);
    }
    if (playlist.official || playlist.kind === 'fav' && playlist.dirType && playlist.dirType !== 0) {
      try {
        return await callMusicu('music.srfDissInfo.aiDissInfo', 'uniform_get_Dissinfo', {
          disstid: playlist.tid, userinfo: 1, tag: 1, orderlist: 1,
          song_begin: offset, song_num: limit, onlysonglist: 0, enc_host_uin: ''
        }, session.credential);
      } catch (e) {
        if (isCredentialRejected(e)) throw e;
      }
    }
    return await callMusicu('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
      disstid: playlist.tid, dirid: 0, tag: true,
      song_begin: offset, song_num: limit, userinfo: true, orderlist: true,
      enc_host_uin: enc
    }, session.credential);
  }

  async function getPlaylistTracks(playlistId, page, pageSize) {
    var session = await requireSession();
    var p = clampInt(page, 1, 100000, 1);
    var size = clampInt(pageSize, 1, 300, 300);
    var id = asText(playlistId);
    var entry = await resolvePlaylist(id, session, false);
    if (!entry && id && id !== 'liked') {
      await getUserPlaylists();
      entry = (loadPlaylistMap())[id] || null;
    }
    if (!entry && id && /^\d+$/.test(id)) {
      entry = { id: id, tid: asInt(id), dirId: 0, dirType: 0, kind: 'owned', official: false, isOwn: true };
    }
    if (!entry) entry = findLikedPlaylist(loadPlaylistMap());
    if (!entry) return pageOf([], 0, false);
    var start = (p - 1) * size;
    var items = [];
    var total = 0;
    var hasMoreRaw = false;
    var fetched = 0;
    while (fetched < size) {
      var limit = Math.min(100, size - fetched);
      var data;
      try {
        data = await fetchSongChunk(session, entry, start + fetched, limit);
      } catch (e) {
        if (isCredentialRejected(e)) throw authRequired();
        if (fetched === 0) throw e;
        break;
      }
      var pageData = songsOfPageData(data);
      if (fetched === 0) total = pageData.total;
      for (var i = 0; i < pageData.items.length; i++) items.push(pageData.items[i]);
      hasMoreRaw = pageData.hasMore;
      fetched += limit;
      if (pageData.items.length < limit) break;
      if (total > 0 && start + items.length >= total) break;
    }
    var hasMore;
    if (total > 0) hasMore = start + items.length < total;
    else hasMore = hasMoreRaw || items.length >= size;
    return pageOf(items, total > 0 ? total : items.length, hasMore);
  }

  async function getLikedSongs(page, pageSize) {
    var session = await requireSession();
    var map = await ensurePlaylistMap(session);
    var liked = findLikedPlaylist(map);
    if (!liked) {
      await getUserPlaylists();
      liked = findLikedPlaylist(loadPlaylistMap());
    }
    if (liked) return await getPlaylistTracks(liked.id, page, pageSize);
    // 即使列表里暂时没带出「我喜欢」，也可以直接按内建目录读。
    var p = clampInt(page, 1, 100000, 1);
    var size = clampInt(pageSize, 1, 300, 300);
    var start = (p - 1) * size;
    var limit = Math.min(100, size);
    var data = await fetchSongChunk(session, { kind: 'liked', tid: 0, dirId: 201 }, start, limit);
    var pageData = songsOfPageData(data);
    return pageOf(pageData.items, pageData.total, pageData.hasMore);
  }

  // ---------- 每日推荐与猜你喜欢 ----------

  function sleepMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function parseRecommendSongs(rows) {
    var out = [];
    var seen = {};
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var raw = row && typeof row === 'object' && row.Track && typeof row.Track === 'object' ? row.Track : row;
      var song = songFromPlaylistRow(raw);
      if (!song || seen[song.id]) continue;
      seen[song.id] = true;
      out.push(song);
    }
    return out;
  }

  function fmEntries() {
    return [
      {
        id: 'guess', name: '猜你喜欢', hint: '选听歌模式和音乐风格，越听越懂你',
        icon: 'heart', personal: true
      }
    ];
  }

  function normalizeFmChannel(channelId) {
    var id = asText(channelId);
    if (!id || id === 'guess') return 'guess';
    throw host.sources.error('invalid', '不支持的 QQ 音乐 FM 频道：' + id);
  }

  function normalizeGuessOption(optionId) {
    var poolId = asText(optionId);
    if (!poolId) return '';
    if (!/^\d{1,12}$/.test(poolId)) {
      throw host.sources.error('invalid', '不支持的听歌模式或音乐风格：' + poolId);
    }
    return poolId;
  }

  function parseRadioOptions(rows, seen, configMap) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object') continue;
      var ext = row.Ext && typeof row.Ext === 'object' ? row.Ext : {};
      var poolId = asText(ext.pool_id);
      if (!/^\d{1,12}$/.test(poolId) || seen[poolId]) continue;
      var name = asText(row.Name);
      if (!name) continue;
      seen[poolId] = true;
      var configId = asText(row.Id);
      if (configMap && configId) configMap[configId] = poolId;
      out.push({
        id: poolId,
        name: name,
        hint: asText(ext.ShowName),
        iconUrl: httpsImage(row.Pic) || httpsImage(ext.PicLight) || httpsImage(ext.PicDark) || ''
      });
    }
    return out;
  }

  function findDefaultRadioOption(groups, selectedRows, configMap) {
    var all = [];
    for (var i = 0; i < groups.length; i++) {
      var options = groups[i].options;
      for (var j = 0; j < options.length; j++) all.push(options[j]);
    }
    if (Array.isArray(selectedRows)) {
      for (var k = 0; k < selectedRows.length; k++) {
        var row = selectedRows[k];
        if (!row || typeof row !== 'object') continue;
        var ext = row.Ext && typeof row.Ext === 'object' ? row.Ext : {};
        var ids = [asText(ext.pool_id), asText(row.pool_id)];
        for (var m = 0; m < ids.length; m++) {
          if (!ids[m]) continue;
          for (var n = 0; n < all.length; n++) {
            if (all[n].id === ids[m]) return all[n].id;
          }
        }
        var configId = asText(row.Id);
        if (configId && configMap && configMap[configId]) {
          for (var p = 0; p < all.length; p++) {
            if (all[p].id === configMap[configId]) return all[p].id;
          }
        }
      }
    }
    var modes = groups.length && groups[0].id === 'mode' ? groups[0].options : [];
    for (var a = 0; a < modes.length; a++) {
      if (modes[a].name.indexOf('默认') >= 0 || modes[a].id === '18' || modes[a].id === '1000') return modes[a].id;
    }
    if (modes.length) return modes[0].id;
    if (all.length) return all[0].id;
    return '';
  }

  async function getDailySongs() {
    var session = await requireSession();
    var data;
    try {
      data = await callMusicu('music.srfDissInfo.aiDissInfo', 'uniform_get_Dissinfo', {
        dirid: 202, optype: 3, tag: 1, userinfo: 0, pic_dpi: 300
      }, session.credential);
    } catch (e) {
      if (isCredentialRejected(e)) throw authRequired(e.qqCode, e.qqGlobal);
      throw e;
    }
    if (!data || typeof data !== 'object') {
      throw host.sources.error('parse', 'QQ 音乐每日推荐返回格式异常');
    }
    if (data.code !== undefined && asInt(data.code) !== 0) {
      throw host.sources.error('recommendation', 'QQ 音乐每日推荐暂时拿不到，稍后再试');
    }
    return parseRecommendSongs(Array.isArray(data.songlist) ? data.songlist : []);
  }

  // ---------- 推荐歌单（recommendations@1.getRecommendedPlaylists） ----------

  // QQ 音乐歌单广场推荐（music.playlist.PlaylistSquare/GetRecommendFeed）：
  // 公开推荐歌单 feed，不依赖账号态楼层（登录态 RecommendFeed 的楼层会变化，
  // 且 201/202 等楼层是每日推荐、自有歌单等入口，不适合当推荐歌单来源）。
  var RECOMMEND_PLAYLIST_OFFSETS = [0, 12, 24, 36];
  var RECOMMEND_PLAYLIST_OFFSET_KEY = 'recommend.playlist.offset.v1';

  function nextRecommendPlaylistOffset() {
    var index = 0;
    try {
      index = asInt(host.storage.get(RECOMMEND_PLAYLIST_OFFSET_KEY));
    } catch (e) {
      index = 0;
    }
    if (index < 0 || index >= RECOMMEND_PLAYLIST_OFFSETS.length) index = 0;
    return index;
  }

  async function callRecommendPlaylistFeed(size, from) {
    var body = {
      comm: {
        ct: 24, cv: 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0
      },
      req_0: {
        module: 'music.playlist.PlaylistSquare',
        method: 'GetRecommendFeed',
        param: { From: from, Size: size }
      }
    };
    var res;
    try {
      res = await host.net.fetch(MUSICU, {
        method: 'POST',
        headers: { 'User-Agent': UA_BROWSER, 'Referer': REFERER },
        json: body, timeout: 18000, cookies: false
      });
    } catch (e) {
      throw host.sources.error('network', 'QQ 音乐推荐歌单请求失败：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw host.sources.error('network', 'QQ 音乐推荐歌单失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!json || typeof json !== 'object') throw host.sources.error('parse', 'QQ 音乐推荐歌单返回格式异常');
    var globalCode = intOrNull(json.code);
    var item = json.req_0 && typeof json.req_0 === 'object' ? json.req_0 : null;
    var code = item ? intOrNull(item.code) : null;
    if (globalCode !== 0 || !item || code !== 0 || !item.data || typeof item.data !== 'object') {
      throw host.sources.error('recommendation', 'QQ 音乐推荐歌单暂时拿不到，稍后再试');
    }
    return item.data;
  }

  function recommendedPlaylistFromSquareItem(item) {
    var playlist = item && item.Playlist && typeof item.Playlist === 'object' ? item.Playlist : null;
    var basic = playlist && playlist.basic && typeof playlist.basic === 'object' ? playlist.basic : null;
    if (!basic) return null;
    var id = asText(basic.tid);
    if (!id || !/^\d+$/.test(id)) return null;
    var name = plainText(basic.title);
    if (!name) return null;
    var creator = basic.creator && typeof basic.creator === 'object'
      ? plainText(basic.creator.nick)
      : '';
    var cover = basic.cover && typeof basic.cover === 'object' ? basic.cover : {};
    var coverUrl = httpsImage(cover.medium_url) || httpsImage(cover.small_url) || httpsImage(cover.big_url) || '';
    var description = plainText(String(basic.desc == null ? '' : basic.desc).replace(/<br\s*\/?>/gi, ' '));
    if (description.length > 300) description = description.slice(0, 300);
    return {
      id: id,
      name: name,
      coverUrl: coverUrl,
      creator: creator,
      trackCount: asInt(basic.song_cnt),
      playCount: asInt(basic.play_cnt),
      description: description,
      data: { dissid: id }
    };
  }

  async function getRecommendedPlaylists() {
    await requireSession();
    var offsetIndex = nextRecommendPlaylistOffset();
    var data = await callRecommendPlaylistFeed(12, RECOMMEND_PLAYLIST_OFFSETS[offsetIndex]);
    var rows = data && Array.isArray(data.List) ? data.List : [];
    var out = [];
    var seen = {};
    for (var i = 0; i < rows.length && out.length < 12; i++) {
      var dto = recommendedPlaylistFromSquareItem(rows[i]);
      if (!dto || seen[dto.id]) continue;
      seen[dto.id] = true;
      out.push(dto);
    }
    if (out.length > 0) {
      try {
        host.storage.set(RECOMMEND_PLAYLIST_OFFSET_KEY,
          (offsetIndex + 1) % RECOMMEND_PLAYLIST_OFFSETS.length);
      } catch (e) {}
    }
    return out;
  }

  async function getFmChannels() {
    return fmEntries();
  }

  async function getRecommendationEntries() {
    return fmEntries();
  }

  async function getFmOptions(channelId) {
    var channel = normalizeFmChannel(channelId);
    if (channel !== 'guess') return { groups: [], selectedId: '', subtitle: '' };
    var session = await requireSession();
    var data;
    try {
      data = await callMusicu('music.startup.RadioConfig', 'GetRadioSceneConfigs', {
        Ext: { client_time: String(Math.floor(Date.now() / 1000)) }
      }, session.credential);
    } catch (e) {
      if (isCredentialRejected(e)) throw authRequired(e.qqCode, e.qqGlobal);
      throw e;
    }
    if (!data || typeof data !== 'object') {
      throw host.sources.error('parse', 'QQ 音乐猜你喜欢模式目录返回格式异常');
    }
    if (data.code !== undefined && asInt(data.code) !== 0) {
      throw host.sources.error('recommendation', 'QQ 音乐猜你喜欢模式暂时拿不到，请稍后再试');
    }
    var seen = {};
    var configMap = {};
    var modes = parseRadioOptions(data.TopConfigList, seen, configMap);
    var scenes = parseRadioOptions(data.ConfigList, seen, configMap);
    var groups = [];
    if (modes.length) groups.push({ id: 'mode', title: '听歌模式', layout: 'chips', options: modes });
    if (scenes.length) groups.push({ id: 'scene', title: '音乐风格与场景', layout: 'grid', options: scenes });
    if (!groups.length) {
      throw host.sources.error('recommendation', 'QQ 音乐猜你喜欢暂时没有可选的听歌模式');
    }
    var ext = data.Ext && typeof data.Ext === 'object' ? data.Ext : {};
    return {
      groups: groups,
      selectedId: findDefaultRadioOption(groups, data.SelectConfigList, configMap),
      subtitle: firstText([ext.scene_sub_title, data.RecommendReason, ''])
    };
  }

  async function fetchGuessBatch(session, cursor, optionId) {
    var poolId = normalizeGuessOption(optionId);
    var wait = 520 - (Date.now() - cursor.lastGuessAt);
    if (cursor.lastGuessAt > 0 && wait > 0) await sleepMs(wait);
    cursor.lastGuessAt = Date.now();
    var param = { id: 99, firstplay: 1, num: 15 };
    if (poolId) param.ext = { scene_id: poolId };
    var data;
    try {
      data = await callMusicu('music.radioProxy.MbTrackRadioSvr', 'get_radio_track', param, session.credential);
    } catch (e) {
      if (isCredentialRejected(e)) throw authRequired(e.qqCode, e.qqGlobal);
      throw e;
    }
    if (!data || typeof data !== 'object') {
      throw host.sources.error('parse', 'QQ 音乐猜你喜欢返回格式异常');
    }
    var rows = Array.isArray(data.tracks) ? data.tracks : [];
    var items = parseRecommendSongs(rows);
    return pageOf(items, items.length, true);
  }

  async function fetchFmBatch(channelId, optionId) {
    var channel = normalizeFmChannel(channelId);
    var session = await requireSession();
    var cursor = ensureFmCursor(session);
    if (channel === 'guess') return await fetchGuessBatch(session, cursor, optionId);
    return pageOf([], 0, false);
  }

  async function getFmTracks(channelId, optionId) {
    return await fetchFmBatch(channelId, optionId);
  }

  async function reportFmFeedback(song, feedback) {
    var mode = asText(feedback && feedback.mode);
    if (mode !== 'guess') return [];
    var page = await fetchFmBatch(mode, feedback && feedback.optionId);
    return page.items;
  }

  // ---------- 云端写入 ----------

  function normalizeText(v) {
    return asText(v).toLowerCase().replace(/[\s\-_、,，.。!！?？'"“”‘’()（）\[\]【】《》<>]/g, '');
  }

  async function searchRaw(keyword, page, pageSize) {
    var res = await host.net.fetch(SEARCH, {
      query: {
        w: String(keyword || ''), format: 'json', p: String(page), n: String(pageSize),
        cr: '1', t: '0', aggr: '1', lossless: '0', flag_qc: '0'
      },
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      timeout: 15000, cookies: false
    });
    if (!res.ok) throw new Error('QQ 音乐搜索失败（HTTP ' + res.status + '）');
    var body = await res.json();
    if (!body || typeof body !== 'object') throw new Error('QQ 音乐搜索返回格式异常');
    var songData = body.data && typeof body.data === 'object' ? body.data.song : null;
    if (asInt(body.code) !== 0 || !songData) throw new Error('QQ 音乐搜索没返回数据');
    return Array.isArray(songData.list) ? songData.list : [];
  }

  async function qqSongDetail(mid, session) {
    var data = await callMusicu('music.pf_song_detail_svr', 'get_song_detail_yqq', {
      song_type: 0, song_mid: mid
    }, session && session.credential ? session.credential : null);
    var track = data && data.track_info && typeof data.track_info === 'object' ? data.track_info : null;
    if (!track) return null;
    return track;
  }

  async function ensureQqSong(song, session) {
    if (!song || typeof song !== 'object') throw new Error('歌曲信息不完整');
    var d = song.data && typeof song.data === 'object' ? song.data : {};
    var mid = asText(d.qqSongMid);
    var id = asInt(d.qqSongId);
    var sourceText = asText(song.source);
    if (!mid && (!sourceText || sourceText === SOURCE_ID || song.id)) {
      if (sourceText === SOURCE_ID || !sourceText) mid = asText(song.id);
    }
    var normalizedTitle = asText(song.title || d.qqSongName);
    var artist = '';
    if (Array.isArray(song.artists)) {
      var names = [];
      for (var i = 0; i < song.artists.length; i++) {
        var n = song.artists[i] && typeof song.artists[i] === 'object' ? asText(song.artists[i].name) : asText(song.artists[i]);
        if (n) names.push(n);
      }
      artist = names.join(' ');
    }
    if (!artist) artist = asText(d.qqSinger);
    if (mid && (!id || mid !== asText(song.id) || sourceText === SOURCE_ID)) {
      try {
        var track = await qqSongDetail(mid, session);
        if (track && asText(track.mid) && asInt(track.id) > 0) {
          var fromTrack = songFromPlaylistRow(track);
          if (fromTrack) {
            return { id: asInt(track.id), mid: asText(track.mid), song: fromTrack };
          }
        }
      } catch (e) {
        if (isCredentialRejected(e)) throw authRequired();
      }
    }
    if (id > 0 && mid) {
      var known = songFromPlaylistRow({
        id: id, mid: mid, name: normalizedTitle || '未知歌曲',
        singer: artist ? [{ name: artist }] : [],
        album: { name: asText(song.album && song.album.name) || '', mid: asText(d.qqAlbumMid) },
        interval: song.durationMs ? Math.round(song.durationMs / 1000) : 0
      });
      return { id: id, mid: mid, song: known };
    }
    // 跨源歌曲或信息不全时，用「歌名 + 歌手」在 QQ 音乐里匹配。
    var keyword = (normalizedTitle + (artist ? ' ' + artist : '')).trim();
    if (!keyword) throw new Error('找不到这首歌在 QQ 音乐里的对应曲目');
    var list = await searchRaw(keyword, 1, 10);
    var best = null;
    var bestScore = -1;
    var wantedTitle = normalizeText(normalizedTitle);
    var wantedArtist = normalizeText(artist);
    for (var j = 0; j < list.length; j++) {
      var raw = list[j];
      if (!raw || typeof raw !== 'object') continue;
      var rawMid = asText(raw.songmid);
      var rawId = asInt(raw.songid);
      if (!rawMid || rawId <= 0) continue;
      var rawTitle = normalizeText(raw.songname);
      var rawSingers = singerNamesOf(raw);
      var rawArtist = normalizeText(rawSingers.join(' '));
      var score = 0;
      if (wantedTitle && rawTitle === wantedTitle) score += 100;
      else if (wantedTitle && (rawTitle.indexOf(wantedTitle) >= 0 || wantedTitle.indexOf(rawTitle) >= 0)) score += 40;
      if (wantedArtist && rawArtist && (rawArtist.indexOf(wantedArtist) >= 0 || wantedArtist.indexOf(rawArtist) >= 0)) score += 30;
      if (score > bestScore) { bestScore = score; best = raw; }
    }
    if (!best || bestScore <= 0) throw new Error('QQ 音乐里没有找到匹配的歌曲');
    var picked = toSong(best);
    if (!picked) throw new Error('QQ 音乐里没有找到匹配的歌曲');
    var pickedId = asInt(picked.data && picked.data.qqSongId);
    var pickedMid = asText(picked.id);
    if (pickedId <= 0 || !pickedMid) throw new Error('QQ 音乐歌曲信息不完整');
    return { id: pickedId, mid: pickedMid, song: picked };
  }

  async function readIsLiked(mid, session) {
    var data = await callMusicu('music.musicasset.SongFavRead', 'IsSongFanByMid', {
      v_songMid: [mid]
    }, session.credential);
    var fan = data && data.m_fan && typeof data.m_fan === 'object' ? data.m_fan : null;
    if (!fan || typeof fan[mid] !== 'boolean') {
      throw new Error('QQ 音乐暂时无法确认喜欢状态，请稍后再试');
    }
    return fan[mid];
  }

  function checkPlaylistWriteResult(data, what) {
    var result = data && typeof data === 'object' && data.retCode === 0 && data.result && typeof data.result === 'object'
      ? data.result : null;
    if (!result) throw new Error((what || '歌单操作') + '失败，QQ 音乐没有确认');
    return result;
  }

  // ---------- 不喜欢（账号黑名单 music.feedback.FeedbackBlack） ----------

  var DISLIKE_MODULE = 'music.feedback.FeedbackBlack';

  function checkDislikeRetcode(data, what) {
    if (!data || typeof data !== 'object') {
      throw host.sources.error('parse', 'QQ 音乐' + what + '返回格式异常');
    }
    var code = intOrNull(data.Retcode);
    if (code == null) {
      throw host.sources.error('parse', 'QQ 音乐' + what + '没有返回结果码');
    }
    if (code !== 0) {
      if (code === 1000 || code === 104400 || code === 104401) throw authRequired(code, 0);
      throw host.sources.error('mutation', 'QQ 音乐' + what + '失败（错误码 ' + code + '）');
    }
  }

  async function callDislike(method, param, session, what) {
    try {
      return await callFeedbackSigned(method, param, session.credential);
    } catch (e) {
      if (isCredentialRejected(e)) throw authRequired(e.qqCode, e.qqGlobal);
      throw e;
    }
  }

  function dislikeEntryName(rawName) {
    var text = asText(rawName);
    var cut = text.indexOf(' - ');
    if (cut > 0) {
      return { artist: text.substring(0, cut).trim(), title: text.substring(cut + 3).trim() };
    }
    return { artist: '', title: text };
  }

  async function getDislikes() {
    var session = await requireSession();
    var out = [];
    var seen = {};
    var cursor = '';
    for (var page = 1; page <= 100; page++) {
      var param = { Cmd: 3, Page: page };
      if (cursor) {
        var cursorNum = Number(cursor);
        param.SongLastid = Number.isSafeInteger(cursorNum) ? cursorNum : cursor;
      }
      var data = await callDislike('GetDislikeList', param, session, '不喜欢列表');
      checkDislikeRetcode(data, '不喜欢列表');
      var rows = Array.isArray(data.Songs) ? data.Songs : [];
      if (!rows.length) break;
      var lastId = '';
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i] && typeof rows[i] === 'object' ? rows[i] : {};
        var id = asText(row.ID);
        if (id) lastId = id;
        var key = id.toLowerCase();
        if (!key || seen[key]) continue;
        seen[key] = true;
        var parsed = dislikeEntryName(row.Name);
        var atSec = asInt(row.Time);
        out.push({
          ref: key,
          title: parsed.title,
          artist: parsed.artist,
          at: atSec > 0 ? atSec * 1000 : 0,
          m: '',
          synced: true
        });
      }
      if (!lastId || lastId === cursor) break;
      cursor = lastId;
    }
    return out;
  }

  async function editDislikes(add, items) {
    var session = await requireSession();
    var list = Array.isArray(items) ? items : [];
    var songs = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var item = list[i] && typeof list[i] === 'object' ? list[i] : {};
      var id = asText(item.hash);
      if (!/^[1-9]\d{0,39}$/.test(id)) continue;
      if (seen[id]) continue;
      seen[id] = true;
      songs.push({ ID: id, IdType: 1 });
    }
    if (!songs.length) throw new Error('缺少 QQ 音乐数字歌曲 ID，无法同步到账号');
    var what = add ? '添加不喜欢' : '取消不喜欢';
    var data = await callDislike(add ? 'AddDislike' : 'CancelDislike', { Songs: songs }, session, what);
    checkDislikeRetcode(data, what);
    return true;
  }

  async function likeSong(song, liked) {
    var session = await requireSession();
    var want = liked === true;
    var matched = await ensureQqSong(song, session);
    var before = await readIsLiked(matched.mid, session);
    if (before === want) return { changed: false, song: matched.song };
    var data = await callMusicu('music.musicasset.PlaylistDetailWrite',
      want ? 'AddSonglist' : 'DelSonglist', {
        dirId: 201, v_songInfo: [{ songId: matched.id, songType: 0 }]
      }, session.credential);
    var result = checkPlaylistWriteResult(data, want ? '收藏' : '取消收藏');
    var ok = (asInt(result.dirId) === 201 && asInt(result.tid) > 0) ||
      (asInt(result.dirId) === 0 && asInt(result.tid) === 0);
    if (!ok) throw new Error('QQ 音乐没有确认写入成功，请稍后重试');
    var after = await readIsLiked(matched.mid, session);
    if (after !== want) throw new Error('QQ 音乐没有确认写入成功，请稍后重试');
    return { changed: true, song: matched.song };
  }

  async function addSongToPlaylist(playlistId, song) {
    var session = await requireSession();
    var entry = await resolvePlaylist(playlistId, session, false);
    if (!entry) {
      await getUserPlaylists();
      entry = (loadPlaylistMap())[asText(playlistId)] || null;
    }
    if (!entry || !entry.isOwn || entry.isLiked || entry.dirId >= 200 || entry.dirType !== 0) {
      throw new Error('只能往自己创建的歌单里加歌');
    }
    var matched = await ensureQqSong(song, session);
    var data = await callMusicu('music.musicasset.PlaylistDetailWrite', 'AddSonglist', {
      dirId: entry.dirId, v_songInfo: [{ songId: matched.id, songType: 0 }]
    }, session.credential);
    var result = checkPlaylistWriteResult(data, '添加歌曲');
    var changed = asInt(result.dirId) === entry.dirId && asInt(result.tid) === entry.tid;
    if (!changed && !(asInt(result.dirId) === 0 && asInt(result.tid) === 0)) {
      throw new Error('歌单里可能已经有这首歌，刷新后再试');
    }
    return { changed: changed, song: matched.song };
  }

  async function removeSongFromPlaylist(playlistId, song) {
    var session = await requireSession();
    var entry = await resolvePlaylist(playlistId, session, false);
    if (!entry) {
      await getUserPlaylists();
      entry = (loadPlaylistMap())[asText(playlistId)] || null;
    }
    if (!entry || !entry.isOwn || entry.isLiked || entry.dirId >= 200 || entry.dirType !== 0) {
      throw new Error('只能修改自己创建的歌单');
    }
    var matched = await ensureQqSong(song, session);
    var data = await callMusicu('music.musicasset.PlaylistDetailWrite', 'DelSonglist', {
      dirId: entry.dirId, v_songInfo: [{ songId: matched.id, songType: 0 }]
    }, session.credential);
    var result = checkPlaylistWriteResult(data, '移除歌曲');
    var changed = asInt(result.dirId) === entry.dirId && asInt(result.tid) === entry.tid;
    if (!changed) throw new Error('歌单里没有找到这首歌，刷新后再试');
    return null;
  }

  async function createPlaylist(name) {
    var session = await requireSession();
    var clean = asText(name);
    if (!clean) throw new Error('歌单名不能为空');
    if (clean.length > 20) throw new Error('歌单名最多 20 个字');
    if (/[\u0000-\u001f\u007f]/.test(clean)) throw new Error('歌单名包含不支持的字符');
    var data = await callMusicu('music.musicasset.PlaylistBaseWrite', 'AddPlaylist', {
      dirName: clean
    }, session.credential);
    var result = checkPlaylistWriteResult(data, '新建歌单');
    var tid = asInt(result.tid);
    var dirId = asInt(result.dirId);
    if (tid <= 0 || dirId <= 0 || dirId >= 200) throw new Error('QQ 音乐没有返回有效的歌单');
    await getUserPlaylists();
    var entry = (loadPlaylistMap())[String(tid)] || null;
    if (!entry) throw new Error('歌单已创建，但暂时没有同步到列表，请刷新后再看');
    return {
      id: entry.id,
      name: entry.name || clean,
      trackCount: 0,
      isOwn: true,
      isLiked: false,
      data: { tid: tid, dirId: dirId, dirType: 0, kind: 'owned' }
    };
  }

  async function deletePlaylist(playlistId) {
    var session = await requireSession();
    var entry = await resolvePlaylist(playlistId, session, false);
    if (!entry) {
      await getUserPlaylists();
      entry = (loadPlaylistMap())[asText(playlistId)] || null;
    }
    if (!entry || !entry.isOwn || entry.isLiked || entry.dirId >= 200 || entry.dirType !== 0) {
      throw new Error('只能删除自己创建的歌单');
    }
    if (entry.dirId === 201) throw new Error('「我喜欢」不能删除');
    var data = await callMusicu('music.musicasset.PlaylistBaseWrite', 'DelPlaylist', {
      dirId: entry.dirId
    }, session.credential);
    var result = checkPlaylistWriteResult(data, '删除歌单');
    if (asInt(result.dirId) !== entry.dirId || asInt(result.tid) !== entry.tid) {
      throw new Error('QQ 音乐没有确认删除成功，请稍后重试');
    }
    await getUserPlaylists();
    var still = (loadPlaylistMap())[entry.id];
    if (still) throw new Error('歌单似乎还在，刷新后再试');
    return null;
  }

  // ---------- 搜索 / 取流 / 歌词 ----------

  function toSong(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var mid = raw.songmid;
    if (typeof mid !== 'string' || !mid) return null;
    var title = String(raw.songname == null ? '' : raw.songname).trim();
    if (!title) return null;
    var singers = [];
    var firstSingerMid = null;
    if (Array.isArray(raw.singer)) {
      for (var i = 0; i < raw.singer.length; i++) {
        var singer = raw.singer[i];
        if (!singer || typeof singer !== 'object') continue;
        var name = String(singer.name == null ? '' : singer.name).trim();
        if (name) singers.push(name);
        var smid = String(singer.mid == null ? '' : singer.mid).trim();
        if (!firstSingerMid && smid) firstSingerMid = smid;
      }
    }
    var albumMid = String(raw.albummid == null ? '' : raw.albummid).trim();
    var vip = !!(raw.pay && typeof raw.pay === 'object' && asInt(raw.pay.payplay) === 1);
    var duration = asInt(raw.interval);
    var cover = albumMid
      ? 'https://y.qq.com/music/photo_new/T002R300x300M000' + albumMid + '.jpg'
      : (firstSingerMid ? 'https://y.qq.com/music/photo_new/T001R300x300M000' + firstSingerMid + '.jpg' : null);
    var data = {
      qqSongMid: mid,
      qqSongName: title,
      qqSinger: singers.join('、'),
      qqAlbumMid: albumMid
    };
    if (asInt(raw.songid) > 0) {
      data.qqSongId = asInt(raw.songid);
      data.dislikeRef = String(asInt(raw.songid));
    }
    var song = {
      id: mid,
      title: title,
      artists: singers.length ? singers.map(function (n) { return { name: n }; }) : [{ name: '未知歌手' }],
      quality: qualityOf(raw),
      vip: vip,
      data: data
    };
    var album = nonEmpty(raw.albumname);
    if (album) song.album = { name: album };
    if (cover) song.coverUrl = cover;
    if (duration > 0) song.durationMs = duration * 1000;
    return song;
  }

  function qualityOf(raw) {
    if (asInt(raw.sizeflac) > 0) return 'flac';
    if (asInt(raw.size320) > 0) return '320k';
    return '128k';
  }

  async function searchSongs(keyword, page, pageSize) {
    var res = await host.net.fetch(SEARCH, {
      query: {
        w: String(keyword || ''), format: 'json', p: String(page), n: String(pageSize),
        cr: '1', t: '0', aggr: '1', lossless: '0', flag_qc: '0'
      },
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      timeout: 15000, cookies: false
    });
    if (!res.ok) throw host.sources.error('network', 'QQ 音乐搜索失败（HTTP ' + res.status + '）');
    var body = await res.json();
    if (!body || typeof body !== 'object') throw host.sources.error('parse', 'QQ 音乐搜索返回格式异常');
    var code = asInt(body.code);
    var data = body.data;
    var songData = data && typeof data === 'object' ? data.song : null;
    if (code !== 0 || !songData || typeof songData !== 'object') {
      throw host.sources.error('search', 'QQ 音乐搜索没返回数据（code ' + (body.code == null ? '未知' : body.code) + '）');
    }
    var list = Array.isArray(songData.list) ? songData.list : [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var song = toSong(list[i]);
      if (song) items.push(song);
    }
    var total = Math.max(asInt(songData.totalnum), items.length);
    return { items: items, total: total, hasMore: items.length >= pageSize };
  }

  function toPlaylist(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var id = asText(raw.dissid || raw.dissid2 || raw.tid || raw.id);
    if (!id) return null;
    var name = plainText(raw.dissname || raw.name || raw.title);
    if (!name) return null;
    var creator = plainText(
      raw.nickname ||
      (raw.creator && (raw.creator.nickname || raw.creator.name)) ||
      raw.creatorName
    );
    var cover = httpsImage(raw.logo || raw.cover || raw.coverUrl);
    var trackCount = asInt(raw.songnum != null ? raw.songnum : raw.trackCount);
    var playCount = asInt(
      raw.listennum != null ? raw.listennum : (raw.playCount != null ? raw.playCount : raw.listen_num)
    );
    var description = plainText(raw.description || raw.desc || raw.subhead || '');
    if (description.length > 300) description = description.slice(0, 300);
    return {
      id: id,
      name: name,
      coverUrl: cover || '',
      creator: creator,
      trackCount: trackCount,
      playCount: playCount,
      description: description,
      data: { dissid: id },
    };
  }

  async function searchPlaylists(keyword, page, pageSize) {
    var kw = asText(keyword);
    if (!kw) return pageOf([], 0, false);
    var p = clampInt(page, 1, 100000, 1);
    var size = clampInt(pageSize, 1, 50, 20);
    var searchid = String(Date.now()) + String(Math.floor(Math.random() * 1e9));
    var data = await callMusicu('music.search.SearchCgiService', 'DoSearchForQQMusicMobile', {
      searchid: searchid,
      query: kw,
      search_type: 3,
      num_per_page: size,
      page_num: p,
      highlight: 0,
      grp: 1,
    }, null);
    var body = data && data.body && typeof data.body === 'object' ? data.body : {};
    var list = Array.isArray(body.item_songlist) ? body.item_songlist : [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var dto = toPlaylist(list[i]);
      if (dto) items.push(dto);
    }
    var offset = (p - 1) * size;
    var total = Math.max(asInt(body.totalnum), offset + items.length);
    if (!total) total = items.length;
    return { items: items, total: total, hasMore: items.length > 0 && (list.length >= size || offset + items.length < total) };
  }

  function mapPublicPlaylistItems(rows) {
    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var raw = rows[i];
      if (!raw || typeof raw !== 'object') continue;
      var row = Object.assign({}, raw);
      row.name = plainText(raw.name != null ? raw.name : (raw.title != null ? raw.title : raw.songname));
      row.title = row.name;
      row.songname = row.name;
      if (Array.isArray(raw.singer)) {
        row.singer = raw.singer.map(function (s) {
          if (s && typeof s === 'object') {
            var copy = Object.assign({}, s);
            copy.name = plainText(s.name);
            return copy;
          }
          return typeof s === 'string' ? plainText(s) : s;
        });
      }
      if (raw.album && typeof raw.album === 'object') {
        var album = Object.assign({}, raw.album);
        album.name = plainText(raw.album.name != null ? raw.album.name : raw.album.title);
        row.album = album;
      }
      var song = songFromPlaylistRow(row);
      if (song) {
        song.title = plainText(song.title);
        if (song.data) song.data.qqSongName = song.title;
        items.push(song);
      }
    }
    return items;
  }

  // 新版歌单广场推荐的歌单 ID 大多数不被旧 CDINFO 接口识别（code=0 但没有 cdlist），
  // 改用 musicu 的 CgiGetDiss 按页读取；disstid 必须传数字，传字符串会报 param error。
  // 返回 null 表示接口明确没有该歌单，交给旧接口兜底。
  async function fetchPublicPlaylistDiss(pid, start, size) {
    var body = {
      comm: {
        ct: 24, cv: 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0
      },
      req_0: {
        module: 'music.srfDissInfo.DissInfo',
        method: 'CgiGetDiss',
        param: {
          disstid: Number(pid), dirid: 0, onlysonglist: 0,
          song_begin: start, song_num: size, tag: 1, userinfo: 0, pic_dpi: 300
        }
      }
    };
    var res;
    try {
      res = await host.net.fetch(MUSICU, {
        method: 'POST',
        headers: { 'User-Agent': UA_BROWSER, 'Referer': 'https://y.qq.com/n/ryqq/playlist/' + pid },
        json: body, timeout: 20000, cookies: false
      });
    } catch (e) {
      throw host.sources.error('network', 'QQ 音乐歌单读取失败：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw host.sources.error('network', 'QQ 音乐歌单读取失败（HTTP ' + res.status + '）');
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!json || typeof json !== 'object') throw host.sources.error('parse', 'QQ 音乐歌单返回格式异常');
    if (intOrNull(json.code) !== 0) throw host.sources.error('network', 'QQ 音乐歌单接口返回失败（' + asText(json.code) + '）');
    var item = json.req_0 && typeof json.req_0 === 'object' ? json.req_0 : null;
    if (!item) throw host.sources.error('parse', 'QQ 音乐歌单返回格式异常');
    var itemCode = intOrNull(item.code);
    if (itemCode !== 0) throw host.sources.error('network', 'QQ 音乐歌单接口返回失败（' + (itemCode == null ? '未知' : itemCode) + '）');
    var data = item.data && typeof item.data === 'object' ? item.data : null;
    var dir = data && data.dirinfo && typeof data.dirinfo === 'object' ? data.dirinfo : null;
    if (!data || intOrNull(data.code) !== 0 || !dir) return null;
    var rows = Array.isArray(data.songlist) ? data.songlist : [];
    var total = asInt(dir.songnum);
    if (!total) total = rows.length;
    return { rows: rows, total: total };
  }

  // 公开歌单取曲：匿名读取歌单详情，不依赖当前登录账号。
  async function getPublicPlaylistTracks(playlist, page, pageSize) {
    var raw = playlist && typeof playlist === 'object' ? playlist : {};
    var pid = raw.id != null
      ? asText(raw.id)
      : (typeof playlist === 'string' || typeof playlist === 'number' ? asText(playlist) : '');
    if (!pid || !/^\d+$/.test(pid)) throw new Error('缺少歌单 id');
    var p = clampInt(page, 1, 100000, 1);
    var size = clampInt(pageSize, 1, 300, 300);
    var start = (p - 1) * size;
    var primary = await fetchPublicPlaylistDiss(pid, start, size);
    if (primary) {
      var primaryItems = mapPublicPlaylistItems(primary.rows);
      return pageOf(primaryItems, primary.total, start + primary.rows.length < primary.total);
    }
    var res = await host.net.fetch(CDINFO, {
      query: {
        disstid: pid, type: '1', json: '1', utf8: '1', onlysong: '0', format: 'json'
      },
      headers: { 'User-Agent': UA, 'Referer': 'https://y.qq.com/n/ryqq/playlist/' + pid },
      timeout: 20000, cookies: false
    });
    if (!res.ok) throw host.sources.error('network', 'QQ 音乐歌单读取失败（HTTP ' + res.status + '）');
    var body = await res.json();
    if (!body || typeof body !== 'object') throw host.sources.error('parse', 'QQ 音乐歌单返回格式异常');
    var code = asInt(body.code);
    var cd = body.cdlist && Array.isArray(body.cdlist) ? body.cdlist[0] : null;
    if (code !== 0 || !cd) {
      throw host.sources.error('not-found', 'QQ 音乐没有找到这个歌单');
    }
    var rows = Array.isArray(cd.songlist) ? cd.songlist : [];
    var total = asInt(cd.songnum);
    if (!total) total = rows.length;
    var slice = rows.slice(start, start + size);
    return pageOf(mapPublicPlaylistItems(slice), total, start + slice.length < total);
  }

  async function fetchVkey(ref, filename, bitrate, format) {
    var session = sessionCache;
    var authenticated = !!(session && session.credential && asText(session.credential.musickey));
    if (authenticated) {
      try {
        var authOut = await fetchVkeyRequest(ref, filename, bitrate, format, session);
        if (authOut) return authOut;
      } catch (e) {
        if (e && e.fatal) throw e;
      }
    }
    return await fetchVkeyRequest(ref, filename, bitrate, format, null);
  }

  async function fetchVkeyRequest(ref, filename, bitrate, format, session) {
    var param = {
      guid: GUID,
      songmid: [ref],
      songtype: [0],
      uin: session ? userIdOf(session.credential) : '0',
      loginflag: 1,
      platform: '20'
    };
    if (filename) param.filename = [filename];
    var comm = { uin: session ? userIdOf(session.credential) : 0, format: 'json', ct: 24, cv: 0 };
    var headers = { 'User-Agent': UA, 'Referer': REFERER };
    if (session) {
      comm.authst = session.credential.musickey;
      comm.qq = userIdOf(session.credential);
      comm.tmeLoginType = intOrNull(session.credential.loginType) || 1;
      headers.Cookie = credentialCookieHeader(session.credential);
    }
    var body = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: param
      },
      comm: comm
    };
    var res = await host.net.fetch(VKEY, {
      method: 'POST',
      headers: headers,
      json: body,
      timeout: 10000, cookies: false
    });
    if (!res.ok) throw new Error('QQ 音乐取流失败（HTTP ' + res.status + '）');
    var raw = await res.json();
    if (!raw || typeof raw !== 'object') throw new Error('QQ 音乐取流返回格式异常');
    var data = raw.req_0 && typeof raw.req_0 === 'object' ? raw.req_0.data : null;
    var infos = data && typeof data === 'object' ? data.midurlinfo : null;
    var info = Array.isArray(infos) && infos.length ? infos[0] : null;
    var purl = info && typeof info === 'object' ? info.purl : null;
    if (typeof purl !== 'string' || !purl) {
      var code = info && typeof info === 'object' ? asInt(info.result) : 0;
      var message;
      if (code === 104003) message = 'QQ 音乐这边要会员，放不了整首';
      else if (code === 101404) message = 'QQ 音乐里这首歌已下架';
      else message = 'QQ 音乐没给直链（' + (code > 0 ? code : '未知') + '）';
      var err = new Error(message);
      err.fatal = (code === 104003 || code === 101404);
      throw err;
    }
    var sip = data && Array.isArray(data.sip) && data.sip.length && typeof data.sip[0] === 'string'
      ? data.sip[0] : 'http://aqqmusic.tc.qq.com/';
    var url = (sip + purl).replace(/^http:\/\//i, 'https://');
    return {
      url: url,
      format: format || 'm4a',
      bitrate: bitrate || null,
      headers: { 'User-Agent': UA },
      partial: false
    };
  }

  async function getAudioSource(song, preference) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) throw host.sources.error('invalid', '缺少歌曲 id');
    await ensureSession();
    var plans = {
      lossless: [
        { prefix: 'F000', ext: 'flac', label: '无损', bitrate: 999000 },
        { prefix: 'M800', ext: 'mp3', label: '高品', bitrate: 320000 },
        { prefix: 'M500', ext: 'mp3', label: '标准', bitrate: 128000 }
      ],
      high: [
        { prefix: 'M800', ext: 'mp3', label: '高品', bitrate: 320000 },
        { prefix: 'M500', ext: 'mp3', label: '标准', bitrate: 128000 }
      ],
      standard: [
        { prefix: 'M500', ext: 'mp3', label: '标准', bitrate: 128000 }
      ]
    };
    var plan = plans[preference] || plans.high;
    var lastFailure = null;
    for (var i = 0; i < plan.length; i++) {
      var quality = plan[i];
      try {
        return await fetchVkey(ref, quality.prefix + ref + ref + '.' + quality.ext, quality.bitrate, quality.ext);
      } catch (e) {
        lastFailure = e;
        if (e && e.fatal) throw host.sources.error('no-stream', String(e.message || e));
      }
    }
    try {
      return await fetchVkey(ref, null, null, null);
    } catch (e) {
      throw host.sources.error('no-stream', String((lastFailure && lastFailure.message) || (e && e.message) || 'QQ 音乐取流失败'));
    }
  }

  // QRC 歌词解密：QQ 音乐私有的类 DES 分组密码（并非标准 DES / 3DES），
  // 解密顺序为两把 Decode 密钥夹一把 Encode 密钥，再做 zlib 解压。
  // 算法移植自 qrc-decoder（MIT，apoint123）与 smart-lyric（ISC）的公开实现，
  // 改写为纯 Uint8Array + 宿主 codec，不依赖 Node Buffer / zlib，来源见 docs/OPEN_SOURCE_REFERENCES.md。
  var decryptQrc = (function () {
    var DES_TRANSFORM = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
    var DES_ROTATIONS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
    var DES_PERMUTED = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
    var DES_INITIAL = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
    var DES_FINAL = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
    var DES_PBOX = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
    var DES_EXPANSION = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
    var DES_SBOX = [0x0E,0x00,0x04,0x0F,0x0D,0x07,0x01,0x04,0x02,0x0E,0x0F,0x02,0x0B,0x0D,0x08,0x01,0x03,0x0A,0x0A,0x06,0x06,0x0C,0x0C,0x0B,0x05,0x09,0x09,0x05,0x00,0x03,0x07,0x08,0x04,0x0F,0x01,0x0C,0x0E,0x08,0x08,0x02,0x0D,0x04,0x06,0x09,0x02,0x01,0x0B,0x07,0x0F,0x05,0x0C,0x0B,0x09,0x03,0x07,0x0E,0x03,0x0A,0x0A,0x00,0x05,0x06,0x00,0x0D,0x0F,0x03,0x01,0x0D,0x08,0x04,0x0E,0x07,0x06,0x0F,0x0B,0x02,0x03,0x08,0x04,0x0F,0x09,0x0C,0x07,0x00,0x02,0x01,0x0D,0x0A,0x0C,0x06,0x00,0x09,0x05,0x0B,0x0A,0x05,0x00,0x0D,0x0E,0x08,0x07,0x0A,0x0B,0x01,0x0A,0x03,0x04,0x0F,0x0D,0x04,0x01,0x02,0x05,0x0B,0x08,0x06,0x0C,0x07,0x06,0x0C,0x09,0x00,0x03,0x05,0x02,0x0E,0x0F,0x09,0x0A,0x0D,0x00,0x07,0x09,0x00,0x0E,0x09,0x06,0x03,0x03,0x04,0x0F,0x06,0x05,0x0A,0x01,0x02,0x0D,0x08,0x0C,0x05,0x07,0x0E,0x0B,0x0C,0x04,0x0B,0x02,0x0F,0x08,0x01,0x0D,0x01,0x06,0x0A,0x04,0x0D,0x09,0x00,0x08,0x06,0x0F,0x09,0x03,0x08,0x00,0x07,0x0B,0x04,0x01,0x0F,0x02,0x0E,0x0C,0x03,0x05,0x0B,0x0A,0x05,0x0E,0x02,0x07,0x0C,0x07,0x0D,0x0D,0x08,0x0E,0x0B,0x03,0x05,0x00,0x06,0x06,0x0F,0x09,0x00,0x0A,0x03,0x01,0x04,0x02,0x07,0x08,0x02,0x05,0x0C,0x0B,0x01,0x0C,0x0A,0x04,0x0E,0x0F,0x09,0x0A,0x03,0x06,0x0F,0x09,0x00,0x00,0x06,0x0C,0x0A,0x0B,0x0A,0x07,0x0D,0x0D,0x08,0x0F,0x09,0x01,0x04,0x03,0x05,0x0E,0x0B,0x05,0x0C,0x02,0x07,0x08,0x02,0x04,0x0E,0x02,0x0E,0x0C,0x0B,0x04,0x02,0x01,0x0C,0x07,0x04,0x0A,0x07,0x0B,0x0D,0x06,0x01,0x08,0x05,0x05,0x00,0x03,0x0F,0x0F,0x0A,0x0D,0x03,0x00,0x09,0x0E,0x08,0x09,0x06,0x04,0x0B,0x02,0x08,0x01,0x0C,0x0B,0x07,0x0A,0x01,0x0D,0x0E,0x07,0x02,0x08,0x0D,0x0F,0x06,0x09,0x0F,0x0C,0x00,0x05,0x09,0x06,0x0A,0x03,0x04,0x00,0x05,0x0E,0x03,0x0C,0x0A,0x01,0x0F,0x0A,0x04,0x0F,0x02,0x09,0x07,0x02,0x0C,0x06,0x09,0x08,0x05,0x00,0x06,0x0D,0x01,0x03,0x0D,0x04,0x0E,0x0E,0x00,0x07,0x0B,0x05,0x03,0x0B,0x08,0x09,0x04,0x0E,0x03,0x0F,0x02,0x05,0x0C,0x02,0x09,0x08,0x05,0x0C,0x0F,0x03,0x0A,0x07,0x0B,0x00,0x0E,0x04,0x01,0x0A,0x07,0x01,0x06,0x0D,0x00,0x0B,0x08,0x06,0x0D,0x04,0x0D,0x0B,0x00,0x02,0x0B,0x0E,0x07,0x0F,0x04,0x00,0x09,0x08,0x01,0x0D,0x0A,0x03,0x0E,0x0C,0x03,0x09,0x05,0x07,0x0C,0x05,0x02,0x0A,0x0F,0x06,0x08,0x01,0x06,0x01,0x06,0x04,0x0B,0x0B,0x0D,0x0D,0x08,0x0C,0x01,0x03,0x04,0x07,0x0A,0x0E,0x07,0x0A,0x09,0x0F,0x05,0x06,0x00,0x08,0x0F,0x00,0x0E,0x05,0x02,0x09,0x03,0x02,0x0C,0x0D,0x01,0x02,0x0F,0x08,0x0D,0x04,0x08,0x06,0x0A,0x0F,0x03,0x0B,0x07,0x01,0x04,0x0A,0x0C,0x09,0x05,0x03,0x06,0x0E,0x0B,0x05,0x00,0x00,0x0E,0x0C,0x09,0x07,0x02,0x07,0x02,0x0B,0x01,0x04,0x0E,0x01,0x07,0x09,0x04,0x0C,0x0A,0x0E,0x08,0x02,0x0D,0x00,0x0F,0x06,0x0C,0x0A,0x09,0x0D,0x00,0x0F,0x03,0x03,0x05,0x05,0x06,0x08,0x0B];
    function BITOF(n) { return (1 << n) >>> 0; }
    var DES_BITMAP = [];
    for (var i = 0; i < 64; i++) DES_BITMAP.push(BITOF(31 - (i % 32)));
    var DES_ROTATION_MASK = [0, 0x80000000, 0xc0000000];
    var subKeys = [];
    var tempKey = { low: 0, high: 0 };
    function uint32(v) { return v >>> 0; }
    function createSubKey(index) {
      var sub = subKeys[index], rcnt = DES_ROTATIONS[index];
      var v6 = tempKey.low & DES_ROTATION_MASK[rcnt];
      var v7 = tempKey.high & DES_ROTATION_MASK[rcnt];
      if (rcnt == 1) { v6 = v6 >>> 27; v7 = v7 >>> 27; } else { v6 = v6 >>> 26; v7 = v7 >>> 26; }
      tempKey.low = uint32(tempKey.low << rcnt) & 0xFFFFFFFF;
      tempKey.high = uint32(tempKey.high << rcnt) & 0xFFFFFFFF;
      tempKey.low = uint32(tempKey.low | uint32(v6 & 0xFFFFFFF0));
      tempKey.high = uint32(tempKey.high | uint32(v7 & 0xFFFFFFF0));
      for (var i = 0; i < 48; ++i) {
        var v10 = DES_PERMUTED[i];
        if (i >= 24) { if (DES_BITMAP[v10 - 29 + 1] & tempKey.high) sub.high = uint32(sub.high | DES_BITMAP[i - 24]); }
        else if (tempKey.low & DES_BITMAP[v10 - 1]) sub.low = uint32(sub.low | DES_BITMAP[i]);
      }
    }
    function readU32LE(b, o) { return uint32(b[o] | (b[o+1] << 8) | (b[o+2] << 16) | (b[o+3] << 24)); }
    function writeU32LE(b, o, v) { b[o]=v&255; b[o+1]=(v>>>8)&255; b[o+2]=(v>>>16)&255; b[o+3]=(v>>>24)&255; }
    function makeFirstKey(key) {
      var first = { low: readU32LE(key,0), high: readU32LE(key,4) };
      tempKey.high = tempKey.low = 0;
      if (!subKeys.length) for (var i = 0; i < 16; ++i) subKeys.push({ low: 0, high: 0 });
      else for (var i = 0; i < 16; ++i) { subKeys[i].low = 0; subKeys[i].high = 0; }
      for (var i = 0; i < 28; ++i) {
        var item = DES_TRANSFORM[i];
        var got = (item <= 32 ? first.low : first.high) & DES_BITMAP[item - 1];
        if (got) tempKey.low = uint32(tempKey.low | DES_BITMAP[i]);
        item = DES_TRANSFORM[i + 28];
        got = (item <= 32 ? first.low : first.high) & DES_BITMAP[item - 1];
        if (got) tempKey.high = uint32(tempKey.high | DES_BITMAP[i]);
      }
      for (var i = 0; i < 16; ++i) createSubKey(i);
    }
    function makeData(data, subKey) {
      var low = 0, high = 0;
      var tempHigh = data.high;
      for (var i = 0; i < 48; ++i) {
        var mask = DES_BITMAP[DES_EXPANSION[i] - 1];
        if (i >= 24) { if (mask & tempHigh) high = uint32(high | DES_BITMAP[i - 24]); }
        else if (mask & tempHigh) low = uint32(low | DES_BITMAP[i]);
      }
      low = uint32(low ^ subKey.low); high = uint32(high ^ subKey.high);
      var buffer = [(low >>> 26) & 0x3F, (low >>> 20) & 0x3F, (low >>> 14) & 0x3f, (low >>> 8) & 0x3f, (high >>> 26) & 0x3F, (high >>> 20) & 0x3F, (high >>> 14) & 0x3f, (high >>> 8) & 0x3f];
      data.high = 0;
      var byteIndex = 0;
      for (var i = 0; i < 448; i += 64, ++byteIndex) data.high = uint32(data.high | DES_SBOX[buffer[byteIndex] + i]) * 16;
      data.high = uint32(data.high | DES_SBOX[64 * byteIndex + buffer[byteIndex]]);
      var tmp = 0;
      for (var i = 0; i < 32; ++i) if (data.high & DES_BITMAP[DES_PBOX[i] - 1]) tmp = uint32(tmp | DES_BITMAP[i]);
      data.high = uint32(tmp ^ data.low); data.low = tempHigh;
    }
    function handleData(type, data) {
      var low = 0, high = 0;
      for (var i = 0; i < 64; ++i) {
        var v5 = DES_INITIAL[i];
        var mask = (v5 <= 32 ? DES_BITMAP[v5 - 1] & data.low : DES_BITMAP[v5 - 1] & data.high);
        if (i >= 32) { if (mask) high = uint32(high | DES_BITMAP[i]); }
        else if (mask) low = uint32(low | DES_BITMAP[i]);
      }
      data.low = low; data.high = high;
      if (type === 0) for (var i = 0; i < 16; ++i) makeData(data, subKeys[i]);
      if (type === 1) for (var i = 15; i >= 0; --i) makeData(data, subKeys[i]);
      var tmp = data.low; data.low = data.high; data.high = tmp;
      low = 0; high = 0;
      for (var i = 0; i < 64; ++i) {
        var v5 = DES_FINAL[i];
        var mask = (v5 <= 32 ? DES_BITMAP[v5 - 1] & data.low : data.high & DES_BITMAP[v5 - 1]);
        if (i >= 32) { if (mask) high = uint32(high | DES_BITMAP[i]); }
        else if (mask) low = uint32(low | DES_BITMAP[i]);
      }
      data.low = low; data.high = high;
    }
    function des(src, key, type) {
      makeFirstKey(key);
      for (var i = 0; i < src.byteLength; i += 8) {
        var data = { low: readU32LE(src, i), high: readU32LE(src, i + 4) };
        handleData(type, data);
        writeU32LE(src, i, data.low); writeU32LE(src, i + 4, data.high);
      }
    }
    function keyBytes(s) { var b = new Uint8Array(8); for (var i=0;i<8;i++) b[i]=s.charCodeAt(i); return b; }
    var K1=keyBytes('!@#)(NHL'), K2=keyBytes('123ZXC!@'), K3=keyBytes('!@#)(*$%');
    return async function decryptQrc(hex) {
      var clean = String(hex || '').replace(/\s+/g, '');
      var bytes = await host.codec.hex.decode(clean);
      if (!bytes || bytes.byteLength === 0 || bytes.byteLength % 8 !== 0) {
        throw new Error('QRC 密文长度异常');
      }
      des(bytes, K1, 1);
      des(bytes, K2, 0);
      des(bytes, K3, 1);
      var inflated = await host.codec.zlib.decompress(bytes);
      return host.codec.utf8.decode(inflated);
    };
  })();

  function decodeXmlEntities(text) {
    return String(text)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
        return String.fromCodePoint(parseInt(hex, 16));
      })
      .replace(/&#(\d+);/g, function (_, dec) {
        return String.fromCodePoint(parseInt(dec, 10));
      })
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function extractQrcText(xml) {
    if (typeof xml !== 'string' || !xml.trim()) return null;
    var raw = '';
    var doubleQuoted = /LyricContent="([\s\S]*?)"/.exec(xml);
    if (doubleQuoted) raw = doubleQuoted[1];
    else {
      var singleQuoted = /LyricContent='([\s\S]*?)'/.exec(xml);
      if (singleQuoted) raw = singleQuoted[1];
    }
    if (!raw && /^\s*\[\d+,\d+\]/.test(xml)) raw = xml;
    if (!raw) return null;
    var text = decodeXmlEntities(raw).replace(/^\uFEFF/, '');
    return text.trim() ? text : null;
  }

  async function fetchQrcLyric(songId) {
    var res;
    try {
      res = await host.net.fetch(MUSICU + '?pcachetime=1675229492', {
        method: 'POST',
        headers: { 'User-Agent': UA_BROWSER, 'Content-Type': 'application/json', 'Referer': REFERER },
        json: {
          'music.musichallSong.PlayLyricInfo.GetPlayLyricInfo': {
            method: 'GetPlayLyricInfo',
            module: 'music.musichallSong.PlayLyricInfo',
            param: { crypt: 0, qrc: 1, songID: songId }
          }
        },
        timeout: 12000,
        cookies: false
      });
    } catch (e) {
      return null;
    }
    if (!res || !res.ok) return null;
    var body;
    try {
      body = await res.json();
    } catch (e) {
      return null;
    }
    var info = body && body['music.musichallSong.PlayLyricInfo.GetPlayLyricInfo'];
    if (!info || asInt(info.code) !== 0) return null;
    var data = info.data || {};
    var hex = typeof data.lyric === 'string' ? data.lyric : '';
    if (!hex.trim()) return null;
    var xml;
    try {
      xml = await decryptQrc(hex);
    } catch (e) {
      return null;
    }
    return extractQrcText(xml);
  }

  async function getLyrics(song) {
    var ref = String((song && song.id) || '').trim();
    var songId = asInt(song && song.data && song.data.qqSongId);
    if (songId > 0) {
      var qrcText = await fetchQrcLyric(songId);
      if (qrcText) return { raw: qrcText, format: 'qrc' };
    }
    if (!ref) return null;
    var res = await host.net.fetch(LYRIC, {
      query: {
        songmid: ref, pcachetime: String(Date.now()), g_tk: '5381', loginUin: '0',
        hostUin: '0', format: 'json', inCharset: 'utf8', outCharset: 'utf-8',
        notice: '0', platform: 'yqq.json', needNewCode: '0'
      },
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      timeout: 15000, cookies: false
    });
    if (!res.ok) throw host.sources.error('network', 'QQ 音乐歌词失败（HTTP ' + res.status + '）');
    var body = await res.json();
    if (!body || typeof body !== 'object') throw host.sources.error('parse', 'QQ 音乐歌词返回格式异常');
    var lyric = body.lyric;
    if (typeof lyric !== 'string' || !lyric) return null;
    var text;
    try {
      var bytes = await host.codec.base64.decode(lyric.replace(/\s+/g, ''));
      text = (await host.codec.utf8.decode(bytes)).replace(/^\uFEFF/, '');
    } catch (e) {
      throw host.sources.error('lyrics', 'QQ 音乐歌词解码失败');
    }
    if (!text.trim()) return null;
    return { raw: text, format: 'lrc' };
  }

  // ---------- 歌曲评论 ----------

  var COMMENT_MAX_LENGTH = 140;

  function commentInvalidError(message) {
    return host.sources.error('invalid-argument', message);
  }

  function commentTextLength(text) {
    var count = 0;
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
        var next = text.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) i++;
      }
      count++;
    }
    return count;
  }

  function normalizeCommentContent(raw) {
    var text = typeof raw === 'string' ? raw : '';
    text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) throw commentInvalidError('评论内容不能为空');
    if (commentTextLength(text) > COMMENT_MAX_LENGTH) {
      throw commentInvalidError('评论内容最多 ' + COMMENT_MAX_LENGTH + ' 个字');
    }
    return text;
  }

  function commentNonNegInt(value) {
    var n = intOrNull(value);
    return n != null && n >= 0 ? n : null;
  }

  function commentFlag(value) {
    return value === true || value === 1 || value === '1';
  }

  async function qqCommentSongId(song, session) {
    if (!song || typeof song !== 'object') {
      throw host.sources.error('plugin-error', '歌曲信息不完整');
    }
    var d = song.data && typeof song.data === 'object' ? song.data : {};
    var id = asInt(d.qqSongId);
    if (id > 0) return id;
    var resolved = await ensureQqSong(song, session || null);
    if (resolved && resolved.id > 0) return resolved.id;
    throw host.sources.error('plugin-error', '暂时找不到这首歌的评论');
  }

  async function qqCommentReadCall(moduleName, method, param, session) {
    var credential = session && session.credential ? session.credential : null;
    try {
      return await callMusicu(moduleName, method, param, credential, null, 15000);
    } catch (e) {
      if (credential && isCredentialRejected(e)) {
        return await callMusicu(moduleName, method, param, null, null, 15000);
      }
      var code = e ? intOrNull(e.qqCode) : null;
      if (code === 1000) throw authRequired(code, e.qqGlobal);
      throw e;
    }
  }

  async function qqCommentCount(songId) {
    try {
      var data = await callMusicu('music.globalComment.CommentCountSrv', 'GetCmCount', {
        request: { biz_id: String(songId), biz_type: 1, biz_sub_type: 2 }
      }, null, null, 12000);
      var response = data && typeof data === 'object' ? data.response : null;
      var count = response ? commentNonNegInt(response.count) : null;
      return count;
    } catch (e) {
      return null;
    }
  }

  function qqCommentDto(item, session) {
    if (!item || typeof item !== 'object') return null;
    var id = asText(item.CmId);
    var content = asText(item.Content);
    if (!id || !content) return null;
    var avatar = asText(item.Avatar);
    if (avatar.indexOf('http://') === 0) avatar = 'https://' + avatar.substring(7);
    var pubTime = intOrNull(item.PubTime);
    var dto = {
      id: id,
      content: content,
      user: {
        id: asText(item.EncryptUin),
        nickname: asText(item.Nick),
        avatarUrl: avatar
      },
      createdAtMs: pubTime != null && pubTime > 0
        ? (pubTime > 100000000000 ? pubTime : pubTime * 1000)
        : 0,
      canDelete: false
    };
    var likedCount = commentNonNegInt(item.PraiseNum);
    if (likedCount != null) dto.likedCount = likedCount;
    if (item.IsPraised != null) dto.liked = commentFlag(item.IsPraised);
    var replyCount = commentNonNegInt(item.ReplyCnt);
    if (replyCount != null) dto.replyCount = replyCount;
    if (session && commentFlag(item.IsSelf)) dto.canDelete = true;
    return dto;
  }

  function parseCommentCursor(cursor) {
    var text = asText(cursor);
    if (!text) return { page: 0, last: '' };
    var idx = text.indexOf('|');
    if (idx <= 0) return { page: 0, last: '' };
    var page = asInt(text.substring(0, idx));
    return {
      page: page > 0 ? page : 0,
      last: text.substring(idx + 1)
    };
  }

  // 楼中楼热评游标：QQ 的 LastRankScore 在点赞数并列（尤其 0 赞）时无法单独翻页，
  // 必须同时带上最后一条的 LastCommentSeqNo 作为同一排序内的稳定游标。
  function parseReplyCursor(cursor) {
    var text = asText(cursor);
    if (!text) return { score: '', seq: '' };
    var idx = text.indexOf('|');
    if (idx <= 0) return { score: '', seq: '' };
    return {
      score: text.substring(0, idx),
      seq: text.substring(idx + 1)
    };
  }

  function qqReplyDto(item, session) {
    var dto = qqCommentDto(item, session);
    if (!dto) return null;
    var refs = Array.isArray(item.RepliedComments) ? item.RepliedComments : [];
    for (var i = 0; i < refs.length; i++) {
      var ref = refs[i];
      if (!ref || typeof ref !== 'object') continue;
      var refId = asText(ref.CmId);
      var refNick = asText(ref.Nick);
      var refContent = asText(ref.Content);
      if (!refId && !refNick && !refContent) continue;
      dto.replyTo = {
        commentId: refId,
        nickname: refNick,
        content: refContent
      };
      break;
    }
    return dto;
  }

  async function getComments(song, sort, cursor, limit) {
    var pageSize = Math.max(1, Math.min(50, asInt(limit) || 20));
    var parsedCursor = parseCommentCursor(cursor);
    var page = parsedCursor.page;
    var session = await ensureSession();
    var songId = await qqCommentSongId(song, session);
    var isHot = sort !== 'latest';
    var method = isHot ? 'GetHotCommentList' : 'GetNewCommentList';
    var param = isHot
      ? {
        BizType: 1,
        BizId: String(songId),
        LastCommentSeqNo: parsedCursor.last,
        PageSize: pageSize,
        PageNum: page,
        HotType: 1,
        WithAirborne: 0,
        PicEnable: 1
      }
      : {
        PageSize: pageSize,
        PageNum: page,
        HashTagID: '',
        BizType: 1,
        PicEnable: 1,
        LastCommentSeqNo: parsedCursor.last,
        SelfSeeEnable: 1,
        BizId: String(songId),
        AudioEnable: 1
      };
    var countPromise = page === 0 ? qqCommentCount(songId) : Promise.resolve(null);
    var data = await qqCommentReadCall('music.globalComment.CommentRead', method, param, session);
    var list = data && typeof data === 'object' ? data.CommentList : null;
    if (!list || typeof list !== 'object') {
      throw host.sources.error('plugin-error', '加载评论失败：返回格式异常');
    }
    var rawList = Array.isArray(list.Comments) ? list.Comments : [];
    var items = [];
    var lastSeq = '';
    for (var i = 0; i < rawList.length; i++) {
      var raw = rawList[i];
      if (raw && typeof raw === 'object') {
        var seq = asText(raw.SeqNo);
        if (seq) lastSeq = seq;
      }
      var dto = qqCommentDto(raw, session);
      if (dto) items.push(dto);
    }
    var hasMoreFlag = commentFlag(list.HasMore);
    var nextCursor = hasMoreFlag && lastSeq && rawList.length > 0
      ? String(page + 1) + '|' + lastSeq
      : '';
    var hasMore = nextCursor.length > 0;
    var listTotal = commentNonNegInt(list.Total);
    var total = null;
    if (page === 0) {
      var counted = await countPromise;
      total = counted != null ? counted : listTotal;
    }
    return {
      items: items,
      nextCursor: nextCursor,
      hasMore: hasMore,
      total: total
    };
  }

  async function getReplies(song, commentId, cursor, limit) {
    var rootId = asText(commentId);
    if (!rootId) throw commentInvalidError('回复目标不存在，请刷新评论后再试');
    // QQ 楼中楼单页上限实测为 20，超过会被网关以 10000 拒绝。
    var pageSize = Math.max(1, Math.min(20, asInt(limit) || 10));
    var parsedCursor = parseReplyCursor(cursor);
    var session = await ensureSession();
    var param = {
      RootCmId: rootId,
      LastCommentSeqNo: parsedCursor.seq,
      PageSize: pageSize,
      LastRankScore: parsedCursor.score,
      RankType: 1,
      PicEnable: 1
    };
    var data = await qqCommentReadCall('music.globalComment.CommentRead', 'GetReplyCommentList', param, session);
    var list = data && typeof data === 'object' ? data.CommentList : null;
    if (!list || typeof list !== 'object') {
      throw host.sources.error('plugin-error', '加载回复失败：返回格式异常');
    }
    var rawList = Array.isArray(list.Comments) ? list.Comments : [];
    var items = [];
    var lastScore = '';
    var lastSeq = '';
    for (var i = 0; i < rawList.length; i++) {
      var raw = rawList[i];
      if (raw && typeof raw === 'object') {
        var score = asText(raw.RankScore);
        if (!score) score = asText(raw.PraiseNum);
        if (score) lastScore = score;
        var seq = asText(raw.SeqNo);
        if (seq) lastSeq = seq;
      }
      var dto = qqReplyDto(raw, session);
      if (dto) items.push(dto);
    }
    var hasMoreFlag = commentFlag(list.HasMore);
    var nextCursor = hasMoreFlag && lastScore && lastSeq && rawList.length > 0
      ? lastScore + '|' + lastSeq
      : '';
    if (nextCursor === asText(cursor)) nextCursor = '';
    var hasMore = nextCursor.length > 0;
    var listTotal = commentNonNegInt(list.Total);
    var hasCursor = parsedCursor.score.length > 0;
    return {
      items: items,
      nextCursor: nextCursor,
      hasMore: hasMore,
      total: !hasCursor ? listTotal : null
    };
  }

  async function postComment(song, content) {
    var text = normalizeCommentContent(content);
    var session = await requireSession();
    var songId = await qqCommentSongId(song, session);
    var data = await callMusicu('music.globalComment.CommentWriteServer', 'AddComment', {
      Content: text,
      BizType: 1,
      BizId: String(songId)
    }, session.credential, null, 15000);
    var subCode = data && typeof data === 'object' ? intOrNull(data.SubCode) : null;
    if (subCode != null && subCode !== 0) {
      var msg = data && typeof data === 'object' ? asText(data.Msg) : '';
      throw host.sources.error('plugin-error', '发表评论失败' + (msg ? '：' + msg : '（' + subCode + '）'));
    }
    return { comment: null };
  }

  async function deleteComment(song, commentId) {
    var cmId = asText(commentId);
    if (!cmId) throw commentInvalidError('评论不存在');
    var session = await requireSession();
    var data = await callMusicu('music.globalComment.CommentWriteServer', 'DelComment', {
      CommentId: cmId
    }, session.credential, null, 15000);
    var subCode = data && typeof data === 'object' ? intOrNull(data.SubCode) : null;
    if (subCode != null && subCode !== 0) {
      var msg = data && typeof data === 'object' ? asText(data.Msg) : '';
      throw host.sources.error('plugin-error', '删除评论失败' + (msg ? '：' + msg : '（' + subCode + '）'));
    }
    return { deleted: true };
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'search@1': {
        searchSongs: searchSongs,
        searchPlaylists: searchPlaylists,
        getPlaylistTracks: getPublicPlaylistTracks
      },
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: false,
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      },
      'lyrics@1': { getLyrics: getLyrics },
      'auth@1': {
        getLoginMethods: getLoginMethods,
        sendSmsCode: sendSmsCode,
        smsLogin: smsLogin,
        createQrLogin: createQrLogin,
        pollQrLogin: pollQrLogin,
        cancelLogin: cancelLogin,
        refreshSession: refreshSession,
        restoreSession: restoreSession,
        logout: logout
      },
      'library@1': {
        getUserPlaylists: getUserPlaylists,
        getPlaylistTracks: getPlaylistTracks,
        getLikedSongs: getLikedSongs
      },
      'recommendations@1': {
        getDailySongs: getDailySongs,
        getFmChannels: getFmChannels,
        getRecommendationEntries: getRecommendationEntries,
        getFmOptions: getFmOptions,
        getFmTracks: getFmTracks,
        reportFmFeedback: reportFmFeedback,
        getRecommendedPlaylists: getRecommendedPlaylists
      },
      'comments@1': {
        getComments: getComments,
        getReplies: getReplies,
        postComment: postComment,
        deleteComment: deleteComment
      },
      'mutations@1': {
        likeSong: likeSong,
        getDislikes: getDislikes,
        editDislikes: editDislikes,
        addSongToPlaylist: addSongToPlaylist,
        removeSongFromPlaylist: removeSongFromPlaylist,
        createPlaylist: createPlaylist,
        deletePlaylist: deletePlaylist
      }
    }
  });
};
