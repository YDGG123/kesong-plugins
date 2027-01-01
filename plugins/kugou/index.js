'use strict';

// 可颂官方插件：酷狗音乐（搜索歌曲与歌单 / 公开歌单 / 取流 / 歌词 / 账号资料库 / 每日推荐与私人 FM / 云端写入）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'kugou';
  var APP_ID = 3116;
  var CLIENT_VER = 11440;
  var CONCEPT_VER = 11621;
  var ANDROID_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
  var UA_ANDROID = 'Android16-1070-11440-130-0-LOGIN-wifi';
  var UA_CONCEPT = 'Android16-1070-11621-130-0-mobileCallProtocol-wifi';
  var UA_PLAY = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
  var GW = 'https://gateway.kugou.com';
  var SEARCH = 'https://complexsearch.kugou.com/v2/search/song';
  var SPECIAL_SEARCH = 'https://complexsearch.kugou.com/v1/search/special';
  var TRACKER = 'https://trackercdn.kugou.com/i/v2/';
  var SONG_INFO = 'https://m.kugou.com/app/i/getSongInfo.php';
  var LYRIC_SEARCH = 'https://krcs.kugou.com/search';
  var LYRIC_DOWNLOAD = 'https://lyrics.kugou.com/download';
  var REGISTER_DEV = 'https://userservice.kugou.com/risk/v3/r_register_dev';
  var SRC_APP_ID = 2919;
  var CONCEPT_APP_ID = 3116;
  var CONCEPT_CLIENT_VER = 11440;
  var WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
  var UA_WEB = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
  var LOGIN_USER_HOST = 'https://login-user.kugou.com';
  var VERIFY_SERVICE_HOST = 'https://verifyservice.kugou.com';
  var UA_DISCOVERY = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
  var RSA_LITE_MODULUS = 'C40A2D0DA76511F3BB1CC2BBD3AFBD8BEA83B4D6B05B6C13EB8920C53F1AF7679B32BA0D0EDB843240EF1B836EFED3EE240734C14C1399FD6594D16AF22F52525D14D72E0155C6DCC8638D4F7BB94F3A0B1F4C29F991972F2A160A25EB0A9E724336BE7F69BBD319FFAB1C6DD8470B021DC434F3FABA89F4A2A01B33BDBDD08B';
  var KRC_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];
  var TRACKER_KEY_SALT = '185672dd44712f60bb1736df5a377e82';
  var ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  var deviceCache = null;
  var sessionCache = null;
  var curFmMark = '';

  // ---------- 基础工具 ----------

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  function asNum(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    var n = parseFloat(String(v == null ? '' : v));
    return isNaN(n) ? 0 : n;
  }

  function asText(v) {
    return String(v == null ? '' : v).trim();
  }

  function plainText(v) {
    return asText(v)
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function firstText(list) {
    for (var i = 0; i < list.length; i++) {
      var t = asText(list[i]);
      if (t) return t;
    }
    return '';
  }

  function firstPositiveInt(list) {
    for (var i = 0; i < list.length; i++) {
      var raw = list[i];
      if (typeof raw === 'number' && raw > 0) return Math.trunc(raw);
      if (typeof raw === 'string') {
        var parsed = parseInt(raw.trim(), 10);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
    }
    return 0;
  }

  function unixNow() {
    return Math.floor(Date.now() / 1000);
  }

  // 酷狗官方 RSA/ECB/NoPadding 约定：明文 UTF-8 字节后补零到模数长度（右补零），输出大写 hex。
  // 不能用宿主 crypto.rsa.encrypt 的 none（标准大端左补零），否则服务端解出乱码并报 20006。
  async function rsaKugouProof(value) {
    var raw = JSON.stringify(value);
    var bytes = await host.codec.utf8.encode(raw);
    var hex = await host.codec.hex.encode(bytes);
    var kHex = RSA_LITE_MODULUS.length;
    if (hex.length > kHex) throw new Error('RSA 明文超过模数长度');
    var padded = hex + new Array(kHex - hex.length + 1).join('0');
    var m = BigInt('0x' + padded);
    var n = BigInt('0x' + RSA_LITE_MODULUS);
    var e = BigInt(65537);
    var one = BigInt(1);
    var c = one;
    var base = m % n;
    while (e > BigInt(0)) {
      if ((e & one) === one) c = (c * base) % n;
      base = (base * base) % n;
      e = e >> one;
    }
    var out = c.toString(16);
    while (out.length < kHex) out = '0' + out;
    return out.toUpperCase();
  }

  function extend(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined) {
          target[k] = src[k];
        }
      }
    }
    return target;
  }

  function safeUrl(url) {
    if (!url) return '';
    return String(url).replace(/^http:\/\//, 'https://').replace(/\{size\}/g, '480');
  }

  function httpsImage(url) {
    var text = asText(url);
    if (!text) return null;
    var clean = safeUrl(text);
    return /^https?:\/\//.test(clean) ? clean : null;
  }

  function md5Hex(text) {
    return host.crypto.md5(String(text), 'hex');
  }

  function sortedParams(params) {
    var keys = Object.keys(params).sort();
    var out = '';
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var value = params[key];
      var text;
      if (value === null || value === undefined) {
        text = 'null';
      } else if (typeof value === 'object') {
        text = JSON.stringify(value);
      } else {
        text = String(value);
      }
      out += key + '=' + text;
    }
    return out;
  }

  async function signSorted(salt, params, body) {
    return await md5Hex(salt + sortedParams(params) + (body || '') + salt);
  }

  async function androidSign(params, salt) {
    return await md5Hex(salt + sortedParams(params) + salt);
  }

  function validHash(raw) {
    if (typeof raw !== 'string') return null;
    var value = raw.trim();
    if (value.length < 16 || value.replace(/0/g, '') === '') return null;
    return value.toLowerCase();
  }

  function stripExt(text) {
    return String(text || '').replace(/\.(mp3|flac|m4a|aac|wav|ape|ogg)$/i, '').trim();
  }

  function splitTitle(raw, singer) {
    var text = String(raw || '').trim();
    var parts = text.split(/\s+[-–—]\s+/);
    if (parts.length < 2) return [text, ''];
    var left = parts[0].trim();
    var right = parts.slice(1).join(' - ').trim();
    var name = String(singer || '').trim();
    if (!name) return [right, left];
    var singers = name.split(/[、/ ,&]/).map(function (e) { return e.trim(); }).filter(function (e) { return !!e; });
    function contains(list, target) {
      for (var i = 0; i < list.length; i++) {
        if (target === list[i] || target.indexOf(list[i]) >= 0) return true;
      }
      return false;
    }
    var leftIsSinger = contains(singers, left);
    var rightIsSinger = contains(singers, right);
    if (leftIsSinger && !rightIsSinger) return [right, left];
    if (rightIsSinger && !leftIsSinger) return [left, right];
    return [right, left];
  }

  function durationToMs(value) {
    var n = asNum(value);
    if (n <= 0) return null;
    return n > 10000 ? Math.round(n) : Math.round(n * 1000);
  }

  function isUnsupportedOgg(ext, url) {
    var clean = asText(ext).toLowerCase();
    if (clean === 'ogg' || clean === 'opus') return true;
    var lower = String(url || '').toLowerCase();
    var path = lower.split('?')[0];
    return /\.ogg$/.test(path) || /\.opus$/.test(path);
  }

  function firstUrl(raw) {
    if (Array.isArray(raw) && raw.length) {
      return typeof raw[0] === 'string' ? raw[0] : null;
    }
    if (typeof raw === 'string') return raw;
    return null;
  }

  async function requestJsonWithMeta(url, opts, what) {
    var res;
    try {
      res = await host.net.fetch(url, opts);
    } catch (e) {
      throw new Error(what + '：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw new Error(what + '失败（HTTP ' + res.status + '）');
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error(what + '返回格式异常');
    }
    return { json: json, res: res };
  }

  async function requestJson(url, opts, what) {
    var meta = await requestJsonWithMeta(url, opts, what);
    return meta.json;
  }

  function responseHeader(res, name) {
    if (!res || !res.headers) return '';
    try {
      if (typeof res.headers.get === 'function') {
        var value = res.headers.get(name);
        if (value != null) return asText(value);
      }
    } catch (e) {}
    var lower = String(name).toLowerCase();
    if (typeof res.headers === 'object') {
      var rawKeys = Object.keys(res.headers);
      for (var i = 0; i < rawKeys.length; i++) {
        if (rawKeys[i].toLowerCase() === lower) return asText(res.headers[rawKeys[i]]);
      }
    }
    return '';
  }

  async function tryJson(url, opts) {
    try {
      return await requestJson(url, opts, '请求');
    } catch (e) {
      return null;
    }
  }

  function isDeadResponse(body) {
    if (!body || typeof body !== 'object') return false;
    var parts = [body.status, body.error, body.errmsg, body.errcode, body.error_code].map(function (v) {
      return String(v == null ? '' : v);
    }).join(' ');
    return /\b2001[78]\b|\b35005\b|token invalid|登录信息失效|登录已失效|请重新登录/i.test(parts);
  }

  // ---------- 设备身份 ----------

  async function randomDeviceString(length) {
    var bytes = await host.crypto.randomBytes(length);
    var out = '';
    for (var i = 0; i < length; i++) {
      out += ALPHABET[bytes[i] % ALPHABET.length];
    }
    return out;
  }

  function saveDevice(next) {
    deviceCache = next;
    try {
      host.storage.set('device.v1', next);
    } catch (e) {}
  }

  async function loadDevice() {
    if (deviceCache) return deviceCache;
    var raw = host.storage.get('device.v1');
    if (raw && typeof raw === 'object' && raw.dfid && raw.mid) {
      deviceCache = { dfid: String(raw.dfid), mid: String(raw.mid), registered: raw.registered === true };
      return deviceCache;
    }
    var dfid = await randomDeviceString(24);
    var mid = await randomDeviceString(32);
    var fresh = { dfid: dfid, mid: mid, registered: false };
    saveDevice(fresh);
    return fresh;
  }

  // ---------- 登录会话 ----------

  async function ensureSession() {
    if (sessionCache) return sessionCache;
    try {
      var raw = await host.secrets.get('session');
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.token && parsed.userid) {
          sessionCache = parsed;
        }
      }
    } catch (e) {}
    return sessionCache;
  }

  async function requireSession() {
    var s = await ensureSession();
    if (!s || !s.token || !s.userid) throw new Error('还没登录酷狗账号');
    return s;
  }

  function restorableSession(credentials) {
    var c = credentials && typeof credentials === 'object' ? credentials : {};
    // 兼容旧会话：有的版本把 {token,userid} 放在 session 字段里。
    if ((!c.token || !c.userid) && c.session && typeof c.session === 'object') {
      c = extend({}, c.session, c);
    }
    var token = asText(c.token);
    var userid = asText(c.userid != null ? c.userid : c.userId);
    if (!token || !userid) throw new Error('酷狗会话缺少 token 或 userid');
    return { raw: c, token: token, userid: userid };
  }

  async function restoreSession(credentials) {
    var parsed = restorableSession(credentials);
    var c = parsed.raw;
    if (asText(c.dfid) && asText(c.mid)) {
      saveDevice({
        dfid: asText(c.dfid),
        mid: asText(c.mid),
        registered: c.registered === true || c.registered === 'true'
      });
    }
    sessionCache = {
      token: parsed.token,
      userid: parsed.userid,
      nickname: asText(c.nickname),
      avatar: asText(c.avatar || c.avatarUrl),
      loginClientVer: c.loginClientVer != null ? asInt(c.loginClientVer) : null,
      vipType: c.vipType != null ? c.vipType : null,
      membershipLabel: asText(c.membershipLabel),
      isMember: typeof c.isMember === 'boolean' ? c.isMember : null,
      expireAtMs: typeof c.expireAtMs === 'number' ? c.expireAtMs : null
    };
    await host.secrets.set('session', JSON.stringify(sessionCache));
    return sessionOut(sessionCache);
  }

  async function logout() {
    sessionCache = null;
    try {
      await host.secrets.remove('session');
    } catch (e) {}
    try {
      host.storage.remove('playauth.v1');
    } catch (e) {}
  }

  // ---------- 短信登录 / 会话续期 / 会员状态 ----------

  var LOGIN_KEY = 'c24f74ca2820225badc01946dba4fdf7';
  var LOGIN_IV = 'adc01946dba4fdf7';
  var LOGIN_T1_KEY = '5e4ef500e9597fe004bd09a46d8add98';
  var LOGIN_T1_IV = '04bd09a46d8add98';
  var LOGIN_T2_KEY = 'fd14b35e3f81af3817a20ae7adae7020';
  var LOGIN_T2_IV = '17a20ae7adae7020';
  var LOGIN_MAC = '02:00:00:00:00:00';
  var LOGIN_GIT = '5f0b7c4';
  // 短信发码、短信登录与会话续期统一走 HTTPS（宿主只允许 HTTPS，不需要放开明文请求）：
// /v8/send_mobile_code 使用 login-user.kugou.com（login.user.kugou.com 的 HTTPS 等价域名）；
// /v7/login_by_verifycode 与 /v5/login_by_token 仅由 loginserviceretry.kugou.com 提供（login-user 会 404）。
// 短信链路对齐酷狗概念版 5.2.2（clientver 11520），旧 11440 发码会被服务端拒绝为 20006。
var LOGIN_SMS_HOST = LOGIN_USER_HOST;
var LOGIN_SERVICE_HOST = 'https://loginserviceretry.kugou.com';
var LOGIN_SMS_CLIENT_VER = 11520;
var UA_LOGIN_SMS = 'Android16-1070-11520-130-0-LOGIN-wifi';

  async function aesHex(data, key, iv) {
    return await host.crypto.aes.encrypt(data, key, { iv: iv, output: 'hex' });
  }

  async function aesDecText(hex, key, iv) {
    var bytes = await host.codec.hex.decode(hex);
    return await host.crypto.aes.decrypt(bytes, key, { iv: iv, output: 'utf8' });
  }

  async function loginSaltKey(dateTimeMs, clientVer) {
    return await host.crypto.md5(APP_ID + ANDROID_SALT + (clientVer || CLIENT_VER) + dateTimeMs);
  }

  async function guidOf(dev) {
    return await host.crypto.md5('kesong-guid-' + dev.mid);
  }

  async function devOf(dev) {
    return String(await host.crypto.md5('kesong-dev-' + dev.mid)).toUpperCase();
  }

  async function liteT1(nowMs) {
    return await aesHex('|' + nowMs, LOGIN_T1_KEY, LOGIN_T1_IV);
  }

  async function liteT2(dev, nowMs) {
    var guid = await guidOf(dev);
    var devId = await devOf(dev);
    var text = guid + '|0f607264fc6318a92b9e13c65db7cd3c|' + LOGIN_MAC + '|' + devId + '|' + nowMs;
    return await aesHex(text, LOGIN_T2_KEY, LOGIN_T2_IV);
  }

  function maskMobile(phone) {
    var digits = asText(phone).replace(/^\+/, '');
    if (digits.length === 11 && /^\d{11}$/.test(digits)) {
      return digits.substring(0, 3) + '*****' + digits.substring(8);
    }
    if (digits.length > 4) {
      return digits.substring(0, 2) + '*****' + digits.substring(digits.length - 1);
    }
    return digits;
  }

  // 与 1.0.2 正式版短信登录保持一致：手机号外层只保留前 2 位和最后 1 位。
  function maskSmsLoginMobile(phone) {
    var digits = asText(phone).replace(/\s+/g, '');
    if (digits.length === 11) {
      return digits.substring(0, 2) + '*****' + digits.substring(10, 11);
    }
    return maskMobile(digits);
  }

  function riskEventId(json, res) {
    var data = json && typeof json === 'object' ? json.data : null;
    var candidates = [
      responseHeader(res, 'ssa-code'),
      responseHeader(res, 'ssa'),
      responseHeader(res, 'ssacode'),
      json && json.ssaCode,
      json && json.ssa_code,
      data && typeof data === 'object' ? data.ssaCode : null,
      data && typeof data === 'object' ? data.ssa_code : null
    ];
    return firstText(candidates);
  }

  async function riskPost(hostName, pathName, bodyObject, extraParams, dev) {
    var clienttime = unixNow();
    var bodyText = JSON.stringify(bodyObject);
    var params = {
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID,
      clientver: CLIENT_VER, clienttime: clienttime
    };
    extend(params, extraParams || {});
    params.signature = await signSorted(ANDROID_SALT, params, bodyText);
    var meta = await requestJsonWithMeta(hostName + pathName, {
      method: 'POST', query: params,
      headers: {
        'User-Agent': UA_DISCOVERY,
        'Content-Type': 'application/json',
        dfid: dev.dfid, mid: dev.mid, clienttime: String(clienttime),
        'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1',
        'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F'
      },
      body: bodyText, timeout: 12000
    }, '安全验证');
    var json = meta.json;
    if (!json || asInt(json.status) !== 1) {
      var code = asInt(json && json.error_code);
      var detail = json && json.data;
      var text = typeof detail === 'string' && detail
        ? detail
        : asText(json && json.msg) || '安全验证请求失败';
      var err = new Error(text + (code ? '（' + code + '）' : ''));
      err.riskErrorCode = code;
      throw err;
    }
    return json;
  }

  async function fetchRiskVerifyInfo(eventId, dev) {
    var json = await riskPost(GW, '/verifyservice/v3/get_verify_info', {
      eventid: eventId, userid: 0, platid: 2, rtype: 1, wasm: 1,
      i: '', sid: '', edt: ''
    }, {}, dev);
    var data = json && typeof json.data === 'object' && json.data ? json.data : {};
    var type = asInt(data.v_type) || 23;
    var txAppId = asText(data.txappid);
    return { type: type, txAppId: txAppId };
  }

  async function submitRiskVerification(eventId, type, verifyCode, dev) {
    var randomKey = (await randomDeviceString(16)).toLowerCase();
    var realKey = await md5Hex(randomKey);
    var plain = type === 32 ? JSON.stringify({ code: verifyCode }) : '{}';
    var encrypted = await host.crypto.aes.encrypt(plain, realKey, {
      iv: realKey.substring(realKey.length - 16), output: 'hex'
    });
    var pk = await rsaKugouProof({ key: randomKey });
    var body = {
      eventid: eventId, userid: 0, platid: 2, v_type: type, wasm: 1,
      i: '', sid: '', edt: '',
      pk: String(pk).toLowerCase(), params: encrypted
    };
    if (type === 32) body.code = verifyCode;
    else body.verifycode = verifyCode;
    await riskPost(VERIFY_SERVICE_HOST, '/v4/verify_user_info', body, { clientver: 11510 }, dev);
  }

  async function completeRiskVerification(eventId, dev) {
    var info = await fetchRiskVerifyInfo(eventId, dev);
    if (info.type === 23 && info.txAppId) {
      if (!host.ui || typeof host.ui.riskVerify !== 'function') {
        throw new Error('酷狗要求人机验证，当前 App 版本不支持，请更新 App 或改用扫码登录');
      }
      var result;
      try {
        result = await host.ui.riskVerify(info.txAppId);
      } catch (e) {
        var reason = e && e.message ? e.message : String(e);
        throw new Error('人机验证未完成：' + reason);
      }
      if (!result) throw new Error('已取消人机验证');
      var ticket = asText(result.ticket);
      var randstr = asText(result.randstr);
      if (!ticket || !randstr) throw new Error('人机验证没有返回有效凭证，请重试');
      var verifyCode = 'KGCodeTX|' + JSON.stringify({
        ticket: ticket, randstr: randstr, txappid: info.txAppId
      });
      await submitRiskVerification(eventId, info.type, verifyCode, dev);
      return;
    }
    if (info.type === 32) {
      throw new Error('酷狗要求短信安全验证，请改用扫码登录或稍后再试');
    }
    throw new Error('酷狗要求的安全验证方式暂不支持（类型 ' + info.type + '），请改用扫码登录');
  }

  async function rotateDevice() {
    var fresh = {
      dfid: await randomDeviceString(24),
      mid: await randomDeviceString(32),
      registered: false
    };
    saveDevice(fresh);
    try {
      return await ensureDeviceRegistered(null);
    } catch (e) {
      return fresh;
    }
  }

  async function postSendSmsCode(phone, dev) {
    var nowMs = Date.now();
    var nowSec = Math.floor(nowMs / 1000);
    var randomKey = (await randomDeviceString(16)).toLowerCase();
    var realKey = await host.crypto.md5(randomKey);
    var encrypted = await host.crypto.aes.encrypt(
      JSON.stringify({ mobile: phone }),
      realKey,
      { iv: realKey.substring(realKey.length - 16), output: 'hex' }
    );
    var pk = await rsaKugouProof({ clienttime_ms: nowMs, key: randomKey });
    var body = {
      plat: '1', businessid: 5, clienttime_ms: nowMs,
      pk: String(pk).toUpperCase(), mobile: maskMobile(phone), params: encrypted
    };
    var bodyText = JSON.stringify(body);
    var query = {
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID,
      clientver: LOGIN_SMS_CLIENT_VER, clienttime: nowSec, token: '', userid: '0'
    };
    query.signature = await signSorted(ANDROID_SALT, query, bodyText);
    return await requestJsonWithMeta(LOGIN_SMS_HOST + '/v8/send_mobile_code', {
      method: 'POST', query: query,
      headers: {
        'User-Agent': UA_LOGIN_SMS,
        'Content-Type': 'application/json;charset=utf-8',
        dfid: dev.dfid, mid: dev.mid, clienttime: String(nowSec),
        'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1',
        'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F'
      },
      body: bodyText, timeout: 12000
    }, '验证码发送');
  }

  async function sendSmsCode(mobile) {
    var phone = asText(mobile).replace(/\s+/g, '');
    if (!phone) throw new Error('请输入手机号');
    // 发码前先匿名登记设备指纹，拿服务端签发的 dfid；缺设备指纹的新设备很容易被风控返回 20028。
    var dev;
    try {
      dev = await ensureDeviceRegistered(null);
    } catch (e) {
      dev = await loadDevice();
    }
    var rotated = false;
    var afterRisk = false;
    while (true) {
      var meta = await postSendSmsCode(phone, dev);
      var json = meta.json;
      var status = asInt(json && json.status);
      if (status === 1) return true;
      var errorCode = asInt(json && json.error_code);
      var eventId = riskEventId(json, meta.res);
      if (eventId && (errorCode === 20028 || status === 0) && !afterRisk) {
        await completeRiskVerification(eventId, dev);
        afterRisk = true;
        continue;
      }
      if (errorCode === 20006 && !rotated) {
        // 旧持久化设备可能已被风控标记：换一套新设备身份重试一次。
        rotated = true;
        afterRisk = false;
        dev = await rotateDevice();
        continue;
      }
      if (errorCode === 20028) {
        throw new Error(afterRisk
          ? '安全验证未通过，请重新发送验证码'
          : '酷狗风控要求安全验证，但没拿到验证事件，请稍后重试或改用扫码登录');
      }
      var msg = asText(json && (json.error || json.msg || (typeof json.data === 'string' ? json.data : '')));
      throw new Error(msg || ('验证码发送失败（' + (errorCode || '未知错误') + '），号码或频率可能被限制'));
    }
  }

  async function smsLogin(mobile, code, selectedUserId) {
    var phone = asText(mobile).replace(/\s+/g, '');
    var verify = asText(code);
    var pickUser = asText(selectedUserId);
    if (!phone || !verify) throw new Error('请输入手机号和验证码');
    var dateTime = Date.now();
    var randomKey = await randomDeviceString(16);
    randomKey = randomKey.toLowerCase();
    var realKey = await host.crypto.md5(randomKey);
    var encrypted = await host.crypto.aes.encrypt(
      JSON.stringify({ mobile: phone, code: verify }),
      realKey,
      { iv: realKey.substring(realKey.length - 16), output: 'hex' }
    );
    var masked = maskSmsLoginMobile(phone);
    var dev = await loadDevice();
    try {
      dev = await ensureDeviceRegistered(null);
    } catch (e) {}
    var pk = await rsaKugouProof({ clienttime_ms: dateTime, key: randomKey });
    var body = {
      plat: 1, support_multi: 1,
      t1: await liteT1(dateTime), t2: await liteT2(dev, dateTime),
      clienttime_ms: dateTime, mobile: masked,
      key: await loginSaltKey(dateTime, CLIENT_VER), pk: String(pk).toUpperCase(),
      params: encrypted, dfid: dev.dfid, dev: await devOf(dev), gitversion: LOGIN_GIT
    };
    if (pickUser) body.userid = pickUser;
    var query = {
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID,
      clientver: CLIENT_VER, clienttime: unixNow()
    };
    var bodyText = JSON.stringify(body);
    query.signature = await signSorted(ANDROID_SALT, query, bodyText);
    var json = await requestJson(LOGIN_SERVICE_HOST + '/v7/login_by_verifycode', {
      method: 'POST', query: query,
      headers: { 'User-Agent': UA_ANDROID, 'support-calm': '1' },
      body: bodyText, timeout: 15000
    }, '短信登录');
    var data = json && json.data;
    var accounts = data && Array.isArray(data.info_list) ? data.info_list : [];
    // 酷狗对绑定多个账号的手机号会返回 errcode=34175 加 data.info_list：
    // 先让宿主弹出账号选择，用户选定后带 userid 重新提交同一验证码（与 1.0.2 正式版一致）。
    if (!pickUser && accounts.length > 0) {
      var choices = [];
      for (var ai = 0; ai < accounts.length; ai++) {
        var item = accounts[ai];
        if (!item || typeof item !== 'object') continue;
        var choiceId = asText(item.userid);
        if (!choiceId) continue;
        var choice = {
          userId: choiceId,
          nickname: firstText([item.nickname, item.nick_name]) || '未命名用户'
        };
        var choiceAvatar = httpsImage(firstText([item.pic, item.pic_url]));
        if (choiceAvatar) choice.avatarUrl = choiceAvatar;
        var choiceLevel = firstPositiveInt([item.p_grade]);
        if (choiceLevel) choice.level = choiceLevel;
        choices.push(choice);
      }
      if (choices.length > 0) return { selectionRequired: true, accounts: choices };
    }
    if (asInt(json && json.status) !== 1) {
      var detail = asText(json && (json.error || json.errmsg || json.msg));
      var ec = asText(json && json.error_code);
      if (ec === '34175' && !detail) {
        throw new Error('该手机号绑定了多个酷狗账号，请重新选择账号或改用扫码登录');
      }
      throw new Error('登录失败：' + (detail || (ec ? 'errcode=' + ec : '验证码可能过期或无效')));
    }
    if (accounts.length === 1 && data && typeof data === 'object') {
      data = extend({}, data, accounts[0]);
    }
    var token = asText(data && data.token);
    var userid = asText(data && data.userid);
    if (!token && data && asText(data.secu_params)) {
      try {
        var plain = await aesDecText(asText(data.secu_params), realKey, realKey.substring(realKey.length - 16));
        var parsed = JSON.parse(plain);
        token = asText(parsed.token);
        if (asText(parsed.userid)) userid = asText(parsed.userid);
      } catch (e) {}
    }
    if (!token) throw new Error('登录成功但没拿到 token');
    return await saveLoginSession(token, userid, asText(data.nickname || data.nick_name), asText(data.pic || data.pic_url));
  }

  async function saveLoginSession(token, userid, nickname, avatar) {
    var dev = await loadDevice();
    sessionCache = {
      token: token, userid: userid, nickname: nickname || '',
      avatar: avatar || '', dfid: dev.dfid, mid: dev.mid,
      registered: dev.registered === true,
      loginClientVer: CLIENT_VER,
      vipType: null, membershipLabel: '', isMember: null, expireAtMs: null
    };
    await refreshVipIntoSession(sessionCache);
    try { await host.secrets.set('session', JSON.stringify(sessionCache)); } catch (e) {}
    return sessionOut(sessionCache);
  }

  function vipTruthy(value) {
    return value === true || value === 1 || value === '1' || value === 'true';
  }

  function parseVipTime(value) {
    if (typeof value === 'number' && isFinite(value) && value > 0) {
      return value > 1e12 ? Math.trunc(value) : Math.trunc(value * 1000);
    }
    if (typeof value === 'string' && value.trim()) {
      var text = value.trim();
      var numeric = Number(text);
      if (isFinite(numeric) && numeric > 0) {
        return numeric > 1e12 ? Math.trunc(numeric) : Math.trunc(numeric * 1000);
      }
      var parsed = Date.parse(text.replace(/-/g, '/'));
      if (!isNaN(parsed)) return parsed;
      parsed = Date.parse(text);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  }

  function collectVipNodes(node, depth, out) {
    if (!node || depth > 6) return out;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) collectVipNodes(node[i], depth + 1, out);
      return out;
    }
    if (typeof node !== 'object') return out;
    var has = function (key) { return Object.prototype.hasOwnProperty.call(node, key); };
    var looksLikeVip = has('is_vip') || has('is_paid_vip') || has('product_type') ||
      has('vip_type') || has('user_type') || has('user_y_type');
    for (var k in node) {
      if (Object.prototype.hasOwnProperty.call(node, k)) {
        var value = node[k];
        if (value && typeof value === 'object') collectVipNodes(value, depth + 1, out);
      }
    }
    if (looksLikeVip) out.unshift(node);
    return out;
  }

  function bestVipExpire(node) {
    if (!node || typeof node !== 'object') return 0;
    var now = Date.now();
    var values = [];
    for (var key in node) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      if (!/time|expire|end/i.test(key)) continue;
      var parsed = parseVipTime(node[key]);
      if (parsed > 0) values.push(parsed);
    }
    if (!values.length) return 0;
    var bestFuture = 0;
    var bestAny = 0;
    for (var i = 0; i < values.length; i++) {
      if (values[i] > bestAny) bestAny = values[i];
      if (values[i] > now && values[i] > bestFuture) bestFuture = values[i];
    }
    return bestFuture > 0 ? bestFuture : bestAny;
  }

  function parseVipInfo(data) {
    var nodes = collectVipNodes(data, 0, []);
    var conceptNodes = [], mainNodes = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var has = function (key) { return Object.prototype.hasOwnProperty.call(node, key); };
      if (has('product_type') || has('is_paid_vip')) conceptNodes.push(node);
      else if (has('vip_type') || has('user_type') || has('user_y_type')) mainNodes.push(node);
    }
    var activeConcepts = [];
    for (var j = 0; j < conceptNodes.length; j++) {
      var c = conceptNodes[j];
      if (vipTruthy(c.is_vip) || asText(c.product_type) === 'svip') activeConcepts.push(c);
    }
    activeConcepts.sort(function (a, b) {
      var svip = (asText(b.product_type) === 'svip' ? 1 : 0) - (asText(a.product_type) === 'svip' ? 1 : 0);
      if (svip !== 0) return svip;
      return bestVipExpire(b) - bestVipExpire(a);
    });
    var activeConcept = activeConcepts.length ? activeConcepts[0] : null;
    var conceptPaid = activeConcept != null && vipTruthy(activeConcept.is_paid_vip);
    var mainVipType = 0;
    var mainExpire = 0;
    for (var m = 0; m < mainNodes.length; m++) {
      var mainNode = mainNodes[m];
      var rawType = mainNode.vip_type != null ? mainNode.vip_type
        : (mainNode.user_type != null ? mainNode.user_type : mainNode.user_y_type);
      var value = asInt(rawType);
      if (value > mainVipType) mainVipType = value;
      var exp = bestVipExpire(mainNode);
      if (exp > mainExpire) mainExpire = exp;
    }
    var conceptActive = activeConcept != null;
    var expireAtMs = conceptActive ? bestVipExpire(activeConcept) : mainExpire;
    var vipType = conceptActive ? (conceptPaid ? '2' : '1') : String(mainVipType);
    var label;
    if (conceptActive) {
      label = conceptPaid ? '概念版 VIP' : '概念版 VIP（赠送）';
    } else if (mainVipType === 0) {
      label = '普通用户';
    } else if (mainVipType === 1) {
      label = 'VIP 会员';
    } else if (mainVipType === 2) {
      label = '豪华 VIP';
    } else {
      label = '会员';
    }
    return {
      isMember: conceptActive || mainVipType > 0,
      vipType: vipType,
      membershipLabel: label,
      expireAtMs: expireAtMs > 0 ? expireAtMs : null
    };
  }

  async function fetchVipInfo(session) {
    var dev = await loadDevice();
    var token = asText(session.token);
    var userid = asText(session.userid);
    if (!token || !userid) return null;
    var useridList = [asInt(userid)];
    function conceptParams(extra) {
      return extend({
        appid: CONCEPT_APP_ID, clientver: CONCEPT_VER, mid: dev.mid, dfid: dev.dfid,
        uuid: '-', srcappid: SRC_APP_ID, clienttime: unixNow()
      }, extra || {});
    }
    var attempts = [
      async function () {
        var body = JSON.stringify({
          product_type: 'svip', busi_type: 'concept', useridlist: useridList, get_type: 3
        });
        var params = conceptParams({
          kugouid: userid, clienttoken: token, clientappid: CONCEPT_APP_ID
        });
        params.signature = await signSorted(ANDROID_SALT, params, body);
        return await requestJson(GW + '/kugouvip/v1/batch_union_vipinfo', {
          method: 'POST', query: params,
          headers: {
            'User-Agent': UA_CONCEPT, 'KG-FAKE': userid, dfid: dev.dfid, mid: dev.mid,
            clienttime: String(params.clienttime)
          },
          body: body, timeout: 12000
        }, '会员状态');
      },
      async function () {
        var body = JSON.stringify({
          get_type: '2', busi_type: 'concept', useridlist: useridList,
          kugouid: userid, clienttoken: token, clientappid: CONCEPT_APP_ID
        });
        var params = conceptParams();
        params.signature = await signSorted(ANDROID_SALT, params, body);
        return await requestJson('https://kugouvip.kugou.com/v2/batch_union_vipinfo', {
          method: 'POST', query: params,
          headers: {
            'User-Agent': UA_CONCEPT, dfid: dev.dfid, mid: dev.mid,
            clienttime: String(params.clienttime)
          },
          body: body, timeout: 12000
        }, '会员状态');
      },
      async function () {
        var params = extend({}, await baseParams(dev), {
          busi_type: 'concept', token: token, userid: userid
        });
        params.signature = await signSorted(ANDROID_SALT, params);
        return await requestJson('https://kugouvip.kugou.com/v1/get_union_vip', {
          query: params,
          headers: {
            'User-Agent': UA_ANDROID,
            'Cookie': 'token=' + token + '; userid=' + userid
          },
          timeout: 12000
        }, '会员状态');
      }
    ];
    var data = null;
    for (var i = 0; i < attempts.length; i++) {
      try {
        var json = await attempts[i]();
        var rawData = json && json.data;
        if (asInt(json && json.status) === 1 && rawData && typeof rawData === 'object') {
          if (Array.isArray(rawData) ? rawData.length > 0 : Object.keys(rawData).length > 0) {
            data = rawData;
            break;
          }
        }
      } catch (e) {}
    }
    if (!data) return null;
    return parseVipInfo(data);
  }

  async function refreshVipIntoSession(session) {
    var info = await fetchVipInfo(session);
    if (!info) return session;
    session.isMember = info.isMember;
    session.vipType = info.vipType;
    session.membershipLabel = info.membershipLabel;
    session.expireAtMs = info.expireAtMs;
    return session;
  }

  function sessionOut(session) {
    var out = { userId: session.userid };
    if (session.nickname) out.nickname = session.nickname;
    if (session.avatar) out.avatarUrl = session.avatar;
    if (session.vipType != null) out.vipType = String(session.vipType);
    if (session.membershipLabel) out.membershipLabel = session.membershipLabel;
    if (typeof session.isMember === 'boolean') out.isMember = session.isMember;
    if (typeof session.expireAtMs === 'number') out.expireAtMs = session.expireAtMs;
    out.credentials = {
      token: session.token, userid: session.userid, nickname: session.nickname || '',
      avatar: session.avatar || '', dfid: session.dfid || '',
      mid: session.mid || '', registered: session.registered === true,
      loginClientVer: session.loginClientVer || null,
      vipType: session.vipType != null ? String(session.vipType) : null,
      membershipLabel: session.membershipLabel || '', isMember: session.isMember ?? null,
      expireAtMs: session.expireAtMs ?? null
    };
    return out;
  }

  async function relationPost(path, bodyObj) {
    var s = await requireSession();
    var dev = await loadDevice();
    var clienttime = unixNow();
    var bodyText = JSON.stringify(bodyObj);
    var query = {
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID,
      clientver: CLIENT_VER, clienttime: clienttime, token: s.token,
      userid: asInt(s.userid) || s.userid
    };
    query.signature = await signSorted(ANDROID_SALT, query, bodyText);
    var json = await requestJson('https://relationuser.kugou.com' + path, {
      method: 'POST', query: query,
      headers: {
        'User-Agent': UA_ANDROID, 'Cookie': 'token=' + s.token + '; userid=' + s.userid,
        'KG-TID': '473', dfid: dev.dfid, mid: dev.mid
      },
      body: bodyText, timeout: 12000
    }, '不喜欢列表请求');
    if (asInt(json && json.status) !== 1) {
      var msg = asText(json && (json.error_message || json.message || json.errmsg));
      var code = json && (json.error_code != null ? json.error_code : json.status);
      throw new Error(msg || ('不喜欢列表请求失败（' + code + '）'));
    }
    return json;
  }

  async function editDislikes(add, items) {
    var s = await requireSession();
    var list = Array.isArray(items) ? items : [];
    var valid = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      var hash = asText(item.hash).toLowerCase();
      if (!hash) continue;
      var clienttime = unixNow();
      valid.push({ k: hash, v: JSON.stringify({ n: asText(item.name), m: asText(item.mixsongid), t: String(clienttime) }) });
    }
    if (!valid.length) throw new Error('缺少酷狗歌曲 hash，无法同步到账号');
    var clienttime = unixNow();
    var proof = await rsaKugouProof({ clienttime: clienttime, token: s.token });
    await relationPost('/v1/edit_list_items', {
      userid: asInt(s.userid) || 0, source: 3, label: 'song', items: valid,
      action: add ? 'add' : 'delete', p: proof
    });
    return true;
  }

  function dislikeRowsOf(data) {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object') {
      var keys = ['info', 'list', 'songs', 'items', 'rows'];
      for (var i = 0; i < keys.length; i++) if (Array.isArray(data[keys[i]])) return data[keys[i]];
      if (Array.isArray(data.data)) return data.data;
      if (data.data && typeof data.data === 'object') return dislikeRowsOf(data.data);
    }
    return [];
  }

  async function getDislikes() {
    var s = await requireSession();
    var out = [];
    var seen = {};
    for (var page = 1; page <= 20; page++) {
      var clienttime = unixNow();
      var proof = await rsaKugouProof({ clienttime: clienttime, token: s.token });
      var json = await relationPost('/v2/get_list_items', {
        userid: asInt(s.userid) || 0, source: 3, label: 'song',
        p: proof, page: page, pagesize: 500
      });
      var rows = dislikeRowsOf(json.data);
      for (var i = 0; i < rows.length; i++) {
        var raw = rows[i] || {};
        var hash = asText(raw.song_k || raw.k || raw.hash).toLowerCase();
        var valueRaw = raw.song_v != null ? raw.song_v : (raw.v != null ? raw.v : raw.value);
        var value = {};
        if (valueRaw && typeof valueRaw === 'object') value = valueRaw;
        else if (typeof valueRaw === 'string' && valueRaw) {
          try { value = JSON.parse(valueRaw); } catch (e) { value = { n: valueRaw }; }
        }
        var name = asText(value.n);
        if (!hash && !name) continue;
        if (hash && seen[hash]) continue;
        if (hash) seen[hash] = true;
        var title = name, artist = '';
        var cut = name.indexOf(' - ');
        if (cut > 0) { artist = name.substring(0, cut).trim(); title = name.substring(cut + 3).trim(); }
        var atSec = asInt(value.t || raw.t);
        out.push({
          ref: hash, title: title, artist: artist, at: atSec > 0 ? atSec * 1000 : Date.now(),
          m: asText(value.m), synced: true
        });
      }
      if (rows.length < 500) break;
    }
    return out;
  }

  async function youthPost(path, token, userid, extra) {
    var dev = await loadDevice();
    var midHash = await host.crypto.md5(dev.mid);
    var midDec = BigInt('0x' + midHash).toString();
    var clienttime = unixNow();
    var params = extend({
      dfid: dev.dfid, mid: midDec, uuid: '-', appid: APP_ID, clientver: CLIENT_VER,
      clienttime: clienttime, token: token, userid: userid
    }, extra || {});
    params.signature = await signSorted(ANDROID_SALT, params);
    var json = await requestJson(GW + path, {
      method: 'POST', query: params,
      headers: {
        'User-Agent': UA_PLAY, 'content-type': 'application/x-www-form-urlencoded',
        'Cookie': 'token=' + token + '; userid=' + userid + '; dfid=' + dev.dfid + '; KUGOU_API_MID=' + midDec,
        'dfid': dev.dfid, 'mid': midDec, 'clienttime': String(clienttime),
        'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1', 'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F'
      },
      body: '', timeout: 12000
    }, '领取 VIP');
    var code = asInt(json && json.error_code);
    if (asInt(json && json.status) !== 1 || code !== 0) {
      var msg = code === 131001 ? '今天已经领取过了' : code === 20028 ? '当前账号风控，请前往酷狗概念版手机端领取' : (code === 51002 || code === 20018) ? '领取接口未识别登录状态（' + code + '）' : (asText(json && (json.error_msg || json.msg)) || '领取 VIP 失败（' + code + '）');
      throw new Error(msg);
    }
    return json;
  }

  async function claimDailyVip() {
    var s = await requireSession();
    var beijing = new Date(Date.now() + 8 * 3600 * 1000);
    var day = beijing.getUTCFullYear() + '-' + String(beijing.getUTCMonth() + 1).padStart(2, '0') + '-' + String(beijing.getUTCDate()).padStart(2, '0');
    await youthPost('/youth/v1/recharge/receive_vip_listen_song', s.token, s.userid, { source_id: 90139, receive_day: day });
    try {
      await youthPost('/youth/v1/listen_song/upgrade_vip_reward', s.token, s.userid, { kugouid: asInt(s.userid), ad_type: 1 });
      return { success: true, upgraded: true, message: '领取并升级成功，获得 1 天概念版 VIP' };
    } catch (e) {
      return { success: true, upgraded: false, message: '畅听 VIP 已领取，概念版升级失败：' + (e && e.message ? e.message : String(e)) };
    }
  }

  async function refreshSession() {
    var s = await requireSession();
    var dev = await loadDevice();
    var now = Date.now();
    try {
      var p3 = await aesHex(JSON.stringify({ clienttime: Math.floor(now / 1000), token: s.token }), LOGIN_KEY, LOGIN_IV);
      var randomKey = (await randomDeviceString(16)).toLowerCase();
      var newKey = await host.crypto.md5(randomKey);
      var sessionEnc = await host.crypto.aes.encrypt('{}', newKey, { iv: newKey.substring(newKey.length - 16), output: 'hex' });
      var pk = await rsaKugouProof({ clienttime_ms: now, key: randomKey });
      var body = {
        dfid: dev.dfid, p3: p3, plat: 1, t1: await liteT1(now), t2: await liteT2(dev, now),
        t3: 'MCwwLDAsMCwwLDAsMCwwLDA=', pk: pk, params: sessionEnc,
        userid: asInt(s.userid), clienttime_ms: now, dev: await devOf(dev)
      };
      var loginClientVer = asInt(s.loginClientVer) || CLIENT_VER;
      var loginUa = loginClientVer === LOGIN_SMS_CLIENT_VER ? UA_LOGIN_SMS : UA_ANDROID;
      var query = { dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID, clientver: loginClientVer, clienttime: Math.floor(now / 1000) };
      var payload = JSON.stringify(body);
      query.signature = await host.crypto.md5(ANDROID_SALT + sortedParams(query) + payload + ANDROID_SALT);
      var json = await requestJson(LOGIN_SERVICE_HOST + '/v5/login_by_token', {
        method: 'POST', query: query,
        headers: { 'User-Agent': loginUa, dfid: dev.dfid, mid: dev.mid, clienttime: String(Math.floor(now / 1000)) },
        body: payload, timeout: 12000
      }, '续期');
      if (asInt(json && json.status) === 1 && json.data) {
        var data = json.data;
        var nextToken = asText(data.token);
        if (asText(data.secu_params)) {
          try {
            var plain = await aesDecText(asText(data.secu_params), newKey, newKey.substring(newKey.length - 16));
            var parsed = JSON.parse(plain);
            nextToken = asText(parsed.token);
            if (asText(parsed.userid)) s.userid = asText(parsed.userid);
          } catch (e) { nextToken = plain.trim(); }
        }
        if (nextToken) s.token = nextToken;
      }
    } catch (e) {}
    await refreshVipIntoSession(s);
    try { await host.secrets.set('session', JSON.stringify(s)); } catch (e) {}
    return sessionOut(s);
  }

  // ---------- 扫码登录 ----------

  function getLoginMethods() {
    return [{ id: 'qr', label: '扫码登录', kind: 'qr' }, { id: 'sms', label: '短信登录', kind: 'sms' }];
  }

  async function qrQuery(dev, extra) {
    var query = extend({
      dfid: dev.dfid,
      mid: dev.mid,
      uuid: '-',
      clientver: CONCEPT_CLIENT_VER,
      clienttime: unixNow()
    }, extra || {});
    query.signature = await signSorted(WEB_SALT, query);
    return query;
  }

  async function createQrLogin() {
    var dev = await loadDevice();
    var params = await qrQuery(dev, {
      appid: 1014,
      type: 1,
      plat: 4,
      qrcode_txt: 'https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=' + CONCEPT_APP_ID + '&',
      srcappid: SRC_APP_ID
    });
    var json = await requestJson(LOGIN_USER_HOST + '/v2/qrcode', {
      query: params,
      headers: { 'User-Agent': UA_WEB },
      timeout: 12000
    }, '二维码生成');
    var data = json && json.data;
    var key = data && typeof data === 'object' ? asText(data.qrcode) : '';
    if (!key) throw new Error('二维码生成失败');
    var image = data && typeof data === 'object' ? asText(data.qrcode_img) : '';
    var out = {
      qrId: key,
      message: '请使用酷狗 App 扫码登录',
      expiresInMs: 180000,
      pollIntervalMs: 2500
    };
    if (image) {
      if (image.indexOf('data:image/') === 0) out.imageDataUrl = image;
      else if (/^https?:\/\//.test(image)) out.imageUrl = image;
      else out.imageDataUrl = 'data:image/png;base64,' + image;
    }
    return out;
  }

  async function pollQrLogin(qrId) {
    var key = asText(qrId);
    if (!key) throw new Error('二维码票据为空');
    var dev = await loadDevice();
    var params = await qrQuery(dev, {
      plat: 4,
      appid: CONCEPT_APP_ID,
      srcappid: SRC_APP_ID,
      qrcode: key
    });
    var json = await requestJson(LOGIN_USER_HOST + '/v2/get_userinfo_qrcode', {
      query: params,
      headers: { 'User-Agent': UA_WEB },
      timeout: 12000
    }, '扫码状态查询');
    var data = json && json.data;
    if (!data || typeof data !== 'object') return { status: 'pending' };
    var status = asInt(data.status);
    if (status === 0) return { status: 'expired', message: '二维码已过期' };
    if (status === 1) return { status: 'pending' };
    if (status === 2) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
    if (status !== 4) return { status: 'pending' };
    var token = asText(data.token);
    var userid = asText(data.userid);
    if (!token || !userid) return { status: 'pending' };
    var nickname = asText(data.nickname);
    var avatar = asText(data.pic);
    sessionCache = {
      token: token,
      userid: userid,
      nickname: nickname,
      avatar: avatar,
      dfid: dev.dfid,
      mid: dev.mid,
      registered: dev.registered === true,
      vipType: null,
      membershipLabel: '',
      isMember: null,
      expireAtMs: null
    };
    await refreshVipIntoSession(sessionCache);
    try {
      await host.secrets.set('session', JSON.stringify(sessionCache));
    } catch (e) {}
    return { status: 'confirmed', session: sessionOut(sessionCache) };
  }

  // ---------- 签名请求 ----------

  async function baseParams(dev) {
    return {
      dfid: dev.dfid,
      mid: dev.mid,
      uuid: '-',
      appid: APP_ID,
      clientver: CLIENT_VER,
      clienttime: unixNow()
    };
  }

  async function postSigned(url, body, opts) {
    opts = opts || {};
    var dev = await loadDevice();
    var query = extend({}, await baseParams(dev), opts.params || {});
    if (opts.appid != null) query.appid = opts.appid;
    if (opts.clientver != null) query.clientver = opts.clientver;
    var bodyText = JSON.stringify(body);
    query.signature = await signSorted(opts.salt || ANDROID_SALT, query, bodyText);
    var headers = extend({ 'User-Agent': opts.ua || UA_ANDROID }, opts.headers || {});
    return await requestJson(url, {
      method: 'POST',
      query: query,
      body: bodyText,
      headers: headers,
      timeout: opts.timeout || 15000
    }, opts.what || '酷狗接口');
  }

  async function getSigned(url, params, headers, ua, timeout, what) {
    var query = extend({}, params);
    query.signature = await signSorted(ANDROID_SALT, query);
    return await requestJson(url, {
      query: query,
      headers: extend({ 'User-Agent': ua || UA_ANDROID }, headers || {}),
      timeout: timeout || 12000
    }, what || '酷狗接口');
  }

  function authHeaders(dev, clienttime, session) {
    var headers = {
      'User-Agent': UA_PLAY,
      dfid: dev.dfid,
      mid: dev.mid,
      clienttime: String(clienttime),
      'kg-rc': '1',
      'kg-thash': '5d816a0',
      'kg-rec': '1',
      'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F'
    };
    if (session) {
      headers.Cookie = 'token=' + session.token + '; userid=' + session.userid +
        '; dfid=' + dev.dfid + '; KUGOU_API_MID=' + dev.mid;
    }
    return headers;
  }

  // ---------- 设备注册 ----------

  async function ensureDeviceRegistered(session) {
    var current = await loadDevice();
    if (current.registered) return current;
    var authUid = session && session.userid ? asInt(session.userid) : 0;
    var authToken = session && session.token ? asText(session.token) : '';
    var body = {
      availableRamSize: 4983533568, availableRomSize: 48114719, availableSDSize: 48114717,
      basebandVer: '', batteryLevel: 100, batteryStatus: 3, brand: 'Redmi',
      buildSerial: 'unknown', device: 'marble', imei: current.mid, imsi: '',
      manufacturer: 'Xiaomi', uuid: current.mid,
      accelerometer: false, accelerometerValue: '', gravity: false, gravityValue: '',
      gyroscope: false, gyroscopeValue: '', light: false, lightValue: '',
      magnetic: false, magneticValue: '', orientation: false, orientationValue: '',
      pressure: false, pressureValue: '', step_counter: false, step_counterValue: '',
      temperature: false, temperatureValue: ''
    };
    var pool = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var rnd = await host.crypto.randomBytes(6);
    var sessionKey = '';
    for (var i = 0; i < 6; i++) sessionKey += pool[rnd[i] % pool.length];
    var digest = await md5Hex(sessionKey);
    var keyHex = digest.substring(0, 16);
    var ivHex = digest.substring(16, 32);
    var cipherHex = await host.crypto.aes.encrypt(JSON.stringify(body), keyHex, {
      mode: 'cbc', iv: ivHex, padding: true, output: 'hex'
    });
    var cipherBytes = await host.codec.hex.decode(cipherHex);
    var payload = await host.codec.base64.encode(cipherBytes);
    var p = await host.crypto.rsa.encrypt(JSON.stringify({
      aes: sessionKey, uid: authUid, token: authToken
    }), RSA_LITE_MODULUS, { padding: 'pkcs1', output: 'hex' });
    p = String(p || '').toUpperCase();
    var query = {
      dfid: current.dfid, mid: current.mid, uuid: '-', appid: APP_ID,
      clientver: CLIENT_VER, clienttime: unixNow(), part: 1, platid: 1, p: p
    };
    query.signature = await md5Hex(ANDROID_SALT + sortedParams(query) + payload + ANDROID_SALT);
    var regHeaders = {
      'User-Agent': UA_ANDROID,
      'Content-Type': 'application/octet-stream'
    };
    if (authToken) regHeaders.Cookie = 'token=' + authToken + '; userid=' + authUid;
    var res = await host.net.fetch(REGISTER_DEV, {
      method: 'POST', query: query, body: payload,
      headers: regHeaders,
      timeout: 12000
    });
    if (!res.ok) throw new Error('设备注册失败 HTTP ' + res.status);
    var bytes = await res.bytes();
    if (!bytes || !bytes.length) throw new Error('设备注册没返回内容');
    var hex = await host.codec.hex.encode(bytes);
    var plain = await host.crypto.aes.decrypt({ hex: hex }, keyHex, {
      mode: 'cbc', iv: ivHex, padding: true, output: 'utf8'
    });
    var json = JSON.parse(plain);
    var data = json && json.data;
    var dfid = data && typeof data === 'object' ? asText(data.dfid) : '';
    if (!json || json.status !== 1 || !dfid) {
      throw new Error(json && asText(json.error) ? asText(json.error) : '设备注册没通过');
    }
    var next = { dfid: dfid, mid: current.mid, registered: true };
    saveDevice(next);
    return next;
  }

  // ---------- 搜索 ----------

  async function searchSongs(keyword, page, pageSize) {
    var dev = await loadDevice();
    var p = page && page > 0 ? page : 1;
    var size = pageSize && pageSize > 0 ? pageSize : 20;
    var params = {
      keyword: String(keyword || ''), page: p, pagesize: size,
      platform: 'AndroidFilter', iscorrection: 1, privilegefilter: 0,
      area_code: 1, dopicfull: 1, clientver: 201,
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID, clienttime: unixNow()
    };
    params.signature = await signSorted(ANDROID_SALT, params);
    var body = await requestJson(SEARCH, {
      query: params, headers: { 'User-Agent': UA_PLAY }, timeout: 12000
    }, '酷狗搜索');
    if (!body || body.status !== 1 || !body.data) {
      throw new Error('酷狗搜索失败（' + (body && body.error_code != null ? body.error_code : '未知错误') + '）');
    }
    var lists = body.data.lists;
    var items = [];
    if (Array.isArray(lists)) {
      for (var i = 0; i < lists.length; i++) {
        var track = trackFromSearchItem(lists[i]);
        if (track) items.push(track);
      }
    }
    var totalRaw = body.data.total;
    var total = typeof totalRaw === 'number' ? totalRaw : items.length;
    return {
      items: items,
      total: total,
      hasMore: items.length > 0 && ((p - 1) * size + items.length) < total
    };
  }

  function trackFromSearchItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var hash = raw.FileHash;
    if (typeof hash !== 'string' || !hash) return null;
    var albumAudio = firstPositiveInt([raw.MixSongID, raw.MixSongId, raw.mixsongid, raw.ID, raw.AlbumAudioID, raw.Audioid]);
    var duration = raw.Duration;
    var payType = asInt(raw.PayType);
    var hq = validHash(raw.HQFileHash);
    var sq = validHash(raw.SQFileHash);
    var data = {};
    if (albumAudio) data.cloudAudioId = albumAudio;
    if (hq) data.kugouHqHash = hq;
    if (sq) data.kugouSqHash = sq;
    var song = {
      id: hash,
      title: asText(raw.SongName) || asText(raw.FileName) || '未知曲目',
      artists: [{ name: asText(raw.SingerName) || '未知歌手' }],
      quality: sq ? 'flac' : (hq ? '320k' : '128k'),
      vip: payType === 3,
      data: data
    };
    if (asText(raw.AlbumName)) song.album = { name: asText(raw.AlbumName) };
    var cover = httpsImage(raw.Image);
    if (cover) song.coverUrl = cover;
    if (typeof duration === 'number' && duration > 0) song.durationMs = Math.round(duration * 1000);
    return song;
  }

  // ---------- 搜索歌单 / 公开歌单 ----------

  function playlistCover(url) {
    var raw = asText(url);
    if (!raw) return '';
    var clean = safeUrl(raw).replace(/\/150\//, '/400/');
    return /^https?:\/\//.test(clean) ? clean : '';
  }

  function playlistFromSearchItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var gid = firstText([raw.gid, raw.global_collection_id]);
    var specialNum = firstPositiveInt([raw.specialid, raw.specialId]);
    var specialid = specialNum ? String(specialNum) : '';
    var id = gid || specialid;
    var name = plainText(firstText([raw.specialname, raw.special_name, raw.name]));
    if (!id || !name) return null;
    var cover = playlistCover(firstText([raw.img, raw.cover, raw.pic]));
    var creator = plainText(firstText([raw.nickname, raw.creator_name, raw.creator, raw.nick_name]));
    var description = plainText(firstText([raw.intro, raw.description, raw.desc]));
    if (description.length > 300) description = description.slice(0, 300);
    var trackCount = asInt(firstText([raw.song_count, raw.songcount, raw.track_count, raw.count]));
    var playCount = asInt(firstText([
      raw.total_play_count, raw.totalplaycount, raw.play_count, raw.playcount
    ]));
    return {
      id: id,
      name: name,
      coverUrl: cover,
      creator: creator,
      trackCount: trackCount,
      playCount: playCount,
      description: description,
      data: { gid: gid, specialid: specialNum }
    };
  }

  async function searchPlaylists(keyword, page, pageSize) {
    var kw = asText(keyword);
    if (!kw) return { items: [], total: 0, hasMore: false };
    var p = page && page > 0 ? Math.trunc(page) : 1;
    var size = pageSize && pageSize > 0 ? Math.min(Math.trunc(pageSize), 50) : 20;
    var dev = await loadDevice();
    var params = extend(await baseParams(dev), {
      keyword: kw, page: p, pagesize: size,
      platform: 'AndroidFilter', iscollection: 1, albumhide: 0, nocollect: 0,
      iscorrection: 1, area_code: 1, dopicfull: 1
    });
    var body = await getSigned(SPECIAL_SEARCH, params, null, UA_PLAY, 12000, '酷狗歌单搜索');
    if (!body || body.status !== 1 || !body.data) {
      throw new Error('酷狗歌单搜索失败（' + (body && body.error_code != null ? body.error_code : '未知错误') + '）');
    }
    var lists = Array.isArray(body.data.lists) ? body.data.lists : [];
    var items = [];
    for (var i = 0; i < lists.length; i++) {
      var item = playlistFromSearchItem(lists[i]);
      if (item) items.push(item);
    }
    var offset = (p - 1) * size;
    var total = asInt(body.data.total);
    if (!total) total = offset + items.length;
    return {
      items: items,
      total: total,
      hasMore: items.length > 0 && (offset + items.length) < total
    };
  }

  // 公开歌单取曲：不要求登录，用搜索结果带回的 gid 直接读公开歌单歌曲。
  async function getPublicPlaylistTracks(playlist, page, pageSize) {
    var raw = playlist && typeof playlist === 'object' ? playlist : {};
    var extra = raw.data && typeof raw.data === 'object' ? raw.data : {};
    var gid = firstText([extra.gid, extra.global_collection_id]);
    if (!gid && typeof playlist === 'string') gid = asText(playlist);
    if (!gid && /^collection_/.test(asText(raw.id))) gid = asText(raw.id);
    if (!gid) throw new Error('缺少歌单 id');
    var p = page && page > 0 ? Math.trunc(page) : 1;
    var size = pageSize && pageSize > 0 ? Math.min(Math.trunc(pageSize), 300) : 300;
    var dev = await loadDevice();
    var params = extend(await baseParams(dev), {
      area_code: 1, begin_idx: (p - 1) * size, plat: 1, type: 1, mode: 1,
      personal_switch: 1, extend_fields: 'abtags,hot_cmt,popularization',
      pagesize: size, global_collection_id: gid
    });
    var json = await getSigned(
      GW + '/pubsongs/v2/get_other_list_file_nofilt',
      params, null, UA_ANDROID, 15000, '酷狗公开歌单歌曲'
    );
    if (!json || typeof json !== 'object' ||
        (json.error_code != null && asInt(json.error_code) !== 0) ||
        (json.status != null && json.status !== 1)) {
      throw host.sources.error('not-found', '酷狗音乐没有找到这个歌单');
    }
    var data = json.data && typeof json.data === 'object' ? json.data : null;
    if (!data) throw host.sources.error('not-found', '酷狗音乐没有找到这个歌单');
    var info = data.list_info && typeof data.list_info === 'object' ? data.list_info : null;
    var rows = Array.isArray(data.songs) ? data.songs : (Array.isArray(data.info) ? data.info : []);
    if (!rows.length && !info) throw host.sources.error('not-found', '酷狗音乐没有找到这个歌单');
    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var song = songFromRow(rows[i]);
      if (song) items.push(song);
    }
    var total = firstPositiveInt([data.count, info && info.count, info && info.song_count]);
    var offset = (p - 1) * size;
    if (!total) total = offset + rows.length;
    var hasMore = rows.length > 0 && (offset + rows.length) < total;
    return pageOf(items, total, hasMore);
  }

  // ---------- 通用行 / 推荐行 → Song DTO ----------

  function scanImage(node, depth) {
    if (node === null || node === undefined || depth > 3) return null;
    if (typeof node === 'string') {
      return /^https?:\/\/.*\.(jpg|jpeg|png|webp)(\?|$)/i.test(node) ? safeUrl(node) : null;
    }
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) {
        var hit = scanImage(node[i], depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof node === 'object') {
      for (var key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        if (/img|cover|pic|image/i.test(key)) {
          var found = scanImage(node[key], depth + 1);
          if (found) return found;
        }
      }
    }
    return null;
  }

  function pickAltHash(raw, audio, keys) {
    var sources = [raw, audio || {}];
    for (var s = 0; s < sources.length; s++) {
      for (var i = 0; i < keys.length; i++) {
        var value = asText(sources[s][keys[i]]);
        if (value.length >= 16 && value.replace(/0/g, '') !== '') return value.toLowerCase();
      }
    }
    return null;
  }

  function songFromRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var audio = raw.audio_info && typeof raw.audio_info === 'object' ? raw.audio_info : {};
    var hash = asText(raw.hash != null ? raw.hash : audio.hash);
    if (!hash) hash = asText(raw.FileHash != null ? raw.FileHash : raw.file_hash);
    if (!hash) return null;
    hash = hash.toLowerCase();
    var fileid = asText(raw.fileid != null ? raw.fileid : raw.file_id);
    var explicitSinger = firstText([raw.singername, raw.singer_name, raw.singer, raw.author_name, raw.artist, audio.singername]);
    var singerInfo = '';
    if (Array.isArray(raw.singerinfo)) {
      var names = [];
      for (var i = 0; i < raw.singerinfo.length; i++) {
        var item = raw.singerinfo[i];
        if (!item || typeof item !== 'object') continue;
        var n = asText(item.name) || asText(item.singername);
        if (n) names.push(n);
      }
      singerInfo = names.join('、');
    }
    var filename = asText(raw.filename != null ? raw.filename : audio.filename);
    var plainName = firstText([raw.songname, raw.name, raw.song_name, raw.audio_name, audio.songname]);
    var parsed = splitTitle(stripExt(plainName || filename), explicitSinger);
    var hasDash = /\s+[-–—]\s+/.test(plainName);
    var title = plainName && !hasDash ? stripExt(plainName) : parsed[0];
    var artist = explicitSinger || singerInfo || parsed[1];
    if (!title) title = stripExt(filename) || '未知曲目';
    if (!artist) artist = '未知歌手';
    var albumInfo = raw.album_info && typeof raw.album_info === 'object' ? raw.album_info : {};
    var trans = raw.trans_param && typeof raw.trans_param === 'object' ? raw.trans_param : {};
    var tracker = raw.tracker_info && typeof raw.tracker_info === 'object' ? raw.tracker_info : {};
    var cover = httpsImage(firstText([
      raw.sizable_cover, raw.album_sizable_cover, raw.img, raw.cover, raw.album_img, raw.Image,
      trans.union_cover, trans.album_image
    ])) || scanImage(raw.cover, 0) || scanImage(trans.union_cover, 0) ||
      scanImage(trans.album_image, 0) || scanImage(albumInfo.image, 0) || scanImage(raw, 0);
    var dms = durationToMs(firstText([raw.duration, raw.timelen, audio.duration]));
    var addedAt = asInt(firstText([raw.collecttime, raw.collect_time, raw.addtime]));
    if (addedAt > 100000000000) addedAt = Math.floor(addedAt / 1000);
    var payType = asInt(firstText([raw.pay_type, raw.paytype, raw.PayType]));
    var trackerAuth = asText(tracker.auth);
    var trackerOpen = asInt(tracker.open_time);
    var trackerModule = asInt(tracker.module_id);
    var data = {};
    var cloudAudioId = firstPositiveInt([raw.mixsongid, raw.album_audio_id, raw.audio_id, raw.EMixSongID, audio.album_audio_id, raw.audio_info ? null : undefined]);
    if (cloudAudioId) data.cloudAudioId = cloudAudioId;
    if (fileid) data.cloudFileid = fileid;
    if (trackerAuth && trackerOpen > 0) {
      data.kugouAuthTicket = { auth: trackerAuth, openTime: trackerOpen, moduleId: trackerModule > 0 ? trackerModule : 51 };
    }
    var hq = pickAltHash(raw, audio, ['hash_320', 'hash320', 'hqhash', 'hq_hash', 'HQFileHash', 'hqfilehash']);
    var sq = pickAltHash(raw, audio, ['hash_flac', 'hashflac', 'sqhash', 'sq_hash', 'SQFileHash', 'sqfilehash']);
    if (hq) data.kugouHqHash = hq;
    if (sq) data.kugouSqHash = sq;
    if (addedAt > 0) data.addedAt = addedAt;
    var song = {
      id: hash,
      title: title,
      artists: [{ name: artist }],
      vip: asInt(raw.privilege) === 10 || payType > 0 || payType === 3,
      data: data
    };
    var album = firstText([raw.album_name, raw.albumname, raw.AlbumName, albumInfo.album_name, raw.remark]);
    if (album) song.album = { name: album };
    if (cover) song.coverUrl = cover;
    if (dms) song.durationMs = dms;
    var quality = sq ? 'flac' : (hq ? '320k' : (data.cloudFileid ? '128k' : undefined));
    if (quality) song.quality = quality;
    return song;
  }

  function firstRowArray(data) {
    if (!data || typeof data !== 'object') return [];
    var info = data.info;
    var candidates = [
      data.info, data.songs, data.list, data.song_list,
      info && typeof info === 'object' && !Array.isArray(info) ? info.songs : null,
      info && typeof info === 'object' && !Array.isArray(info) ? info.list : null
    ];
    for (var i = 0; i < candidates.length; i++) {
      var item = candidates[i];
      if (Array.isArray(item) && item.length && item[0] && typeof item[0] === 'object') {
        return item.filter(function (e) { return e && typeof e === 'object'; });
      }
    }
    return [];
  }

  function findSongArray(node, depth) {
    if (!node || depth > 4) return [];
    if (Array.isArray(node)) {
      var rows = node.filter(function (e) { return e && typeof e === 'object' && !Array.isArray(e); });
      if (!rows.length) return [];
      var hasSong = false;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].hash != null || rows[i].FileHash != null || rows[i].file_hash != null) {
          hasSong = true;
          break;
        }
      }
      if (hasSong) return rows;
      for (var j = 0; j < rows.length; j++) {
        var hit = findSongArray(rows[j], depth + 1);
        if (hit.length) return hit;
      }
      return [];
    }
    if (typeof node === 'object') {
      for (var key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        var found = findSongArray(node[key], depth + 1);
        if (found.length) return found;
      }
    }
    return [];
  }

  function songsFromJson(json) {
    var rows = findSongArray(json, 0);
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var song = songFromRow(rows[i]);
      if (song) out.push(song);
    }
    return out;
  }

  function pageOf(items, total, hasMore) {
    return { items: items, total: total == null ? items.length : total, hasMore: hasMore === true };
  }

  // ---------- 播放授权 / 取流 ----------

  function readPlayAuth(userid) {
    try {
      var cached = host.storage.get('playauth.v1');
      if (!cached || typeof cached !== 'object') return null;
      if (String(cached.userid || '') !== String(userid)) return null;
      var auth = asText(cached.auth);
      return auth || null;
    } catch (e) {
      return null;
    }
  }

  function writePlayAuth(userid, auth) {
    try {
      host.storage.set('playauth.v1', { userid: String(userid), auth: auth });
    } catch (e) {}
  }

  function clearPlayAuth() {
    try {
      host.storage.remove('playauth.v1');
    } catch (e) {}
  }

  async function userAuth(session, dev, moduleId) {
    var cached = readPlayAuth(session.userid);
    if (cached) return { value: cached, note: '本地已有', dead: false };
    var profiles = [{ clientver: '11621', name: '概念版' }, { clientver: '11440', name: '概念版' }];
    var last = '无返回';
    var dead = false;
    for (var i = 0; i < profiles.length; i++) {
      var profile = profiles[i];
      var clienttime = String(unixNow());
      var params = {
        dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: String(APP_ID),
        clientver: profile.clientver, clienttime: clienttime,
        token: session.token, userid: session.userid, module_id: String(moduleId)
      };
      params.signature = await androidSign(params, ANDROID_SALT);
      var res = await tryJson(GW + '/v1/user_verify', {
        query: params,
        headers: extend(authHeaders(dev, clienttime, session), { 'x-router': 'trackercdngz.kugou.com' }),
        timeout: 10000
      });
      if (!res) {
        last = profile.name + ' 请求失败';
        continue;
      }
      if (isDeadResponse(res)) dead = true;
      if (typeof res === 'object') {
        var auth = res.data && typeof res.data === 'object' ? asText(res.data.auth) : '';
        if (auth) {
          writePlayAuth(session.userid, auth);
          return { value: auth, note: profile.name + ' 已拿到', dead: dead };
        }
        last = profile.name + ' status=' + (res.status != null ? res.status : '-') + ' ' + asText(res.error || res.errmsg);
      } else {
        last = profile.name + ' 返回格式异常';
      }
    }
    return { value: null, note: last, dead: dead };
  }

  async function authorizeSong(session, dev, loginAuth, hash, albumAudioId, moduleId) {
    var profiles = [{ clientver: '11621', name: '概念版' }, { clientver: '11440', name: '概念版' }];
    var last = '无票据';
    var dead = false;
    for (var i = 0; i < profiles.length; i++) {
      var profile = profiles[i];
      var clienttime = String(unixNow());
      var params = {
        dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: String(APP_ID),
        clientver: profile.clientver, clienttime: clienttime,
        token: session.token, userid: session.userid, authorization: loginAuth,
        module_id: String(moduleId),
        album_audio_id: String(albumAudioId > 0 ? albumAudioId : 0),
        hash: hash.toLowerCase()
      };
      params.signature = await androidSign(params, ANDROID_SALT);
      var res = await tryJson(GW + '/v1/authorization', {
        query: params,
        headers: extend(authHeaders(dev, clienttime, session), { 'x-router': 'trackercdngz.kugou.com' }),
        timeout: 10000
      });
      if (!res) {
        last = profile.name + ' 请求失败';
        continue;
      }
      if (isDeadResponse(res)) dead = true;
      if (typeof res === 'object') {
        var data = res.data && typeof res.data === 'object' ? res.data : {};
        var auth = asText(data.auth);
        var openTime = asInt(data.open_time);
        if (auth && openTime > 0) {
          return { value: { auth: auth, openTime: openTime, moduleId: moduleId }, note: profile.name + ' 拿到播放票据', dead: dead };
        }
        last = profile.name + ' status=' + (res.status != null ? res.status : '-') + ' ' + asText(res.error || res.errmsg || res.errcode);
      } else {
        last = profile.name + ' 返回格式异常';
      }
    }
    return { value: null, note: last, dead: dead };
  }

  async function playAuthSongTicket(session, dev, hash, albumAudioId, moduleId) {
    var first = await userAuth(session, dev, moduleId);
    var dead = first.dead;
    if (!first.value) return { value: null, note: first.note, dead: dead };
    var fromCache = first.note === '本地已有';
    var attempt = await authorizeSong(session, dev, first.value, hash, albumAudioId, moduleId);
    dead = dead || attempt.dead;
    if (attempt.value) return attempt;
    if (fromCache) {
      clearPlayAuth();
      var fresh = await userAuth(session, dev, moduleId);
      dead = dead || fresh.dead;
      if (fresh.value) {
        attempt = await authorizeSong(session, dev, fresh.value, hash, albumAudioId, moduleId);
        dead = dead || attempt.dead;
        if (attempt.value) {
          return { value: attempt.value, note: attempt.note + '（缓存票据已换新）', dead: dead };
        }
      }
    }
    return { value: null, note: attempt.note, dead: dead };
  }

  function qualityLadder(pref) {
    if (pref === 'lossless') return ['flac', '320', '128'];
    if (pref === 'high') return ['320', '128'];
    return ['128'];
  }

  function normalizePref(pref) {
    var p = String(pref || '').toLowerCase();
    if (p === 'standard' || p === 'high' || p === 'lossless') return p;
    return 'lossless';
  }

  function qualityTokenRank(token) {
    if (token === 'flac' || token === 'high' || token === 'super') return 3;
    if (token === '320') return 2;
    return 1;
  }

  function qualityRankForBitrate(bitrate) {
    var kbps = Math.floor(asNum(bitrate) / 1000);
    if (kbps >= 700) return 3;
    if (kbps >= 192) return 2;
    if (kbps > 0) return 1;
    return 0;
  }

  function playUrlRank(result) {
    if (!result) return 0;
    var clean = asText(result.format).toLowerCase();
    if (clean === 'flac' || clean === 'ape' || clean === 'wav') return 3;
    var byBitrate = qualityRankForBitrate(result.bitrate);
    if (byBitrate > 0) return byBitrate;
    if (clean === 'mp3' || clean === 'm4a' || clean === 'aac') return 1;
    return 0;
  }

  function meetsQuality(result, pref) {
    var expected = pref === 'lossless' ? 3 : (pref === 'high' ? 2 : 1);
    return playUrlRank(result) >= expected;
  }

  function hashForQuality(song, quality) {
    var data = song && song.data && typeof song.data === 'object' ? song.data : {};
    var base = asText(song.id).toLowerCase();
    if (quality === 'flac' && asText(data.kugouSqHash)) return asText(data.kugouSqHash).toLowerCase();
    if (quality === '320' && asText(data.kugouHqHash)) return asText(data.kugouHqHash).toLowerCase();
    return base;
  }

  function resultFromBody(body, whatTrace) {
    if (!body || typeof body !== 'object') return null;
    var link = firstUrl(body.url) || firstUrl(body.backupUrl) || firstUrl(body.backup_url);
    if (!link) return null;
    if (isUnsupportedOgg(body.extName, link)) return null;
    var out = {
      url: link,
      format: asText(body.extName) || 'mp3',
      headers: { 'User-Agent': UA_PLAY }
    };
    if (typeof body.bitRate === 'number' && body.bitRate > 0) out.bitrate = Math.trunc(body.bitRate);
    if (whatTrace) out._trace = whatTrace;
    return out;
  }

  async function resolveByTracker(song, dev, hash, session, trace) {
    var params = {
      cmd: '25', pid: '3', behavior: 'play', hash: hash,
      key: await md5Hex(hash + 'kgcloudv2'),
      appid: String(APP_ID), mid: dev.mid, clientver: String(CLIENT_VER),
      version: '8990', album_audio_id: String(asInt(song.data && song.data.cloudAudioId))
    };
    if (session) {
      params.userid = session.userid;
      params.token = session.token;
      params.vip = '1';
    }
    var body = await tryJson(TRACKER, {
      query: params, headers: { 'User-Agent': UA_PLAY }, timeout: 10000
    });
    if (!body || typeof body !== 'object') return null;
    var link = firstUrl(body.url) || firstUrl(body.backupUrl) || firstUrl(body.backup_url);
    if (!link || !link.length) {
      trace.push('trackercdn v2' + (session ? '+token' : '') + ': ' + (body.error || body.status || '无直链'));
      return null;
    }
    if (isUnsupportedOgg(body.extName, link)) {
      trace.push('trackercdn v2' + (session ? '+token' : '') + ': 服务端返回了不兼容的 OGG 流');
      return null;
    }
    trace.push('trackercdn v2' + (session ? '+token' : '') + ': 成功');
    return resultFromBody(body);
  }

  async function resolveByAuthTicket(song, hash, session, pref, trace) {
    try {
      await ensureDeviceRegistered(session);
      trace.push('设备注册: dfid 已登记');
    } catch (e) {
      trace.push('设备注册: ' + (e && e.message ? e.message : String(e)));
    }
    var dev = await loadDevice();
    var data = song.data && typeof song.data === 'object' ? song.data : {};
    var presetRaw = data.kugouAuthTicket;
    var preset = null;
    if (presetRaw && typeof presetRaw === 'object' && asText(presetRaw.auth) && asInt(presetRaw.openTime) > 0) {
      preset = {
        auth: asText(presetRaw.auth),
        openTime: asInt(presetRaw.openTime),
        moduleId: asInt(presetRaw.moduleId) > 0 ? asInt(presetRaw.moduleId) : 51
      };
    }
    var ticketCache = {};
    var ticketNotes = {};
    var dead = false;
    var albumAudioId = asInt(data.cloudAudioId);

    async function ticketFor(targetHash) {
      if (Object.prototype.hasOwnProperty.call(ticketCache, targetHash)) return ticketCache[targetHash];
      if (preset && targetHash === hash) {
        ticketCache[targetHash] = preset;
        return preset;
      }
      var outcome = await playAuthSongTicket(session, dev, targetHash, albumAudioId, 51);
      if (outcome.dead) dead = true;
      ticketNotes[targetHash] = outcome.note;
      ticketCache[targetHash] = outcome.value;
      return outcome.value;
    }

    var fmProfile = { appid: '3116', clientver: '11621', version: '11621', pid: '411', page: '967177915', ppage: '356753938,823673182,967485191' };
    var stdProfile = { appid: '3116', clientver: '11561', version: '11430', pid: '411', page: '967177915', ppage: '356753938,823673182,967485191' };
    var suffix = preset ? '（FM票据）' : '';
    var lastNote = '无地址';
    var best = null;
    var ladder = qualityLadder(pref);

    for (var q = 0; q < ladder.length; q++) {
      var quality = ladder[q];
      if (best && qualityTokenRank(quality) <= playUrlRank(best)) break;
      var targetHash = hashForQuality(song, quality);
      var ticket = await ticketFor(targetHash);
      if (!ticket) {
        if (ticketNotes[targetHash]) {
          lastNote = ticketNotes[targetHash];
          trace.push('歌曲授权: ' + ticketNotes[targetHash]);
          delete ticketNotes[targetHash];
        }
        continue;
      }
      if (ticketNotes[targetHash]) {
        trace.push('歌曲授权: ' + ticketNotes[targetHash]);
        delete ticketNotes[targetHash];
      }
      var profiles = ticket.moduleId === 52 ? [fmProfile, stdProfile] : [stdProfile];
      // 原实现只请求一个身份（module 52 用概念版 11621，否则标准 11430）。
      if (ticket.moduleId === 52) {
        profiles = [fmProfile];
      } else {
        profiles = [stdProfile];
      }
      for (var pi = 0; pi < profiles.length; pi++) {
        var profile = profiles[pi];
        var clienttime = String(unixNow());
        var params = {
          dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: profile.appid,
          clientver: profile.clientver, clienttime: clienttime,
          token: session.token, userid: session.userid,
          album_id: '0', album_audio_id: String(albumAudioId),
          area_code: '1', behavior: 'play', pid: profile.pid, cmd: '26',
          pidversion: '3001', cdnBackup: '1', module: '',
          module_id: String(ticket.moduleId), hash: targetHash,
          auth: ticket.auth, open_time: String(ticket.openTime),
          need_m: '0', ptype: '0', mtype: '0', ssa_flag: 'is_fromtrack',
          version: profile.version, page_id: profile.page, ppage_id: profile.ppage,
          quality: quality
        };
        params.key = await md5Hex(targetHash + TRACKER_KEY_SALT + profile.appid + dev.mid + session.userid);
        params.signature = await androidSign(params, ANDROID_SALT);
        var body = await tryJson(GW + '/tracker/v5/url', {
          query: params, headers: authHeaders(dev, clienttime), timeout: 12000
        });
        if (body && typeof body === 'object' && isDeadResponse(body)) dead = true;
        if (body && typeof body === 'object') {
          var link = firstUrl(body.url) || firstUrl(body.backupUrl) || firstUrl(body.backup_url);
          if (link && link.length) {
            if (isUnsupportedOgg(body.extName, link)) {
              lastNote = '服务端返回了不兼容的 OGG 流';
              continue;
            }
            var candidate = resultFromBody(body);
            if (meetsQuality(candidate, pref)) {
              trace.push('授权取流' + suffix + ': 成功');
              return candidate;
            }
            if (!best || playUrlRank(candidate) > playUrlRank(best)) best = candidate;
            if (playUrlRank(candidate) >= qualityTokenRank(quality)) break;
            continue;
          }
          lastNote = asText(body.error || body.errmsg || body.errcode) || ('status=' + (body.status != null ? body.status : '-'));
        } else {
          lastNote = '请求失败';
        }
      }
    }
    if (best) {
      trace.push('授权取流' + suffix + ': 成功');
      return best;
    }
    trace.push('授权取流' + suffix + ': ' + lastNote);
    return null;
  }

  async function resolveByV5Url(song, dev, hash, session, pref, trace) {
    var appid = '3116';
    var clientver = '11430';
    var best = null;
    var lastNote = '无地址';
    var ladder = qualityLadder(pref);
    var albumAudioId = asInt(song && song.data && song.data.cloudAudioId);
    for (var q = 0; q < ladder.length; q++) {
      var quality = ladder[q];
      if (best && qualityTokenRank(quality) <= playUrlRank(best)) break;
      var targetHash = hashForQuality(song, quality);
      var clienttime = String(unixNow());
      var params = {
        album_id: '0', album_audio_id: String(albumAudioId), appid: appid,
        area_code: '1', behavior: 'play', cdnBackup: '1', clienttime: clienttime,
        clientver: clientver, cmd: '26', dfid: dev.dfid, hash: targetHash,
        IsFreePart: '0', mid: dev.mid, module: '', page_id: '967177915',
        pid: '411', pidversion: '3001', ppage_id: '356753938,823673182,967485191',
        quality: quality, ssa_flag: 'is_fromtrack', token: session.token,
        userid: session.userid, uuid: '-', version: '11430'
      };
      params.key = await md5Hex(targetHash + TRACKER_KEY_SALT + appid + dev.mid + session.userid);
      params.signature = await androidSign(params, ANDROID_SALT);
      var body = await tryJson(GW + '/v5/url', {
        query: params,
        headers: extend({ 'User-Agent': UA_PLAY, 'x-router': 'trackercdn.kugou.com' }, authHeaders(dev, clienttime, null)),
        timeout: 10000
      });
      if (!body || typeof body !== 'object') continue;
      if (isDeadResponse(body)) {
        lastNote = '登录已失效';
        continue;
      }
      var link = firstUrl(body.url) || firstUrl(body.backupUrl) || firstUrl(body.backup_url);
      if (!link || !link.length) {
        lastNote = asText(body.error || body.errmsg || body.errcode) || '无地址';
        continue;
      }
      if (isUnsupportedOgg(body.extName, link)) {
        lastNote = '服务端返回了不兼容的 OGG 流';
        continue;
      }
      var candidate = resultFromBody(body);
      if (meetsQuality(candidate, pref)) {
        trace.push('v5/url+token: 成功');
        return candidate;
      }
      if (!best || playUrlRank(candidate) > playUrlRank(best)) best = candidate;
    }
    if (best) {
      trace.push('v5/url+token: 成功');
      return best;
    }
    trace.push('v5/url+token: ' + lastNote);
    return null;
  }

  async function resolveBySongInfo(song, hash, trace) {
    var body = await tryJson(SONG_INFO, {
      query: { cmd: 'playInfo', hash: hash, _: Date.now() },
      headers: { 'User-Agent': UA_PLAY }, timeout: 10000
    });
    if (!body || typeof body !== 'object') return null;
    var link = body.url;
    if (typeof link !== 'string' || !link.length) {
      trace.push('getSongInfo: ' + (body.error || ('errcode=' + (body.errcode != null ? body.errcode : '-'))));
      return null;
    }
    trace.push('getSongInfo: 成功');
    var out = {
      url: link,
      format: asText(body.extName) || 'mp3',
      headers: { 'User-Agent': UA_PLAY }
    };
    if (typeof body.bitRate === 'number' && body.bitRate > 0) out.bitrate = Math.trunc(body.bitRate);
    return out;
  }

  async function tryWithCredentials(song, hash, session, pref, trace) {
    var dev = await loadDevice();
    if (pref !== 'standard') return await tryWithQuality(song, hash, session, pref, dev, trace);
    if (!song.vip) {
      try {
        var hit = await resolveByTracker(song, dev, hash, session, trace);
        if (hit) return hit;
      } catch (e) {
        trace.push('trackercdn v2+token: ' + (e && e.message ? e.message : String(e)));
      }
    }
    try {
      hit = await resolveByAuthTicket(song, hash, session, pref, trace);
      if (hit) return hit;
    } catch (e) {
      trace.push('授权取流: ' + (e && e.message ? e.message : String(e)));
    }
    dev = await loadDevice();
    if (song.vip) {
      try {
        hit = await resolveByTracker(song, dev, hash, session, trace);
        if (hit) return hit;
      } catch (e) {
        trace.push('trackercdn v2+token: ' + (e && e.message ? e.message : String(e)));
      }
    }
    try {
      hit = await resolveByV5Url(song, dev, hash, session, pref, trace);
      if (hit) return hit;
    } catch (e) {
      trace.push('v5/url+token: ' + (e && e.message ? e.message : String(e)));
    }
    return null;
  }

  async function tryWithQuality(song, hash, session, pref, dev, trace) {
    var fallback = null;
    var hit = null;
    try {
      hit = await resolveByAuthTicket(song, hash, session, pref, trace);
      if (hit) {
        if (meetsQuality(hit, pref)) return hit;
        fallback = hit;
      }
    } catch (e) {
      trace.push('授权取流: ' + (e && e.message ? e.message : String(e)));
    }
    try {
      hit = await resolveByV5Url(song, dev, hash, session, pref, trace);
      if (hit) {
        if (meetsQuality(hit, pref)) return hit;
        if (!fallback || playUrlRank(hit) > playUrlRank(fallback)) fallback = hit;
      }
    } catch (e) {
      trace.push('v5/url+token: ' + (e && e.message ? e.message : String(e)));
    }
    if (song.vip || !fallback || playUrlRank(fallback) < 1) {
      try {
        hit = await resolveByTracker(song, dev, hash, session, trace);
        if (hit) {
          if (meetsQuality(hit, pref)) return hit;
          if (!fallback || playUrlRank(hit) > playUrlRank(fallback)) fallback = hit;
        }
      } catch (e) {
        trace.push('trackercdn v2+token: ' + (e && e.message ? e.message : String(e)));
      }
    }
    return fallback;
  }

  async function alignCatalogAudioId(song, pref) {
    var data = song && song.data && typeof song.data === 'object' ? song.data : {};
    if (pref === 'standard') return song;
    if (!data.kugouAuthTicket) return song;
    var hasHigh = !!(asText(data.kugouHqHash) || asText(data.kugouSqHash));
    if (!hasHigh) return song;
    var key = asText(song.id).toLowerCase();
    var cache = {};
    try {
      var stored = host.storage.get('fmcatalog.v2');
      if (stored && typeof stored === 'object') cache = stored;
    } catch (e) {}
    var now = Date.now();
    if (cache[key] && cache[key].id > 0 && (!cache[key].at || now - cache[key].at < 30 * 24 * 3600 * 1000)) {
      var copy = extend({}, song);
      copy.data = extend({}, data, { cloudAudioId: cache[key].id });
      return copy;
    }
    var title = asText(song.title);
    var artist = '';
    if (Array.isArray(song.artists) && song.artists.length) artist = asText(song.artists[0].name);
    var keyword = (title + ' ' + artist).trim();
    if (!keyword) return song;
    try {
      var result = await searchSongs(keyword, 1, 10);
      var match = null;
      for (var i = 0; i < result.items.length; i++) {
        var item = result.items[i];
        var id = asInt(item.data && item.data.cloudAudioId);
        if (!id) continue;
        var sameRef = asText(item.id).toLowerCase() === key;
        var sameHq = data.kugouHqHash && asText(item.data && item.data.kugouHqHash).toLowerCase() === asText(data.kugouHqHash).toLowerCase();
        var sameSq = data.kugouSqHash && asText(item.data && item.data.kugouSqHash).toLowerCase() === asText(data.kugouSqHash).toLowerCase();
        if (sameRef || sameHq || sameSq) { match = item; break; }
      }
      if (!match) return song;
      var matchedId = asInt(match.data && match.data.cloudAudioId);
      if (!matchedId) return song;
      cache[key] = { id: matchedId, at: now };
      try { host.storage.set('fmcatalog.v2', cache); } catch (e) {}
      var next = extend({}, song);
      next.data = extend({}, data, {
        cloudAudioId: matchedId,
        kugouHqHash: data.kugouHqHash || (match.data && match.data.kugouHqHash),
        kugouSqHash: data.kugouSqHash || (match.data && match.data.kugouSqHash)
      });
      return next;
    } catch (e) {
      return song;
    }
  }

  async function getAudioSource(song, preference) {
    var pref = normalizePref(preference);
    var hash = asText(song && song.id).toLowerCase();
    if (!hash) throw host.sources.error('playback', '酷狗曲目缺少 hash');
    var session = await ensureSession();
    if (session && (!session.token || !session.userid)) session = null;
    var trace = [];
    var effective = await alignCatalogAudioId(song, pref);
    var result = null;
    if (session) {
      result = await tryWithCredentials(effective, hash, session, pref, trace);
    } else {
      try {
        var dev0 = await loadDevice();
        result = await resolveByTracker(effective, dev0, hash, null, trace);
      } catch (e) {
        trace.push('trackercdn v2: ' + (e && e.message ? e.message : String(e)));
      }
    }
    if (!result) {
      try {
        result = await resolveBySongInfo(effective, hash, trace);
      } catch (e) {
        trace.push('getSongInfo: ' + (e && e.message ? e.message : String(e)));
      }
    }
    if (!result) {
      var hint = song.vip
        ? (session ? '这首歌要会员，账号里没拿到可用地址' : '这首歌要会员，登录酷狗账号后可以播放')
        : '拿不到播放地址';
      var reason = trace.join('；');
      throw host.sources.error('playback', reason ? hint + '（' + reason + '）' : hint);
    }
    var out = {
      url: result.url,
      format: result.format || 'mp3',
      headers: result.headers || { 'User-Agent': UA_PLAY }
    };
    if (result.bitrate) out.bitrate = result.bitrate;
    return out;
  }

  // ---------- 歌词 ----------

  async function decodeKrc(base64Text) {
    var bytes;
    try {
      bytes = await host.codec.base64.decode(String(base64Text).replace(/\s+/g, ''));
    } catch (e) {
      throw new Error('KRC 不是有效的 base64');
    }
    if (!bytes || bytes.length < 8) throw new Error('KRC 太短');
    if (bytes[0] !== 0x6b || bytes[1] !== 0x72 || bytes[2] !== 0x63 || bytes[3] !== 0x31) {
      throw new Error('不是 KRC 格式');
    }
    var zip = new Uint8Array(bytes.length - 4);
    for (var i = 0; i < zip.length; i++) {
      zip[i] = bytes[i + 4] ^ KRC_KEY[i % KRC_KEY.length];
    }
    var inflated;
    try {
      inflated = await host.codec.zlib.decompress(zip);
    } catch (e) {
      throw new Error('KRC 解压失败');
    }
    var text = (await host.codec.utf8.decode(inflated)).replace(/^\uFEFF/, '');
    if (!/(?:^|\n)\[\d+,\d+\]</.test(text)) throw new Error('KRC 里没有逐字数据');
    return text;
  }

  async function decodeLrc(base64Text) {
    var bytes = await host.codec.base64.decode(String(base64Text).replace(/\s+/g, ''));
    var text = (await host.codec.utf8.decode(bytes)).replace(/^\uFEFF/, '');
    if (!/\[\d{1,3}:\d{1,2}/.test(text)) throw new Error('LRC 里没有时间轴');
    return text;
  }

  function rankLyricCandidates(list, durationSec) {
    function weight(c) {
      var value = c.score;
      if (c.productFrom === '官方推荐歌词') value += 1000;
      if (c.krcType === 1) value += 100;
      var durMs = durationSec > 0 ? durationSec * 1000 : 0;
      if (durMs > 0 && c.durationMs > 0) {
        var gap = Math.abs(c.durationMs - durMs);
        if (gap <= 1200) value += 80;
        else if (gap >= 6000) value -= 500;
      }
      return value;
    }
    var ranked = list.slice();
    ranked.sort(function (a, b) { return weight(b) - weight(a); });
    return ranked;
  }

  async function downloadLyric(candidate, fmt) {
    var text;
    try {
      var res = await host.net.fetch(LYRIC_DOWNLOAD, {
        query: {
          ver: 1, client: 'pc', fmt: fmt, charset: 'utf8',
          id: candidate.id, accesskey: candidate.accessKey
        },
        headers: { 'User-Agent': UA_PLAY }, timeout: 12000
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      text = await res.text();
    } catch (e) {
      throw new Error('歌词下载失败');
    }
    try {
      var body = JSON.parse(text);
      if (body && typeof body === 'object' && typeof body.content === 'string' && body.content) {
        return body.content;
      }
    } catch (e) {}
    throw new Error('歌词下载无内容（' + fmt + '）');
  }

  async function getLyrics(song) {
    var hash = asText(song && song.id);
    if (!hash) return null;
    var body = await requestJson(LYRIC_SEARCH, {
      query: { ver: 1, man: 'yes', client: 'mobi', keyword: '', duration: '', hash: hash },
      headers: { 'User-Agent': UA_PLAY }, timeout: 12000
    }, '歌词搜索');
    if (!body || typeof body !== 'object') throw new Error('歌词搜索返回格式异常');
    var rawList = body.candidates;
    var candidates = [];
    if (Array.isArray(rawList)) {
      for (var i = 0; i < rawList.length; i++) {
        var item = rawList[i];
        if (!item || typeof item !== 'object') continue;
        if (item.id == null || item.accesskey == null) continue;
        candidates.push({
          id: String(item.id), accessKey: String(item.accesskey),
          song: asText(item.song), singer: asText(item.singer),
          durationMs: asInt(item.duration),
          score: typeof item.score === 'number' ? item.score : 0,
          krcType: asInt(item.krctype), productFrom: asText(item.product_from)
        });
      }
    }
    if (!candidates.length) return null;
    var durationSec = song.durationMs ? asNum(song.durationMs) / 1000 : 0;
    var ranked = rankLyricCandidates(candidates, durationSec);
    var lastError = '歌词下载失败';
    for (var j = 0; j < Math.min(4, ranked.length); j++) {
      var hit = ranked[j];
      try {
        var raw = await downloadLyric(hit, 'krc');
        return { raw: await decodeKrc(raw), format: 'krc' };
      } catch (e) {
        lastError = e && e.message ? e.message : String(e);
      }
      try {
        var lrcRaw = await downloadLyric(hit, 'lrc');
        return { raw: await decodeLrc(lrcRaw), format: 'lrc' };
      } catch (e2) {
        lastError = e2 && e2.message ? e2.message : String(e2);
      }
    }
    throw new Error(lastError);
  }

  // ---------- 账号云端：歌单 ----------

  function cloudHeaders(session) {
    return {
      'x-router': 'cloudlist.service.kugou.com',
      'Cookie': 'token=' + session.token + '; userid=' + session.userid
    };
  }

  function userIdInt(session) {
    return asInt(session.userid);
  }

  async function fetchCloudPlaylistRows(session) {
    var body = {
      userid: session.userid, token: session.token, total_ver: 979,
      type: 2, page: 1, pagesize: 100
    };
    var json = await postSigned(GW + '/v7/get_all_list', body, {
      headers: cloudHeaders(session),
      params: { plat: 1, userid: userIdInt(session), token: session.token },
      what: '酷狗账号歌单'
    });
    var data = json && json.data;
    var info = data && typeof data === 'object' ? data.info : null;
    if (json && json.status === 1 && Array.isArray(info)) return info;
    var detail = 'status=' + (json && json.status != null ? json.status : '-');
    if (isDeadResponse(json)) detail += ' 登录已失效';
    throw new Error('账号歌单没读到（' + detail + '）');
  }

  function cloudPlaylistFromRow(raw, userid) {
    var name = firstText([raw.name, raw.listname, raw.list_name]);
    var owner = firstText([raw.list_create_userid, raw.userid, raw.create_userid]);
    var pic = firstText([raw.pic, raw.list_pic, raw.img]);
    var listid = firstText([raw.listid, raw.list_id]);
    var gid = firstText([raw.global_collection_id, raw.gid]);
    var out = {
      id: listid || gid,
      name: name || '未命名歌单',
      trackCount: asInt(firstText([raw.count, raw.song_count, raw.list_count])),
      isOwn: !owner || owner === String(userid),
      isLiked: name.trim() === '我喜欢'
    };
    if (pic) out.coverUrl = httpsImage(pic) || null;
    if (gid) out.data = { gid: gid };
    return out;
  }

  async function getUserPlaylists() {
    var session = await requireSession();
    var rows = await fetchCloudPlaylistRows(session);
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i] || typeof rows[i] !== 'object') continue;
      var item = cloudPlaylistFromRow(rows[i], session.userid);
      if (item.id) out.push(item);
    }
    return out;
  }

  async function fetchCloudTracks(session, playlistId, page, pageSize) {
    var p = page && page > 0 ? page : 1;
    var size = pageSize && pageSize > 0 ? pageSize : 300;
    var listid = asText(playlistId);
    if (listid && !/^collection_/.test(listid)) {
      try {
        var body = {
          listid: /^\d+$/.test(listid) ? asInt(listid) : listid,
          userid: session.userid, type: 0, page: p, pagesize: size,
          area_code: 1, allplatform: 1, show_cover: 1, token: session.token
        };
        var json = await postSigned(GW + '/v4/get_list_all_file_v3', body, {
          headers: cloudHeaders(session), what: '酷狗歌单歌曲'
        });
        var rows = firstRowArray(json && json.data);
        if (rows.length) return rows;
      } catch (e) {}
    }
    var gids = [];
    if (/^collection_/.test(listid)) gids.push(listid);
    else if (listid) gids.push('collection_3_' + session.userid + '_' + listid + '_0');
    if (!gids.length) return [];
    var dev = await loadDevice();
    for (var g = 0; g < gids.length; g++) {
      try {
        var params = extend(await baseParams(dev), {
          area_code: 1, begin_idx: (p - 1) * size, plat: 1, type: 1, mode: 1,
          personal_switch: 1, extend_fields: 'abtags,hot_cmt,popularization',
          pagesize: size, global_collection_id: gids[g],
          token: session.token, userid: session.userid
        });
        var res = await getSigned(GW + '/pubsongs/v2/get_other_list_file_nofilt', params,
          cloudHeaders(session), UA_ANDROID, 12000, '酷狗歌单歌曲');
        var list = firstRowArray(res && res.data);
        if (list.length) return list;
      } catch (e) {}
    }
    return [];
  }

  async function getPlaylistTracks(playlistId, page, pageSize) {
    var session = await requireSession();
    var rows = await fetchCloudTracks(session, playlistId, page, pageSize);
    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var song = songFromRow(rows[i]);
      if (song) items.push(song);
    }
    return pageOf(items, items.length, rows.length >= (pageSize || 300));
  }

  async function getLikedSongs(page, pageSize) {
    var session = await requireSession();
    var lists = await getUserPlaylists();
    var liked = null;
    for (var i = 0; i < lists.length; i++) {
      if (lists[i].isLiked) { liked = lists[i]; break; }
    }
    if (!liked) return pageOf([], 0, false);
    return await getPlaylistTracks(liked.id, page, pageSize);
  }

  // ---------- 账号云端：每日推荐 / FM ----------

  async function fetchDailyRecommend(session) {
    var json = await postSigned(GW + '/everyday_song_recommend', {
      platform: 'android', userid: session.userid, clienttime: unixNow()
    }, {
      headers: { 'x-router': 'everydayrec.service.kugou.com' },
      what: '酷狗每日推荐'
    });
    return songsFromJson(json);
  }

  async function getDailySongs() {
    var session = await requireSession();
    return await fetchDailyRecommend(session);
  }

  // ---------- 推荐歌单（recommendations@1.getRecommendedPlaylists） ----------

  function recommendedPlaylistFromRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var gid = firstText([raw.global_collection_id, raw.gid, raw.collection_id]);
    var specialNum = firstPositiveInt([raw.specialid, raw.special_id, raw.specialId]);
    var name = plainText(firstText([raw.specialname, raw.special_name, raw.name, raw.title]));
    // 宿主打开公开歌单只走 data.gid（getPublicPlaylistTracks），只有 specialid
    // 的行虽然能显示但点开会失败，这里直接丢弃，避免出现死卡片。
    if (!gid || !name) return null;
    var id = gid;
    var cover = playlistCover(firstText([
      raw.imgurl, raw.img, raw.flexible_cover, raw.cover, raw.pic, raw.coverUrl
    ]));
    var creator = plainText(firstText([raw.nickname, raw.nick_name, raw.creator_name]));
    var description = plainText(firstText([raw.intro, raw.description, raw.desc]));
    if (description.length > 300) description = description.slice(0, 300);
    var trackCount = asInt(firstText([
      raw.song_count, raw.songcount, raw.track_count, raw.count
    ]));
    var playCount = asInt(firstText([
      raw.play_count, raw.playcount, raw.total_play_count, raw.listencount
    ]));
    return {
      id: id,
      name: name,
      coverUrl: cover,
      creator: creator,
      trackCount: trackCount,
      playCount: playCount,
      description: description,
      data: { gid: gid, specialid: specialNum }
    };
  }

  // 酷狗「推荐歌单」接口（specialrec.service/v2/special_recommend）：
  // 带账号 cookie 时按当前账号口味下发；推荐卡片带 global_collection_id，
  // 打开时由 search@1.getPlaylistTracks 用 data.gid 读取曲目。
  async function getRecommendedPlaylists() {
    var session = await requireSession();
    var dev = await loadDevice();
    var clienttime = unixNow();
    var body = {
      appid: APP_ID,
      mid: dev.mid,
      clientver: CLIENT_VER,
      platform: 'android',
      clienttime: String(clienttime),
      userid: session.userid,
      module_id: 1,
      page: 1,
      pagesize: 20,
      key: await md5Hex(String(APP_ID) + ANDROID_SALT + CLIENT_VER + clienttime),
      special_recommend: {
        withtag: 1,
        withsong: 0,
        sort: 1,
        ugc: 1,
        is_selected: 0,
        withrecommend: 1,
        area_code: 1,
        categoryid: 0
      },
      req_multi: 1,
      retrun_min: 5,
      return_special_falg: 1
    };
    var json = await postSigned(GW + '/v2/special_recommend', body, {
      headers: extend({ 'x-router': 'specialrec.service.kugou.com' }, {
        'Cookie': 'token=' + session.token + '; userid=' + session.userid
      }),
      // body.key 用同一个 clienttime 计算，query 也固定用它，避免跨秒时两处不一致。
      params: { clienttime: String(clienttime) },
      what: '酷狗推荐歌单'
    });
    if (isDeadResponse(json)) {
      throw host.sources.error('auth-required', '酷狗登录已失效，请重新登录');
    }
    if (!json || typeof json !== 'object' ||
        (json.status != null && asInt(json.status) !== 1) ||
        (json.error_code != null && asInt(json.error_code) !== 0)) {
      var detail = json && (json.error_code != null ? json.error_code : json.status);
      throw new Error('酷狗推荐歌单没读到（' + (detail != null ? detail : '未知错误') + '）');
    }
    var data = json.data && typeof json.data === 'object' ? json.data : {};
    var rows = Array.isArray(data.special_list) ? data.special_list
      : (Array.isArray(data.info) ? data.info : (Array.isArray(data.list) ? data.list : []));
    var out = [];
    var seen = {};
    for (var i = 0; i < rows.length; i++) {
      var item = recommendedPlaylistFromRow(rows[i]);
      if (!item) continue;
      var special = item.data && item.data.specialid ? 'special:' + item.data.specialid : '';
      if (seen[item.id] || (special && seen[special])) continue;
      seen[item.id] = true;
      if (special) seen[special] = true;
      out.push(item);
      if (out.length >= 12) break;
    }
    return out;
  }

  async function getFmChannels() {
    return [
      { id: 'normal', name: '智能红心' },
      { id: 'small', name: '小众' },
      { id: 'classic', name: '经典' },
      { id: 'hot', name: '热门' },
      { id: 'vip', name: 'VIP' }
    ];
  }

  async function fetchPersonalFm(session, opts) {
    opts = opts || {};
    var dev = await loadDevice();
    var clienttime = unixNow();
    var hasFeedback = !!opts.feedbackHash;
    var action = hasFeedback ? (opts.feedbackGarbage ? 'garbage' : 'play') : (opts.action || 'login');
    var body = {
      userid: userIdInt(session), appid: APP_ID, clienttime: String(clienttime),
      mid: dev.mid, action: action, recommend_source_locked: 0, song_pool_id: 0,
      callerid: 0, m_type: 0, platform: 'android', area_code: 1,
      mode: opts.mode || 'normal', playlist_ver: 2, vip_type: 0, vip_flags: 0,
      remain_songcnt: Math.max(0, opts.remain || 0), clientver: CONCEPT_VER,
      key: await md5Hex(String(APP_ID) + ANDROID_SALT + CONCEPT_VER + clienttime),
      fakem: 'ca981cfc583a4c37f28d2d49000013c16a0a', token: session.token
    };
    if (hasFeedback) {
      body.hash = String(opts.feedbackHash).toLowerCase();
      body.songid = String(opts.feedbackSongId || 0);
      body.playtime = Math.max(0, Math.round(opts.feedbackPlaytime || 0));
      if (opts.feedbackOverplay) body.is_overplay = 1;
      if (curFmMark) body.cur_mark = curFmMark;
    }
    var json = await postSigned(GW + '/persnfm.service/v2/personal_recommend', body, {
      headers: { 'Cookie': 'token=' + session.token + '; userid=' + session.userid },
      appid: APP_ID, clientver: CONCEPT_VER, salt: ANDROID_SALT, ua: UA_CONCEPT,
      timeout: 15000, what: '酷狗私人 FM'
    });
    if (json && json.data && typeof json.data === 'object' && asText(json.data.cur_mark)) {
      curFmMark = asText(json.data.cur_mark);
    }
    return songsFromJson(json);
  }

  async function fetchStyleCard(session, cardId) {
    var dev = await loadDevice();
    var clienttime = Date.now();
    var fakem = '60f7ebf1f812edbac3c63a7310001701760f';
    var body = {
      appid: APP_ID, clientver: CLIENT_VER, platform: 'android', clienttime: clienttime,
      userid: userIdInt(session),
      key: await md5Hex(String(APP_ID) + ANDROID_SALT + CLIENT_VER + clienttime),
      fakem: fakem, area_code: 1, mid: dev.mid, uuid: '-', client_playlist: [],
      u_info: 'a0c35cd40af564444b5584c2754dedec'
    };
    var json = await postSigned(GW + '/singlecardrec.service/v1/single_card_recommend', body, {
      params: { card_id: cardId, fakem: fakem, area_code: 1, platform: 'ios' },
      what: '酷狗风格卡'
    });
    return songsFromJson(json);
  }

  async function getFmTracks(channelId) {
    var session = await requireSession();
    var mode = asText(channelId) || 'normal';
    var tracks;
    if (mode === 'normal' || mode === 'small') {
      tracks = await fetchPersonalFm(session, { action: 'login', mode: mode });
    } else {
      var cardId = mode === 'classic' ? 2 : (mode === 'hot' ? 3 : (mode === 'vip' ? 6 : 2));
      tracks = await fetchStyleCard(session, cardId);
    }
    return pageOf(tracks, tracks.length, false);
  }

  async function reportFmFeedback(song, feedback) {
    var session = await requireSession();
    feedback = feedback || {};
    var garbage = feedback.garbage === true || feedback.action === 'garbage';
    var data = song && song.data && typeof song.data === 'object' ? song.data : {};
    var tracks = await fetchPersonalFm(session, {
      feedbackHash: song ? song.id : '',
      feedbackPlaytime: asNum(feedback.playtime),
      feedbackOverplay: feedback.overplay === true,
      feedbackGarbage: garbage,
      feedbackSongId: asInt(data.cloudAudioId),
      remain: asInt(feedback.remain),
      mode: asText(feedback.mode) || 'normal'
    });
    return tracks;
  }

  // ---------- 账号云端：写入 ----------

  function artistsText(song) {
    if (Array.isArray(song.artists) && song.artists.length) {
      var names = [];
      for (var i = 0; i < song.artists.length; i++) {
        var n = song.artists[i] && asText(song.artists[i].name);
        if (n) names.push(n);
      }
      if (names.length) return names.join('、');
    }
    return '未知歌手';
  }

  async function ensureKugouSong(song, session) {
    var d = song && song.data && typeof song.data === 'object' ? song.data : {};
    var source = asText(song && song.source);
    var ref = asText(song && song.id);
    var needMatch = !ref || (source && source !== SOURCE_ID) || !d.cloudAudioId;
    if (needMatch) {
      var keyword = (asText(song.title) + ' ' + artistsText(song)).trim();
      if (keyword) {
        try {
          var found = await searchSongs(keyword, 1, 10);
          if (found.items.length) {
            return found.items[0];
          }
        } catch (e) {}
      }
    }
    if (!ref) throw new Error('酷狗里没找到同款，换一首试试');
    return song;
  }

  function ensureOk(json, what) {
    if (!json) throw new Error(what + '失败：没有回包');
    if (json.status === 1 || json.error_code === 0) return;
    var detail = firstText([json.error, json.msg]);
    throw new Error(what + '失败' + (json.error_code != null ? '（' + json.error_code + '）' : '') + (detail ? '：' + detail : ''));
  }

  async function addSongsToCloudList(session, listid, song) {
    var d = song && song.data && typeof song.data === 'object' ? song.data : {};
    var body = {
      userid: session.userid, token: session.token,
      listid: /^\d+$/.test(String(listid)) ? asInt(listid) : listid,
      list_ver: 0, type: 0, slow_upload: 1, scene: 'false;null',
      data: [{
        number: 1,
        name: (asText(song.title) + ' - ' + artistsText(song)).trim(),
        hash: asText(song.id), size: 0, sort: 0, timelen: 0, bitrate: 0,
        album_id: asInt(d.albumId), mixsongid: asInt(d.cloudAudioId)
      }]
    };
    var json = await postSigned(GW + '/cloudlist.service/v6/add_song', body, {
      params: {
        last_time: unixNow(), last_area: 'gztx',
        userid: userIdInt(session), token: session.token
      },
      what: '往歌单加歌'
    });
    ensureOk(json, '往歌单加歌');
  }

  async function removeSongsFromCloudList(session, listid, fileids) {
    if (!fileids.length) return;
    var data = [];
    for (var i = 0; i < fileids.length; i++) {
      data.push({ fileid: /^\d+$/.test(String(fileids[i])) ? asInt(fileids[i]) : fileids[i] });
    }
    var body = {
      listid: /^\d+$/.test(String(listid)) ? asInt(listid) : listid,
      userid: session.userid, data: data, type: 0, token: session.token, list_ver: 0
    };
    var json = await postSigned(GW + '/v4/delete_songs', body, {
      headers: cloudHeaders(session), what: '从歌单移除'
    });
    ensureOk(json, '从歌单移除');
  }

  async function createCloudPlaylist(session, name) {
    var body = {
      userid: session.userid, token: session.token, total_ver: 0, name: name,
      type: 0, source: 1, is_pri: 0, list_create_userid: session.userid,
      list_create_listid: 0, list_create_gid: '', from_shupinmv: 0
    };
    var json = await postSigned(GW + '/cloudlist.service/v5/add_list', body, {
      params: {
        last_time: unixNow(), last_area: 'gztx',
        userid: userIdInt(session), token: session.token
      },
      what: '新建歌单'
    });
    ensureOk(json, '新建歌单');
    var data = json && json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? json.data : {};
    var listid = firstText([data.listid, data.list_id]);
    var gid = firstText([data.global_collection_id, data.gid]);
    if (!listid && !gid) {
      // 服务端 add_list 的回包不一定带新歌单 id，重新拉一次账号歌单按名字找最新的那个。
      try {
        var rows = await fetchCloudPlaylistRows(session);
        var found = null;
        for (var i = rows.length - 1; i >= 0; i--) {
          var row = rows[i];
          if (!row || typeof row !== 'object') continue;
          if (firstText([row.name, row.listname, row.list_name]) !== name) continue;
          var item = cloudPlaylistFromRow(row, session.userid);
          if (item && item.id) { found = item; break; }
        }
        if (found) {
          found.name = name;
          found.trackCount = 0;
          found.isOwn = true;
          found.isLiked = false;
          return found;
        }
      } catch (e) {}
    }
    var out = { id: listid || gid, name: name, trackCount: 0, isOwn: true, isLiked: false };
    if (gid) out.data = { gid: gid };
    return out;
  }

  async function matchingFileid(session, listid, song, rows) {
    var ref = asText(song && song.id).toLowerCase();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object') continue;
      var hash = asText(row.hash != null ? row.hash : (row.audio_info && row.audio_info.hash)).toLowerCase();
      if (hash && ref && hash === ref) {
        var fileid = firstText([row.fileid, row.file_id]);
        if (fileid) return fileid;
      }
    }
    var d = song && song.data && typeof song.data === 'object' ? song.data : {};
    return asText(d.cloudFileid);
  }

  async function likeSong(song, liked) {
    var session = await requireSession();
    var lists = await getUserPlaylists();
    var likedList = null;
    for (var i = 0; i < lists.length; i++) {
      if (lists[i].isLiked) { likedList = lists[i]; break; }
    }
    if (!likedList) throw new Error('账号里没找到「我喜欢」歌单');
    var rows = await fetchCloudTracks(session, likedList.id, 1, 300);
    if (liked) {
      var matched = await ensureKugouSong(song, session);
      var exists = false;
      for (var j = 0; j < rows.length; j++) {
        var row = rows[j];
        var h = asText(row && (row.hash != null ? row.hash : (row.audio_info && row.audio_info.hash))).toLowerCase();
        if (h && h === asText(matched.id).toLowerCase()) { exists = true; break; }
      }
      if (exists) return { changed: false, song: matched };
      await addSongsToCloudList(session, likedList.id, matched);
      return { changed: true, song: matched };
    }
    var fileid = await matchingFileid(session, likedList.id, song, rows);
    if (!fileid) throw new Error('云端没找到这首歌，刷新后再试');
    await removeSongsFromCloudList(session, likedList.id, [fileid]);
    return { changed: true };
  }

  async function addSongToPlaylist(playlistId, song) {
    var session = await requireSession();
    var rows = await fetchCloudTracks(session, playlistId, 1, 300);
    var matched = await ensureKugouSong(song, session);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var h = asText(row && (row.hash != null ? row.hash : (row.audio_info && row.audio_info.hash))).toLowerCase();
      if (h && h === asText(matched.id).toLowerCase()) return { changed: false, song: matched };
    }
    await addSongsToCloudList(session, playlistId, matched);
    return { changed: true, song: matched };
  }

  async function removeSongFromPlaylist(playlistId, song) {
    var session = await requireSession();
    var rows = await fetchCloudTracks(session, playlistId, 1, 300);
    var fileid = await matchingFileid(session, playlistId, song, rows);
    if (!fileid) throw new Error('云端没找到这首歌，刷新后再试');
    await removeSongsFromCloudList(session, playlistId, [fileid]);
    return null;
  }

  async function createPlaylist(name) {
    var session = await requireSession();
    var clean = asText(name);
    if (!clean) throw new Error('歌单名不能为空');
    return await createCloudPlaylist(session, clean);
  }

  async function deletePlaylist(playlistId) {
    var session = await requireSession();
    var dev = await loadDevice();
    var num = /^\d+$/.test(String(playlistId)) ? asInt(playlistId) : playlistId;
    var pool = '0123456789abcdefghijklmnopqrstuvwxyz';
    var rnd = await host.crypto.randomBytes(6);
    var aes = '';
    for (var i = 0; i < 6; i++) aes += pool[rnd[i] % pool.length];
    var digest = await md5Hex(aes);
    var keyHex = digest.substring(0, 16);
    var ivHex = digest.substring(16, 32);
    var plain = JSON.stringify({ listid: num, total_ver: 0, type: 1 });
    var dataStr = await host.crypto.aes.encrypt(plain, keyHex, {
      mode: 'cbc', iv: ivHex, padding: true, output: 'base64'
    });
    var p = await host.crypto.rsa.encrypt(JSON.stringify({
      aes: aes, uid: String(session.userid || ''), token: session.token
    }), RSA_LITE_MODULUS, { padding: 'pkcs1', output: 'hex' });
    p = String(p || '').toUpperCase();
    var clienttime = unixNow();
    var key = await md5Hex(String(APP_ID) + ANDROID_SALT + CLIENT_VER + clienttime);
    var query = {
      dfid: dev.dfid, mid: dev.mid, uuid: '-', appid: APP_ID, clientver: CLIENT_VER,
      clienttime: clienttime, token: session.token, userid: userIdInt(session),
      last_area: 'gztx', last_time: clienttime, p: p, key: key
    };
    query.signature = await signSorted(ANDROID_SALT, query, dataStr);
    var res;
    try {
      res = await host.net.fetch(GW + '/v2/delete_list', {
        method: 'POST',
        query: query,
        body: dataStr,
        headers: {
          'Content-Type': 'application/json;charset=utf-8',
          'x-router': 'cloudlist.service.kugou.com',
          'User-Agent': UA_ANDROID
        },
        timeout: 15000
      });
    } catch (e) {
      throw new Error('删除歌单：' + (e && e.message ? e.message : String(e)));
    }
    if (!res.ok) throw new Error('删除歌单失败（HTTP ' + res.status + '）');
    var bytes = await res.bytes();
    var text = '';
    try {
      text = await host.crypto.aes.decrypt(bytes, keyHex, {
        mode: 'cbc', iv: ivHex, padding: true, output: 'utf8'
      });
    } catch (e) {
      text = '';
    }
    if (!text) text = await host.codec.utf8.decode(bytes);
    var json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('删除歌单返回格式异常');
    }
    ensureOk(json, '删除歌单');
    return null;
  }

  // ---------- 歌曲评论 ----------

  var COMMENT_CODE = 'fc4be23b4e972707f36b8a828a93ba8a';
  var COMMENT_MAX_LENGTH = 140;
  var commentResourceCache = {};
  var commentParentCache = {};

  function commentAuthError() {
    return host.sources.error('auth-required', '酷狗登录已失效，请重新登录');
  }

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

  function commentInt(value) {
    if (typeof value === 'number' && isFinite(value) && value >= 0) return Math.trunc(value);
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return parseInt(value.trim(), 10);
    return null;
  }

  function commentTimeMs(value) {
    var text = asText(value);
    var m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(text);
    if (!m) return 0;
    return Date.UTC(
      asInt(m[1]), asInt(m[2]) - 1, asInt(m[3]),
      asInt(m[4]) - 8, asInt(m[5]), asInt(m[6])
    );
  }

  function commentMixSongId(song) {
    var d = song && song.data && typeof song.data === 'object' ? song.data : {};
    var id = firstPositiveInt([
      d.cloudAudioId, d.mixsongid, d.mixSongId, d.mix_song_id, d.album_audio_id
    ]);
    return id > 0 ? String(id) : '';
  }

  function commentHash(song) {
    var d = song && song.data && typeof song.data === 'object' ? song.data : {};
    var candidates = [
      song && song.id,
      d.hash, d.kugouHash,
      song && song.ref,
      d.kugouHqHash, d.kugouSqHash
    ];
    for (var i = 0; i < candidates.length; i++) {
      var value = asText(candidates[i]);
      if (value && !/^\d+$/.test(value)) return value;
    }
    return '';
  }

  function commentSongTitle(song) {
    return asText(song && song.title) || '未知歌曲';
  }

  function commentSongArtists(song) {
    if (!song || !Array.isArray(song.artists)) return '';
    var names = [];
    for (var i = 0; i < song.artists.length; i++) {
      var item = song.artists[i];
      var name = item && typeof item === 'object' ? asText(item.name) : asText(item);
      if (name) names.push(name);
    }
    return names.join(' / ');
  }

  function commentFallbackName(song) {
    var artist = commentSongArtists(song);
    var title = commentSongTitle(song);
    return artist ? artist + ' - ' + title : title;
  }

  function commentPageNumber(cursor) {
    var page = asInt(cursor);
    return page > 0 ? page : 1;
  }

  function commentFail(what, body) {
    var deadCode = body && body.err_code != null ? String(body.err_code) : '';
    if (body && isDeadResponse(body)) throw commentAuthError();
    if (deadCode === '20017' || deadCode === '20018' || deadCode === '35005') {
      throw commentAuthError();
    }
    var detail = firstText([body && body.msg, body && body.message, body && body.error]);
    var code = body && body.err_code != null ? body.err_code : (body && body.error_code);
    var suffix = code != null && String(code) !== '0' && String(code) !== ''
      ? '（' + code + '）'
      : '';
    var message = what + '失败' + suffix + (detail ? '：' + detail : '');
    if (String(code) === '20028' || /频繁|太快|稍后再试/.test(detail || '')) {
      throw host.sources.error('rate-limited', message);
    }
    throw host.sources.error('plugin-error', message);
  }

  function commentEnsureOk(body, what) {
    if (!body || typeof body !== 'object') {
      throw host.sources.error('plugin-error', what + '失败：没有回包');
    }
    if (body.status === 1 || body.err_code === 0 || body.error_code === 0) return;
    commentFail(what, body);
  }

  function commentDto(item, session, parentId) {
    if (!item || typeof item !== 'object') return null;
    var id = firstText([item.id, item.comment_id]);
    var content = asText(item.content);
    if (!id || !content) return null;
    var userId = firstText([
      item.user_id,
      item.udetail && typeof item.udetail === 'object' ? item.udetail.user_id : ''
    ]);
    var nickname = asText(item.user_name);
    var avatar = httpsImage(item.user_pic) || '';
    var like = item.like && typeof item.like === 'object' ? item.like : {};
    var likeCount = commentInt(like.count != null ? like.count : like.likenum);
    var replyRaw = item.reply_num != null ? item.reply_num : item.comments_num;
    var replyCount = commentInt(replyRaw);
    var dto = {
      id: id,
      content: content,
      user: {
        id: userId,
        nickname: nickname,
        avatarUrl: avatar
      },
      createdAtMs: commentTimeMs(item.addtime),
      canDelete: false
    };
    if (likeCount != null) dto.likedCount = likeCount;
    if (typeof like.haslike === 'boolean') dto.liked = like.haslike;
    if (replyCount != null) dto.replyCount = replyCount;
    var replyNick = firstText([item.puser]);
    var replyContent = firstText([item.pcontent]);
    if (replyNick || replyContent) {
      dto.replyTo = {
        commentId: asText(item.pid),
        nickname: replyNick,
        content: replyContent
      };
    }
    if (session && userId && String(userId) === String(session.userid)) {
      dto.canDelete = true;
    }
    if (parentId) commentParentCache[id] = String(parentId);
    return dto;
  }

  function commentStoreResource(mixKey, body, song) {
    if (!mixKey || !body || typeof body !== 'object') return null;
    var list = Array.isArray(body.list) ? body.list : [];
    var first = list.length && list[0] && typeof list[0] === 'object' ? list[0] : {};
    var specialId = firstText([body.childrenid, first.special_child_id]);
    if (!specialId) return null;
    var name = firstText([
      first.special_child_name,
      first.song_show_text,
      body.song_show_text,
      commentFallbackName(song)
    ]);
    var resource = { id: specialId, name: name || commentFallbackName(song) };
    commentResourceCache[mixKey] = resource;
    return resource;
  }

  async function fetchCommentRank(song, mixKey, page, pageSize, sort) {
    var dev = await loadDevice();
    var hash = commentHash(song);
    var query = extend({}, await baseParams(dev), {
      ver: 10,
      code: COMMENT_CODE,
      mixsongid: mixKey,
      extdata: hash,
      schash: hash,
      p: page,
      pagesize: pageSize,
      ret_relativity_label: 1,
      ret_images: 1,
      hidden_cmt: 1,
      reply_version: 3
    });
    query.signature = await signSorted(ANDROID_SALT, query);
    var path = sort === 'latest' ? '/r/v1/rank/newest' : '/r/v1/rank/topliked';
    var body = await requestJson(GW + path, {
      query: query,
      headers: {
        'User-Agent': UA_CONCEPT,
        'x-router': 'm.comment.service.kugou.com',
        dfid: dev.dfid,
        mid: dev.mid,
        clienttime: String(query.clienttime)
      },
      timeout: 15000
    }, '加载酷狗评论');
    return body;
  }

  async function resolveCommentResource(song, mixKey) {
    var cached = commentResourceCache[mixKey];
    if (cached && cached.id) return cached;
    var body;
    try {
      body = await fetchCommentRank(song, mixKey, 1, 1, 'latest');
    } catch (e) {
      throw e;
    }
    commentEnsureOk(body, '获取评论入口');
    var resource = commentStoreResource(mixKey, body, song);
    if (!resource || !resource.id) {
      throw host.sources.error('plugin-error', '暂时拿不到这首歌的评论入口，过会儿再试');
    }
    return resource;
  }

  async function getComments(song, sort, cursor, limit) {
    var mixKey = commentMixSongId(song);
    if (!mixKey) {
      throw host.sources.error('plugin-error', '当前歌曲缺少评论所需的信息');
    }
    var pageSize = Math.max(1, Math.min(50, asInt(limit) || 20));
    var page = commentPageNumber(cursor);
    var body = await fetchCommentRank(song, mixKey, page, pageSize, sort);
    commentEnsureOk(body, '加载酷狗评论');
    var session = await ensureSession();
    var rawList = Array.isArray(body.list) ? body.list : [];
    var items = [];
    for (var i = 0; i < rawList.length; i++) {
      var dto = commentDto(rawList[i], session, '');
      if (dto) items.push(dto);
    }
    commentStoreResource(mixKey, body, song);
    var total = commentInt(body.count);
    if (total == null) total = commentInt(body.combine_count);
    var hasMore = items.length > 0 && (total != null ? page * pageSize < total : rawList.length >= pageSize);
    return {
      items: items,
      nextCursor: hasMore ? String(page + 1) : '',
      hasMore: hasMore,
      total: total
    };
  }

  async function getReplies(song, commentId, cursor, limit) {
    var parentId = asText(commentId);
    if (!parentId) throw commentInvalidError('回复目标不存在，请刷新评论后再试');
    var mixKey = commentMixSongId(song);
    if (!mixKey) {
      throw host.sources.error('plugin-error', '当前歌曲缺少评论所需的信息');
    }
    var pageSize = Math.max(1, Math.min(50, asInt(limit) || 10));
    var page = commentPageNumber(cursor);
    var resource = await resolveCommentResource(song, mixKey);
    var dev = await loadDevice();
    var query = extend({}, await baseParams(dev), {
      code: COMMENT_CODE,
      childrenid: resource.id,
      tid: parentId,
      mixsongid: mixKey,
      need_show_image: 1,
      p: page,
      pagesize: pageSize,
      show_classify: 1,
      show_hotword_list: 1
    });
    query.signature = await signSorted(ANDROID_SALT, query);
    // 楼层回复列表不能带 comment 路由头，带上会被网关拒绝（Access Deny）。
    var body = await requestJson(GW + '/mcomment/v1/hot_replylist', {
      method: 'POST',
      query: query,
      headers: {
        'User-Agent': UA_CONCEPT,
        dfid: dev.dfid,
        mid: dev.mid,
        clienttime: String(query.clienttime)
      },
      timeout: 15000
    }, '加载酷狗回复');
    commentEnsureOk(body, '加载酷狗回复');
    var session = await ensureSession();
    var rawList = Array.isArray(body.list) ? body.list : [];
    var items = [];
    for (var i = 0; i < rawList.length; i++) {
      var dto = commentDto(rawList[i], session, parentId);
      if (dto) items.push(dto);
    }
    var total = commentInt(body.comments_num);
    var hasMore = items.length > 0 && (total != null ? page * pageSize < total : rawList.length >= pageSize);
    return {
      items: items,
      nextCursor: hasMore ? String(page + 1) : '',
      hasMore: hasMore,
      total: total
    };
  }

  function commentWriteHeaders(dev, clienttime, session, hasJsonBody) {
    var headers = {
      'User-Agent': UA_CONCEPT,
      'x-router': 'm.comment.service.kugou.com',
      dfid: dev.dfid,
      mid: dev.mid,
      clienttime: String(clienttime)
    };
    if (hasJsonBody) headers['Content-Type'] = 'application/json; charset=UTF-8';
    if (session) {
      headers.Cookie = 'token=' + session.token + '; userid=' + session.userid +
        '; dfid=' + dev.dfid + '; KUGOU_API_MID=' + dev.mid;
    }
    return headers;
  }

  async function requireCommentSession() {
    var session = await ensureSession();
    if (!session || !session.token || !session.userid) {
      throw host.sources.error('auth-required', '请先登录酷狗账号');
    }
    return session;
  }

  function commentParamKey(clienttime, mid, extra) {
    return md5Hex(String(APP_ID) + ANDROID_SALT + String(CONCEPT_CLIENT_VER) +
      String(clienttime) + mid + (extra || ''));
  }

  async function postComment(song, content) {
    var text = normalizeCommentContent(content);
    var session = await requireCommentSession();
    var mixKey = commentMixSongId(song);
    if (!mixKey) {
      throw host.sources.error('plugin-error', '当前歌曲缺少评论所需的信息');
    }
    var resource = await resolveCommentResource(song, mixKey);
    var dev = await loadDevice();
    var clienttime = unixNow();
    var mid = dev.mid;
    var data = JSON.stringify({
      data: {
        content: text,
        album_audio_id: asInt(mixKey),
        title: commentSongTitle(song),
        images: []
      }
    });
    var key = await commentParamKey(clienttime, mid, data);
    var query = {
      r: 'commentsv3/add',
      code: COMMENT_CODE,
      childrenid: resource.id,
      childrenname: resource.name,
      kugouid: String(session.userid),
      ver: 6,
      clienttoken: session.token,
      appid: APP_ID,
      clientver: CONCEPT_CLIENT_VER,
      mid: mid,
      clienttime: clienttime,
      key: key,
      uuid: '-',
      dfid: dev.dfid
    };
    var body = await requestJson(GW + '/index.php', {
      method: 'POST',
      query: query,
      body: data,
      headers: commentWriteHeaders(dev, clienttime, session, true),
      timeout: 15000
    }, '发表酷狗评论');
    commentEnsureOk(body, '发表酷狗评论');
    return { comment: null };
  }

  async function postReply(song, commentId, content) {
    var parentId = asText(commentId);
    if (!parentId) throw commentInvalidError('回复目标不存在，请刷新评论后再试');
    var text = normalizeCommentContent(content);
    var session = await requireCommentSession();
    var mixKey = commentMixSongId(song);
    if (!mixKey) {
      throw host.sources.error('plugin-error', '当前歌曲缺少评论所需的信息');
    }
    var resource = await resolveCommentResource(song, mixKey);
    var dev = await loadDevice();
    var clienttime = unixNow();
    var mid = dev.mid;
    var query = {
      r: 'commentsv2/reply',
      code: COMMENT_CODE,
      childrenid: resource.id,
      childrenname: resource.name,
      kugouid: String(session.userid),
      ver: 6,
      clienttoken: session.token,
      appid: APP_ID,
      clientver: CONCEPT_CLIENT_VER,
      mid: mid,
      clienttime: clienttime,
      key: await commentParamKey(clienttime, mid, ''),
      uuid: '-',
      dfid: dev.dfid,
      content: text,
      tid: parentId,
      is_t: 1,
      pid: 0
    };
    var body = await requestJson(GW + '/index.php', {
      method: 'POST',
      query: query,
      headers: commentWriteHeaders(dev, clienttime, session, false),
      timeout: 15000
    }, '回复酷狗评论');
    commentEnsureOk(body, '回复酷狗评论');
    return { comment: null };
  }

  async function deleteComment(song, commentId) {
    var cid = asText(commentId);
    if (!cid) throw commentInvalidError('评论不存在');
    var session = await requireCommentSession();
    var mixKey = commentMixSongId(song);
    if (!mixKey) {
      throw host.sources.error('plugin-error', '当前歌曲缺少评论所需的信息');
    }
    var resource = await resolveCommentResource(song, mixKey);
    var dev = await loadDevice();
    var clienttime = unixNow();
    var mid = dev.mid;
    var query = {
      r: 'commentsv2/delcomment',
      code: COMMENT_CODE,
      childrenid: resource.id,
      cid: cid,
      kugouid: String(session.userid),
      ver: 6,
      clienttoken: session.token,
      appid: APP_ID,
      clientver: CONCEPT_CLIENT_VER,
      mid: mid,
      clienttime: clienttime,
      key: await commentParamKey(clienttime, mid, ''),
      uuid: '-',
      dfid: dev.dfid
    };
    if (commentParentCache[cid]) query.tid = commentParentCache[cid];
    var body = await requestJson(GW + '/index.php', {
      method: 'GET',
      query: query,
      headers: commentWriteHeaders(dev, clienttime, session, false),
      timeout: 15000
    }, '删除酷狗评论');
    commentEnsureOk(body, '删除酷狗评论');
    delete commentParentCache[cid];
    return { deleted: true };
  }

  // ---------- 注册能力 ----------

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
        timeoutMs: 60000,
        getAudioSource: getAudioSource
      },
      'lyrics@1': { getLyrics: getLyrics },
      'auth@1': {
        getLoginMethods: getLoginMethods,
        createQrLogin: createQrLogin,
        pollQrLogin: pollQrLogin,
        sendSmsCode: sendSmsCode,
        smsLogin: smsLogin,
        refreshSession: refreshSession,
        claimDailyVip: claimDailyVip,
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
        getFmTracks: getFmTracks,
        reportFmFeedback: reportFmFeedback,
        getRecommendedPlaylists: getRecommendedPlaylists
      },
      'comments@1': {
        getComments: getComments,
        getReplies: getReplies,
        postComment: postComment,
        postReply: postReply,
        deleteComment: deleteComment
      },
      'mutations@1': {
        likeSong: likeSong,
        editDislikes: editDislikes,
        getDislikes: getDislikes,
        addSongToPlaylist: addSongToPlaylist,
        removeSongFromPlaylist: removeSongFromPlaylist,
        createPlaylist: createPlaylist,
        deletePlaylist: deletePlaylist
      }
    }
  });

  return {
    dispose: function () {}
  };
};