'use strict';

// 可颂官方插件：网易云音乐（搜索 / 取流 / 歌词 / 账号资料库 / 推荐 / 云端写入）。
// 接口协议独立实现（eapi 加密请求层），手机号登录走官方移动版网页。
module.exports.activate = function (host) {
  var SOURCE_ID = 'netease';
  var EAPI_HOST = 'https://interface.music.163.com';
  var PC_EAPI_HOST = 'https://interfacepc.music.163.com';
  var PC_APPVER = '3.1.40.205461';
  var PC_OSVER = 'Microsoft-Windows-11-Enterprise-Edition-build-26200-64bit';
  var PC_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Chrome/120.0.0.0 Safari/537.36';
  var EAPI_KEY = 'e82ckenh8dichen8';
  var EAPI_SEP = '-36cd479b6b5-';
  var COOKIE_DOMAIN = 'interface.music.163.com';
  var WEAPI_HOST = 'https://music.163.com';
  var WEAPI_IV = '0102030405060708';
  var WEAPI_PRESET_KEY = '0CoJUm6Qyw8W8jud';
  var WEAPI_BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  var WEAPI_PUBLIC_KEY =
    '-----BEGIN PUBLIC KEY-----\n' +
    'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB\n' +
    '-----END PUBLIC KEY-----';
  var WEAPI_UA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Chrome/124.0.0.0 Safari/537.36';
  // 移动版登录页只保留手机号登录，不再展示二维码、客户端下载和其他登录方式。
  var WEB_LOGIN_URL = 'https://music.163.com/m/login';
  var WEB_LOGIN_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 ' +
    '(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  var UA =
    'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.17.204416';
  var APPVER = '3.1.17.204416';
  var VERSIONCODE = '140';
  var DEVICE_ID_RE = /^[0-9A-F]{52}$/;
  var PLAYLISTS_KEY = 'playlists.v1';
  // 私人漫游可选项目录：听歌模式与场景模式都走同一个 /api/v1/radio/get，
  // 只是请求体带 mode（场景再带 subMode）；非法值服务端会静默按默认推荐，所以插件侧做白名单。
  var FM_MODES = [
    { id: 'mode:DEFAULT', name: '默认模式', hint: '沿着当前口味推荐', mode: 'DEFAULT', subMode: '' },
    { id: 'mode:FAMILIAR', name: '熟悉模式', hint: '常听与相似歌曲', mode: 'FAMILIAR', subMode: '' },
    { id: 'mode:EXPLORE', name: '探索模式', hint: '偏好的曲风与潜力新歌', mode: 'EXPLORE', subMode: '' },
  ];
  var FM_SCENES = [
    { id: 'scene:EXERCISE', name: '运动', hint: '动起来更带感', mode: 'SCENE_RCMD', subMode: 'EXERCISE' },
    { id: 'scene:FOCUS', name: '专注', hint: '安静做点事', mode: 'SCENE_RCMD', subMode: 'FOCUS' },
    { id: 'scene:NIGHT_EMO', name: '夜间 emo', hint: '夜深慢慢听', mode: 'SCENE_RCMD', subMode: 'NIGHT_EMO' },
  ];

  // xeapi 写接口（发评论/回复/删除）所需常量，协议按 MFC-Creations/NeteaseCloudMusicApi 核对。
  var XEAPI_HOST = 'https://interface3.music.163.com';
  var XEAPI_UA =
    'NeteaseMusic/9.5.61.260802021928(9005061);Dalvik/2.1.0 (Linux; U; Android 12; HBN-AL00 Build/cd737a2.0)';
  var XEAPI_APPVER = '9.5.61';
  var XEAPI_X_APPVER = '9.1.65';
  var XEAPI_OSVER = '16';
  var XEAPI_SIGN_KEY =
    'mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==';
  var XEAPI_STATIC_KEY_HEX =
    'ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84';
  var CHECKTOKEN_URL = 'https://ac.dun.163yun.com/v3/b?pn=YD00000558929251';
  var COMMENT_MAX_LENGTH = 140;

  var sessionCache = null;
  var mutationChain = Promise.resolve();
  var xeapiKeyCache = null;
  var xeapiStaticKeyBytes = null;
  var commentUserIdCache = null;

  // ---------- 基础工具 ----------

  function asText(value) {
    if (value == null) return '';
    return String(value).trim();
  }

  function asInt(value) {
    var n = Number(value);
    if (!isFinite(n)) return 0;
    return Math.floor(n);
  }

  function clampInt(value, min, max) {
    var n = asInt(value);
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  async function randomHex(length) {
    var bytes = await host.crypto.randomBytes(Math.ceil(length / 2));
    return (await host.codec.hex.encode(bytes)).slice(0, length);
  }

  async function ensureDeviceId() {
    var existing = asText(host.storage.get('device.v1', ''));
    if (DEVICE_ID_RE.test(existing)) return existing;
    var id = (await randomHex(52)).toUpperCase();
    host.storage.set('device.v1', id);
    return id;
  }

  function httpsImage(url) {
    var text = asText(url);
    if (!text) return '';
    if (text.indexOf('http://') === 0) return 'https://' + text.slice('http://'.length);
    return text;
  }

  function coverUrl(url, size) {
    var base = httpsImage(url);
    if (!base) return '';
    if (base.indexOf('?') >= 0) return base;
    return base + '?param=' + size + 'y' + size;
  }

  function memberLabelOf(vipType) {
    if (!vipType) return '';
    if (vipType === 11) return '黑胶VIP';
    return 'VIP';
  }

  function isAuthError(error) {
    return !!error && error.code === 'auth-required';
  }

  function isRateLimitedCode(code) {
    return code === -462 || code === 405 || code === -460 || code === -461 || code === 429;
  }

  function ensureOk(json, what) {
    var code = json && json.code;
    if (code === 200) return json;
    if (code === 301 || code === 302 || code === 401) {
      throw host.sources.error('auth-required', '网易云登录已失效，请重新登录');
    }
    if (isRateLimitedCode(code)) {
      throw host.sources.error('rate-limited', '网易云要求安全验证或限制了请求，请稍后重试');
    }
    var msg = asText(json && (json.message || json.msg));
    throw new Error(
      '网易云' + (what || '接口') + '失败' +
      (code != null ? '（' + code + '）' : '') +
      (msg ? '：' + msg : ''),
    );
  }

  // ---------- eapi 请求层 ----------

  function eapiUrl(path) {
    return EAPI_HOST + path.replace(/^\/api\//, '/eapi/');
  }

  async function eapi(path, data, opts) {
    opts = opts || {};
    var deviceId = await ensureDeviceId();
    var body = Object.assign({}, data || {});
    var csrf = asText(await host.net.cookies.get('__csrf'));
    var musicU = asText(await host.net.cookies.get('MUSIC_U'));
    var now = Date.now();
    body.header = {
      os: 'pc',
      appver: APPVER,
      deviceId: deviceId,
      osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
      channel: 'netease',
      versioncode: VERSIONCODE,
      buildver: String(Math.floor(now / 1000)),
      resolution: '1920x1080',
      requestId: now + '_' + String(Math.floor(Math.random() * 10000)).padStart(4, '0'),
      __csrf: csrf,
      MUSIC_U: musicU,
    };
    body.e_r = false;
    var text = JSON.stringify(body);
    var digest = await host.crypto.md5(
      'nobody' + path + 'use' + text + 'md5forencrypt',
      'hex',
    );
    var plain = path + EAPI_SEP + text + EAPI_SEP + digest;
    var params = (await host.crypto.aes.encrypt(plain, EAPI_KEY, {
      mode: 'ecb',
      output: 'hex',
    })).toUpperCase();
    var res = await host.net.fetch(eapiUrl(path), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
      },
      body: 'params=' + params,
      timeout: opts.timeout || 15000,
      cookies: opts.cookies !== false,
    });
    if (res.status === 429) {
      throw host.sources.error('rate-limited', '网易云请求太频繁，请稍后再试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '网易云接口请求失败（HTTP ' + res.status + '）');
    }
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('网易云接口返回格式异常');
    }
    if (!json || typeof json !== 'object') {
      throw new Error('网易云接口返回格式异常');
    }
    return json;
  }

  // ---------- weapi 请求层（网页端登录/短信接口） ----------

  async function randomWeapiKey() {
    var bytes = await host.crypto.randomBytes(16);
    var key = '';
    for (var i = 0; i < 16; i++) {
      key += WEAPI_BASE62[bytes[i] % WEAPI_BASE62.length];
    }
    return key;
  }

  async function weapi(path, data, opts) {
    opts = opts || {};
    var body = Object.assign({}, data || {});
    body.csrf_token = asText(await host.net.cookies.get('__csrf'));
    var text = JSON.stringify(body);
    var first = await host.crypto.aes.encrypt(text, WEAPI_PRESET_KEY, {
      mode: 'cbc',
      iv: WEAPI_IV,
      output: 'base64',
    });
    var secretKey = await randomWeapiKey();
    var params = await host.crypto.aes.encrypt(first, secretKey, {
      mode: 'cbc',
      iv: WEAPI_IV,
      output: 'base64',
    });
    var encSecKey = await host.crypto.rsa.encrypt(
      secretKey.split('').reverse().join(''),
      WEAPI_PUBLIC_KEY,
      { padding: 'none', output: 'hex' },
    );
    var weapiPath = path.replace(/^\//, '').replace(/^(?:weapi|api)\//, '');
    var url = WEAPI_HOST + '/weapi/' + weapiPath;
    var headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': WEAPI_UA,
      Referer: 'https://music.163.com/',
    };
    if (opts.headers && typeof opts.headers === 'object') {
      Object.keys(opts.headers).forEach(function (name) {
        if (opts.headers[name] != null) headers[name] = String(opts.headers[name]);
      });
    }
    var res = await host.net.fetch(url, {
      method: 'POST',
      headers: headers,
      body: 'params=' + encodeURIComponent(params) + '&encSecKey=' + encodeURIComponent(encSecKey),
      timeout: opts.timeout || 15000,
      cookies: opts.cookies !== false,
    });
    if (res.status === 429) {
      throw host.sources.error('rate-limited', '网易云请求太频繁，请稍后再试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '网易云接口请求失败（HTTP ' + res.status + '）');
    }
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('网易云接口返回格式异常');
    }
    if (!json || typeof json !== 'object') {
      throw new Error('网易云接口返回格式异常');
    }
    return json;
  }

  // 新版 PC 客户端 eapi 通道：扫码登录使用 type=5 与 PC 静态设备参数，
  // 避免网页端 type=1 扫码在手机确认后被风控（8821）。
  async function pcEapi(path, data, opts) {
    opts = opts || {};
    var deviceId = (await ensureDeviceId()).toLowerCase();
    var body = Object.assign({}, data || {}, {
      e_r: false,
      header: {
        os: 'pc',
        appver: PC_APPVER,
        deviceId: deviceId,
        requestId: 0,
        osver: PC_OSVER,
      },
    });
    var text = JSON.stringify(body);
    var digest = await host.crypto.md5(
      'nobody' + path + 'use' + text + 'md5forencrypt',
      'hex',
    );
    var plain = path + EAPI_SEP + text + EAPI_SEP + digest;
    var params = (await host.crypto.aes.encrypt(plain, EAPI_KEY, {
      mode: 'ecb',
      output: 'hex',
    })).toUpperCase();
    var res = await host.net.fetch(
      PC_EAPI_HOST + path.replace(/^\/api\//, '/eapi/'),
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': PC_UA,
          Referer: 'https://music.163.com/',
          Cookie:
            'os=pc; appver=' + PC_APPVER + '; deviceId=' + deviceId +
            '; requestId=0; osver=' + PC_OSVER,
        },
        body: 'params=' + params,
        timeout: opts.timeout || 15000,
        // 响应里的 Set-Cookie（803 的 MUSIC_U / __csrf）仍交给宿主 Cookie 罐吸收；
        // 显式 Cookie 头不会与罐内旧登录态混用。
        cookies: true,
      },
    );
    if (res.status === 429) {
      throw host.sources.error('rate-limited', '网易云请求太频繁，请稍后再试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '网易云登录请求失败（HTTP ' + res.status + '）');
    }
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('网易云登录接口返回格式异常');
    }
    if (!json || typeof json !== 'object') {
      throw new Error('网易云登录接口返回格式异常');
    }
    return json;
  }

  // ---------- Cookie 回灌 ----------

  async function applyCookies(cookies) {
    // 先按名删除旧 Cookie（remove 不分域名/路径），再写入 API host，避免同名重复导致串号。
    var names = ['MUSIC_U', '__csrf', 'NMTID'];
    var i;
    for (i = 0; i < names.length; i++) {
      if (asText(cookies[names[i]])) {
        try {
          await host.net.cookies.remove(names[i]);
        } catch (e) {}
      }
    }
    for (i = 0; i < names.length; i++) {
      var name = names[i];
      var value = asText(cookies[name]);
      if (!value) continue;
      await host.net.cookies.set(name, value, { domain: COOKIE_DOMAIN, path: '/' });
    }
  }

  async function normalizeAuthCookies(preferred) {
    var src = preferred && typeof preferred === 'object' ? preferred : {};
    var mu = asText(src.MUSIC_U) || asText(await host.net.cookies.get('MUSIC_U'));
    if (!mu) return false;
    var csrf = asText(src.__csrf) || asText(await host.net.cookies.get('__csrf'));
    var nmtid = asText(src.NMTID) || asText(await host.net.cookies.get('NMTID'));
    await applyCookies({ MUSIC_U: mu, __csrf: csrf, NMTID: nmtid });
    return true;
  }

  // ---------- 会话 ----------

  async function readCredentials(userId) {
    return {
      v: 1,
      MUSIC_U: asText(await host.net.cookies.get('MUSIC_U')),
      __csrf: asText(await host.net.cookies.get('__csrf')),
      NMTID: asText(await host.net.cookies.get('NMTID')),
      userId: userId,
    };
  }

  async function buildSession(profile) {
    var userId = asText(profile.userId);
    var vipType = asInt(profile.vipType);
    var credentials = await readCredentials(userId);
    return {
      userId: userId,
      nickname: asText(profile.nickname),
      avatarUrl: httpsImage(profile.avatarUrl),
      vipType: String(vipType),
      membershipLabel: memberLabelOf(vipType),
      isMember: vipType > 0,
      credentials: credentials,
    };
  }

  function clearAccountCaches() {
    try {
      host.storage.remove(PLAYLISTS_KEY);
    } catch (e) {}
  }

  async function saveSession(session) {
    var ownerChanged =
      !!sessionCache && !!session && asText(sessionCache.userId) !== asText(session.userId);
    if (ownerChanged) clearAccountCaches();
    sessionCache = session;
    commentUserIdCache = asText(session && session.userId) || null;
    try {
      await host.secrets.set('session', JSON.stringify(session));
    } catch (e) {
      // secrets 写失败不影响本次登录，下次可通过 restoreSession 重建。
    }
  }

  async function ensureSession() {
    if (sessionCache && asText(sessionCache.userId)) return sessionCache;
    try {
      var raw = await host.secrets.get('session');
      if (raw && typeof raw === 'string') {
        var parsed = JSON.parse(raw);
        if (
          parsed &&
          asText(parsed.userId) &&
          parsed.credentials &&
          asText(parsed.credentials.MUSIC_U)
        ) {
          sessionCache = parsed;
          return sessionCache;
        }
      }
    } catch (e) {}
    throw host.sources.error('auth-required', '请先登录网易云音乐');
  }

  async function verifyAndBuildSession() {
    var json = await eapi('/api/w/nuser/account/get', {});
    ensureOk(json, '获取账号信息');
    var profile = json.profile;
    if (!profile || !asText(profile.userId)) {
      throw host.sources.error('auth-required', '网易云登录没有拿到账号资料，请重试');
    }
    var session = await buildSession(profile);
    await saveSession(session);
    return session;
  }

  // ---------- auth@1 ----------

  function getLoginMethods() {
    return [
      { id: 'qr', label: '扫码登录', kind: 'qr' },
      { id: 'web', label: '手机号登录', kind: 'web' },
    ];
  }

  function parseAuthCookieString(raw) {
    var out = {};
    var parts = asText(raw).split(';');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      var eq = part.indexOf('=');
      if (eq <= 0) continue;
      var name = part.slice(0, eq).trim();
      if (name === 'MUSIC_U' || name === '__csrf' || name === 'NMTID') {
        out[name] = part.slice(eq + 1).trim();
      }
    }
    return out;
  }

  function authCookiesFromQrResponse(json) {
    var roots = [json, json && json.data, json && json.result];
    var keys = ['cookie', 'cookies'];
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root || typeof root !== 'object') continue;
      for (var j = 0; j < keys.length; j++) {
        var value = root[keys[j]];
        if (Array.isArray(value)) value = value.join(';');
        if (typeof value !== 'string' || !value) continue;
        var parsed = parseAuthCookieString(value);
        if (parsed.MUSIC_U) return parsed;
      }
    }
    return null;
  }

  function splitQrTicket(qrId) {
    var raw = asText(qrId);
    var index = raw.lastIndexOf('|');
    if (index < 0) return { key: raw, chainId: '' };
    return { key: raw.slice(0, index), chainId: raw.slice(index + 1) };
  }

  function isQrRiskCode(code) {
    return code === 8821 || code === 8810 || code === -462 || code === -460;
  }

  async function createQrLogin() {
    // 新版 PC 客户端扫码协议：interfacepc eapi type=5，二维码指向新版确认页。
    var json = await pcEapi('/api/login/qrcode/unikey', { type: 5 });
    var code = json && json.code;
    if (isQrRiskCode(code)) {
      throw new Error('网易云获取二维码触发了安全验证，请稍后重试，或改用手机号登录');
    }
    ensureOk(json, '获取登录二维码');
    var key = asText(json.unikey);
    if (!key) throw new Error('网易云没有返回登录二维码，请重试');
    var deviceId = (await ensureDeviceId()).toLowerCase();
    var chainId = 'v1_' + deviceId + '_pc_login_' + Date.now();
    return {
      qrId: key,
      qrText:
        'https://st.music.163.com/st/platform/scanlogin?codekey=' +
        encodeURIComponent(key) +
        '&chainId=' +
        encodeURIComponent(chainId) +
        '&hdw_device=pc&hdw_appid=pc&hitExp=1',
      expiresInMs: 300000,
      pollIntervalMs: 3000,
      message: '使用网易云音乐 App 或微信扫一扫登录',
    };
  }

  async function pollQrLogin(qrId) {
    var ticket = splitQrTicket(qrId);
    var key = ticket.key;
    if (!key) throw new Error('二维码票据为空');
    var json = await pcEapi('/api/login/qrcode/client/login', { key: key, type: 5 });
    var code = json && json.code;
    if (code === 801) return { status: 'pending', message: '等待扫码…' };
    if (code === 802) return { status: 'scanned', message: '已扫码，请在手机上确认' };
    if (code === 800 || code === 810) return { status: 'expired' };
    if (code === 811) {
      return { status: 'cancelled', message: '已在手机上取消登录，请重新扫码' };
    }
    if (code === 803) {
      host.log.info('网易云扫码登录确认成功（803）');
      var normalized = await normalizeAuthCookies(authCookiesFromQrResponse(json));
      if (!normalized) {
        throw host.sources.error('auth-required', '登录成功但没拿到网易云凭证，请重试');
      }
      var session = await verifyAndBuildSession();
      return { status: 'confirmed', session: session };
    }
    if (isQrRiskCode(code)) {
      host.log.warn('网易云扫码登录被风控拦截（' + code + '），引导用户改用手机号登录');
      return {
        status: 'cancelled',
        message: '网易云风控拦截了扫码登录，请稍后重试或改用手机号登录',
      };
    }
    if (code === 301 || code === 302 || code === 401) {
      throw host.sources.error('auth-required', '网易云登录已失效，请重新登录');
    }
    if (isRateLimitedCode(code)) {
      throw host.sources.error('rate-limited', '网易云要求安全验证，请稍后重试');
    }
    var msg = asText(json && (json.message || json.msg));
    throw new Error(
      '网易云扫码登录失败' + (code != null ? '（' + code + '）' : '') + (msg ? '：' + msg : ''),
    );
  }

  function cancelLogin() {
    // 单次轮询无需服务端取消。
  }

  function normalizePhone(phone) {
    var digits = asText(phone).replace(/\D/g, '');
    if (!/^1\d{10}$/.test(digits)) throw new Error('请输入 11 位手机号');
    return digits;
  }

  function normalizeSmsCode(code) {
    var digits = asText(code).replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(digits)) throw new Error('请输入短信中的验证码');
    return digits;
  }

  function extractCaptchaUrl(json) {
    if (!json || typeof json !== 'object') return '';
    var roots = [json, json.data, json.result, json.data && json.data.data];
    var keys = [
      'captchaUrl',
      'captchaURL',
      'securityURL',
      'securityUrl',
      'verifyUrl',
      'verifyURL',
    ];
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root || typeof root !== 'object') continue;
      for (var j = 0; j < keys.length; j++) {
        var value = asText(root[keys[j]]);
        if (!value) continue;
        if (value.indexOf('//') === 0) value = 'https:' + value;
        if (
          !/^https:\/\/([a-z0-9-]+\.)*(163\.com|163yun\.com)(\/|$)/i.test(value)
        ) {
          continue;
        }
        // 登录失败响应里可能夹带接口回跳地址（如 redirectUrl）；把 /weapi、/api
        // 之类接口地址交给浏览器只会得到 403，不能当成安全验证页打开。
        var path = value
          .replace(/^https:\/\/[^/]+/i, '')
          .split('?')[0]
          .split('#')[0];
        if (/^\/(?:weapi|eapi|api|wapi)(\/|$)/i.test(path)) continue;
        return value;
      }
    }
    return '';
  }

  function smsSendError(json, code) {
    var msg = asText(json && (json.message || json.msg));
    if (code === 8821 || code === 8820) {
      return '网易云要求行为验证，但当前没有返回官方验证页面；请改用扫码登录，或稍后再试';
    }
    if (code === 400) return msg || '手机号格式有误，请检查后重试';
    if (code === 405 || code === -460 || code === -461 || code === -462 || code === 429) {
      return '操作过于频繁，请稍后再试';
    }
    return '获取验证码失败' + (code != null ? '（' + code + '）' : '') + (msg ? '：' + msg : '');
  }

  function smsLoginError(json, code) {
    var msg = asText(json && (json.message || json.msg));
    if (code === 8821 || code === 8820) {
      return '网易云要求行为验证，请改用扫码登录或稍后再试';
    }
    if (code === 10004) {
      return '网易云登录存在安全风险，请稍后再试，或改用扫码登录';
    }
    if (code === 502 || code === 503 || code === 400) {
      return msg || '验证码错误或已过期，请重新输入或重新获取';
    }
    if (code === 405 || code === -460 || code === -461 || code === -462 || code === 429) {
      return '操作过于频繁，请稍后再试';
    }
    if (code === 301 || code === 302 || code === 401) {
      return '网易云登录已失效，请重新登录';
    }
    return '短信登录失败' + (code != null ? '（' + code + '）' : '') + (msg ? '：' + msg : '');
  }

  async function sendSmsCode(phone) {
    var normalized = normalizePhone(phone);
    var json = await weapi('/api/sms/captcha/sent', {
      ctcode: '86',
      secrete: 'music_middleuser_pclogin',
      cellphone: normalized,
    });
    var code = json && json.code;
    if (code === 200) return { retryAfterMs: 60000 };
    var captchaUrl = extractCaptchaUrl(json);
    if (captchaUrl) {
      host.log.info('网易云短信发送需要安全验证，打开官方验证页');
      return { captchaUrl: captchaUrl, retryAfterMs: 60000 };
    }
    throw new Error(smsSendError(json, code));
  }

  async function smsLogin(phone, code) {
    var normalizedPhone = normalizePhone(phone);
    var smsCode = normalizeSmsCode(code);
    // 与发送短信保持同一套网页端（weapi）环境：同域名、同 UA、同 Cookie，
    // 避免“网页发短信 + 桌面 eapi 登录”的跨环境差异被风控判定为异常。
    var json = await weapi('/api/w/login/cellphone', {
      type: '1',
      https: 'true',
      phone: normalizedPhone,
      countrycode: '86',
      captcha: smsCode,
      remember: 'true',
      secureCaptcha: '',
    });
    var bizCode = json && json.code;
    if (bizCode !== 200) {
      var captchaUrl = extractCaptchaUrl(json);
      if (captchaUrl) {
        host.log.info('网易云短信登录需要安全验证，打开官方验证页');
        return { captchaUrl: captchaUrl, retryAfterMs: 60000 };
      }
      // 8821/8820（行为验证）与 10004（安全风险）在网页接口上通常没有可交给
      // 浏览器打开的验证页，改由宿主在手机号 tab 内打开网易云官方网页登录兜底。
      if (bizCode === 8821 || bizCode === 8820 || bizCode === 10004) {
        host.log.info('网易云短信登录被风控拦截，改用官方网页登录兜底');
        return {
          webLoginRequired: true,
          message: bizCode === 10004
            ? '网易云登录存在安全风险，请在官方网页完成登录。'
            : '网易云要求行为验证，请在官方网页完成登录。',
        };
      }
      var loginMsg = smsLoginError(json, bizCode);
      if (bizCode === 301 || bizCode === 302 || bizCode === 401) {
        throw host.sources.error('auth-required', loginMsg);
      }
      if (bizCode === 405 || bizCode === -460 || bizCode === -461 || bizCode === -462 || bizCode === 429) {
        throw host.sources.error('rate-limited', loginMsg);
      }
      throw new Error(loginMsg);
    }
    var preferred = {};
    if (asText(json.token)) preferred.MUSIC_U = asText(json.token);
    if (asText(json.__csrf)) preferred.__csrf = asText(json.__csrf);
    if (asText(json.NMTID)) preferred.NMTID = asText(json.NMTID);
    var normalized = await normalizeAuthCookies(preferred);
    if (!normalized) {
      throw host.sources.error('auth-required', '短信登录成功但没拿到网易云凭证，请重试');
    }
    return await verifyAndBuildSession();
  }

  async function webLogin() {
    var res = await host.ui.openWebSession({
      url: WEB_LOGIN_URL,
      title: '登录网易云音乐',
      userAgent: WEB_LOGIN_UA,
      finish: { cookie: 'MUSIC_U' },
      timeoutMs: 600000,
    });
    var cookies =
      res && res.cookies && typeof res.cookies === 'object' ? res.cookies : {};
    if (!asText(cookies.MUSIC_U)) {
      throw host.sources.error('auth-required', '网页登录没有拿到网易云凭证，请重试');
    }
    await applyCookies(cookies);
    host.log.info('网易云网页登录已拿到 MUSIC_U，正在校验账号');
    return await verifyAndBuildSession();
  }

  async function restoreSession(credentials) {
    if (!credentials || typeof credentials !== 'object') return null;
    if (!asText(credentials.MUSIC_U)) return null;
    await applyCookies(credentials);
    try {
      return await verifyAndBuildSession();
    } catch (e) {
      if (isAuthError(e)) return null;
      throw e;
    }
  }

  async function refreshSession(credentials) {
    // 网易云的 /api/login/token/refresh 对网页 Cookie 会话不适用（真机返回 400），
    // 这里改为直接重新校验当前会话：有效则刷新会话资料，确实失效才返回 null。
    return await restoreSession(credentials);
  }

  async function logout() {
    commentUserIdCache = null;
    sessionCache = null;
    try {
      await host.secrets.remove('session');
    } catch (e) {}
    clearAccountCaches();
    try {
      await host.net.cookies.clear();
    } catch (e) {}
  }

  // ---------- 歌曲 / 歌单映射 ----------

  function qualityFromLevel(level) {
    var l = asText(level).toLowerCase();
    if (l === 'hires' || l === 'lossless' || l === 'sky') return 'flac';
    if (l === 'exhigh' || l === 'higher') return '320k';
    return '128k';
  }

  function mapSong(song, privilege) {
    if (!song || song.id == null) return null;
    var priv = privilege && typeof privilege === 'object' ? privilege : song.privilege || {};
    var ar = song.ar || song.artists || [];
    var artists = [];
    for (var i = 0; i < ar.length; i++) {
      var an = asText(ar[i] && ar[i].name);
      if (an) artists.push({ name: an });
    }
    if (!artists.length) artists.push({ name: '未知歌手' });
    var al = song.al || song.album || {};
    var fee = priv.fee != null ? priv.fee : song.fee;
    var level = asText(priv.maxBrLevel);
    var quality;
    if (level) {
      quality = qualityFromLevel(level);
    } else if (song.hr || song.sq) {
      quality = 'flac';
    } else if (song.h) {
      quality = '320k';
    } else {
      quality = '128k';
    }
    var dto = {
      id: String(song.id),
      title: asText(song.name) || '未知歌曲',
      artists: artists,
      durationMs: asInt(song.dt != null ? song.dt : song.duration),
      coverUrl: coverUrl(al.picUrl || song.picUrl || (song.album && song.album.picUrl), 400),
      vip: fee === 1,
      quality: quality,
      data: {
        fee: fee != null ? fee : 0,
        pl: asInt(priv.pl),
        maxBrLevel: level,
        st: asInt(priv.st),
      },
    };
    var albumName = asText(al.name);
    if (albumName) dto.album = { name: albumName };
    return dto;
  }

  function mapSearchPlaylist(raw) {
    if (!raw || raw.id == null) return null;
    var id = asText(raw.id);
    var name = asText(raw.name);
    if (!id || !name) return null;
    var creator = asText(
      (raw.creator && raw.creator.nickname) || raw.nickname || raw.creatorName,
    );
    var description = asText(raw.description);
    if (description.length > 300) description = description.slice(0, 300);
    return {
      id: id,
      name: name,
      coverUrl: coverUrl(raw.coverImgUrl || raw.coverUrl, 400),
      creator: creator,
      trackCount: asInt(raw.trackCount),
      playCount: asInt(raw.playCount),
      description: description,
      data: {
        specialType: asInt(raw.specialType),
        subscribed: raw.subscribed === true,
      },
    };
  }

  function mapSongsInOrder(ids, songs) {
    var byId = {};
    for (var i = 0; i < songs.length; i++) {
      if (songs[i]) byId[String(songs[i].id)] = songs[i];
    }
    var out = [];
    for (var j = 0; j < ids.length; j++) {
      var dto = byId[String(ids[j])];
      if (dto) out.push(dto);
    }
    return out;
  }

  async function fetchSongDetails(ids) {
    var out = [];
    for (var i = 0; i < ids.length; i += 200) {
      var batch = ids.slice(i, i + 200);
      var c = JSON.stringify(batch.map(function (id) { return { id: Number(id) }; }));
      var json = await eapi('/api/v3/song/detail', { c: c }, { timeout: 25000 });
      ensureOk(json, '获取歌曲详情');
      var songs = json.songs || [];
      var privs = json.privileges || [];
      var privById = {};
      for (var p = 0; p < privs.length; p++) {
        if (privs[p] && privs[p].id != null) privById[String(privs[p].id)] = privs[p];
      }
      for (var j = 0; j < songs.length; j++) {
        var s = songs[j];
        var dto = mapSong(s, privById[String(s.id)] || privs[j]);
        if (dto) out.push(dto);
      }
    }
    return out;
  }

  function mapPlaylist(raw, uid) {
    var specialType = asInt(raw.specialType);
    var subscribed = raw.subscribed === true;
    return {
      id: String(raw.id),
      name: asText(raw.name) || '未命名歌单',
      coverUrl: coverUrl(raw.coverImgUrl, 400),
      trackCount: asInt(raw.trackCount),
      isOwn: String(raw.userId) === String(uid) && !subscribed,
      isLiked: specialType === 5,
      data: {
        specialType: specialType,
        subscribed: subscribed,
        creatorId: asText(raw.userId),
      },
    };
  }

  // ---------- search@1 ----------

  async function searchSongs(keyword, page, pageSize) {
    var kw = asText(keyword);
    if (!kw) return { items: [], total: 0, hasMore: false };
    var p = Math.max(1, asInt(page) || 1);
    var size = clampInt(asInt(pageSize) || 20, 1, 30);
    var offset = (p - 1) * size;
    var json = await eapi('/api/cloudsearch/pc', {
      s: kw,
      type: 1,
      limit: size,
      offset: offset,
      total: true,
    });
    ensureOk(json, '搜索');
    var result = json.result || {};
    var songs = result.songs || [];
    var items = [];
    for (var i = 0; i < songs.length; i++) {
      var dto = mapSong(songs[i], null);
      if (dto) items.push(dto);
    }
    var total = asInt(result.songCount);
    if (!total) total = items.length;
    return { items: items, total: total, hasMore: offset + items.length < total };
  }

  async function searchPlaylists(keyword, page, pageSize) {
    var kw = asText(keyword);
    if (!kw) return { items: [], total: 0, hasMore: false };
    var p = Math.max(1, asInt(page) || 1);
    var size = clampInt(asInt(pageSize) || 20, 1, 30);
    var offset = (p - 1) * size;
    var json = await eapi('/api/cloudsearch/pc', {
      s: kw,
      type: 1000,
      limit: size,
      offset: offset,
      total: true,
    });
    ensureOk(json, '搜索歌单');
    var result = json.result || {};
    var list = Array.isArray(result.playlists) ? result.playlists : [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var dto = mapSearchPlaylist(list[i]);
      if (dto) items.push(dto);
    }
    var total = asInt(result.playlistCount);
    if (!total) total = items.length;
    return {
      items: items,
      total: total,
      hasMore: items.length > 0 && offset + items.length < total,
    };
  }

  // 公开歌单取曲：不要求登录，用搜索结果带回的歌单 id 直接读公开详情。
  async function getPublicPlaylistTracks(playlist, page, pageSize) {
    var raw = playlist && typeof playlist === 'object' ? playlist : {};
    var pid = raw.id != null
      ? asText(raw.id)
      : (typeof playlist === 'string' || typeof playlist === 'number' ? asText(playlist) : '');
    if (!pid) throw new Error('缺少歌单 id');
    return await tracksPageOfPlaylist(pid, page, pageSize);
  }

  // ---------- playback.audio@1 ----------

  var LEVEL_PLANS = {
    lossless: [
      { level: 'lossless', quality: 'lossless', bitrate: 999000 },
      { level: 'exhigh', quality: 'high', bitrate: 320000 },
      { level: 'standard', quality: 'standard', bitrate: 128000 },
    ],
    high: [
      { level: 'exhigh', quality: 'high', bitrate: 320000 },
      { level: 'standard', quality: 'standard', bitrate: 128000 },
    ],
    standard: [{ level: 'standard', quality: 'standard', bitrate: 128000 }],
  };

  async function getAudioSource(song, preference) {
    var id = asInt(song && song.id);
    if (!id) throw new Error('缺少歌曲 id');
    var plan = LEVEL_PLANS[asText(preference)] || LEVEL_PLANS.lossless;
    for (var i = 0; i < plan.length; i++) {
      var step = plan[i];
      var json = await eapi(
        '/api/song/enhance/player/url/v1',
        { ids: '[' + id + ']', level: step.level, encodeType: 'flac' },
        { timeout: 20000 },
      );
      ensureOk(json, '获取播放地址');
      var item = json.data && json.data[0];
      if (!item || !asText(item.url)) continue;
      var format = (asText(item.type) || 'mp3').toLowerCase();
      return {
        url: asText(item.url),
        format: format,
        bitrate: asInt(item.br) > 0 ? asInt(item.br) : step.bitrate,
        quality: step.quality,
        headers: { 'User-Agent': UA },
        partial: item.freeTrialInfo != null,
      };
    }
    throw host.sources.error(
      'no-stream',
      '网易云没有返回可播放地址（可能无版权、需登录或需要 VIP）',
    );
  }

  // ---------- lyrics@1 ----------

  async function getLyrics(song) {
    var id = asInt(song && song.id);
    if (!id) return null;
    var json = await eapi('/api/song/lyric', {
      id: id,
      tv: -1,
      lv: -1,
      rv: -1,
      kv: -1,
      yv: 1,
      showRole: true,
      _nmclfl: 1,
    });
    ensureOk(json, '获取歌词');
    var yrc = json.yrc && typeof json.yrc.lyric === 'string' ? json.yrc.lyric : '';
    if (yrc.trim()) return { raw: yrc, format: 'yrc' };
    var lrc = json.lrc && typeof json.lrc.lyric === 'string' ? json.lrc.lyric : '';
    if (!lrc.trim()) return null;
    return { raw: lrc, format: 'lrc' };
  }

  // ---------- library@1 ----------

  function readPlaylistCache() {
    try {
      var raw = host.storage.get(PLAYLISTS_KEY, null);
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
      return raw;
    } catch (e) {
      return null;
    }
  }

  async function fetchUserPlaylists() {
    var session = await ensureSession();
    var uid = session.userId;
    var all = [];
    var offset = 0;
    for (var page = 0; page < 10; page++) {
      var json = await eapi(
        '/api/user/playlist',
        { uid: uid, limit: 1000, offset: offset, includeVideo: false },
        { timeout: 25000 },
      );
      ensureOk(json, '获取歌单列表');
      var list = json.playlist || [];
      for (var i = 0; i < list.length; i++) all.push(list[i]);
      if (!json.more || !list.length) break;
      offset += list.length;
    }
    var items = [];
    var likedId = '';
    for (var j = 0; j < all.length; j++) {
      if (!all[j] || all[j].id == null) continue;
      var dto = mapPlaylist(all[j], uid);
      if (dto.isLiked) likedId = dto.id;
      items.push(dto);
    }
    var cache = { owner: uid, likedId: likedId, items: items, at: Date.now() };
    host.storage.set(PLAYLISTS_KEY, cache);
    return cache;
  }

  async function ensurePlaylistCache() {
    var session = await ensureSession();
    var cache = readPlaylistCache();
    if (cache && String(cache.owner) === String(session.userId)) return cache;
    return await fetchUserPlaylists();
  }

  async function getUserPlaylists() {
    var cache = await ensurePlaylistCache();
    return cache.items;
  }

  async function fetchPlaylistTrackIds(pid) {
    var json = await eapi(
      '/api/v6/playlist/detail',
      { id: pid, n: 0, s: 0 },
      { timeout: 25000 },
    );
    ensureOk(json, '获取歌单');
    var pl = json.playlist;
    if (!pl) throw new Error('网易云没有返回这个歌单');
    var ids = [];
    var trackIds = Array.isArray(pl.trackIds) ? pl.trackIds : [];
    for (var i = 0; i < trackIds.length; i++) {
      var id = asInt(trackIds[i] && trackIds[i].id);
      if (id > 0) ids.push(id);
    }
    if (!ids.length && Array.isArray(pl.tracks)) {
      for (var j = 0; j < pl.tracks.length; j++) {
        var sid = asInt(pl.tracks[j] && pl.tracks[j].id);
        if (sid > 0) ids.push(sid);
      }
    }
    return { ids: ids, playlist: pl };
  }

  async function tracksPageOfPlaylist(pid, page, pageSize) {
    var p = Math.max(1, asInt(page) || 1);
    var size = clampInt(asInt(pageSize) || 300, 1, 300);
    var detail = await fetchPlaylistTrackIds(pid);
    var ids = detail.ids;
    var total = ids.length;
    var start = (p - 1) * size;
    var slice = ids.slice(start, start + size);
    var songs = slice.length ? await fetchSongDetails(slice) : [];
    var items = mapSongsInOrder(slice, songs);
    return { items: items, total: total, hasMore: start + slice.length < total };
  }

  async function getPlaylistTracks(playlistId, page, pageSize) {
    await ensureSession();
    var pid = asText(playlistId);
    if (!pid) throw new Error('缺少歌单 id');
    return await tracksPageOfPlaylist(pid, page, pageSize);
  }

  async function getLikedSongs(page, pageSize) {
    await ensureSession();
    var cache = await ensurePlaylistCache();
    if (!cache.likedId) cache = await fetchUserPlaylists();
    if (!cache.likedId) return { items: [], total: 0, hasMore: false };
    return await tracksPageOfPlaylist(cache.likedId, page, pageSize);
  }

  // ---------- recommendations@1 ----------

  async function getDailySongs() {
    await ensureSession();
    var json = await eapi('/api/v3/discovery/recommend/songs', {}, { timeout: 20000 });
    ensureOk(json, '获取每日推荐');
    var data = json.data || {};
    var list = data.dailySongs || data.songs || [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var dto = mapSong(list[i], null);
      if (dto) items.push(dto);
    }
    return items;
  }

  // 当前账号的个性化推荐歌单（登录态 /api/v1/discovery/recommend/resource）：
  // 返回「每日推荐歌单 / 猜你喜欢歌单」列表，打开时走 search@1.getPlaylistTracks。
  async function getRecommendedPlaylists() {
    await ensureSession();
    var json = await eapi('/api/v1/discovery/recommend/resource', {}, { timeout: 20000 });
    ensureOk(json, '获取推荐歌单');
    var list = Array.isArray(json.recommend) ? json.recommend : [];
    var items = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var raw = list[i];
      if (!raw || typeof raw !== 'object') continue;
      var id = asText(raw.id);
      if (!id || seen[id]) continue;
      var name = asText(raw.name);
      if (!name) continue;
      seen[id] = true;
      var creator = '';
      if (raw.creator && typeof raw.creator === 'object') {
        creator = asText(raw.creator.nickname || raw.creator.name);
      }
      var description = asText(raw.copywriter || raw.description || raw.desc);
      if (description.length > 300) description = description.slice(0, 300);
      items.push({
        id: id,
        name: name,
        coverUrl: coverUrl(raw.picUrl || raw.coverUrl || raw.picurl, 400),
        creator: creator,
        trackCount: asInt(raw.trackCount != null ? raw.trackCount : raw.track_count),
        playCount: asInt(raw.playCount != null ? raw.playCount : raw.playcount),
        description: description,
        data: { neteasePlaylistId: id, type: asInt(raw.type) },
      });
      if (items.length >= 12) break;
    }
    return items;
  }

  function getFmChannels() {
    return [{ id: 'fm', name: '私人漫游', hint: '网易云私人 FM', personal: true }];
  }

  function getRecommendationEntries() {
    return [
      {
        id: 'fm',
        name: '私人漫游',
        hint: '网易云私人 FM',
        icon: 'radio',
        personal: true,
      },
    ];
  }

  function resolveFmOption(optionId) {
    var id = asText(optionId);
    if (!id) return null;
    var all = FM_MODES.concat(FM_SCENES);
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id) return all[i];
    }
    throw new Error('不支持的听歌模式或场景');
  }

  function getFmOptions(channelId) {
    var channel = asText(channelId);
    if (channel && channel !== 'fm') {
      return { groups: [], selectedId: '', subtitle: '' };
    }
    function optionOf(item) {
      return { id: item.id, name: item.name, hint: item.hint };
    }
    return {
      groups: [
        { id: 'mode', title: '听歌模式', layout: 'chips', options: FM_MODES.map(optionOf) },
        { id: 'scene', title: '场景模式', layout: 'grid', options: FM_SCENES.map(optionOf) },
      ],
      selectedId: 'mode:DEFAULT',
      subtitle: '选个听歌模式或场景，点一下开播',
    };
  }

  async function fetchFmBatch(optionId) {
    var option = resolveFmOption(optionId);
    var data = {};
    if (option) {
      data.mode = option.mode;
      if (option.subMode) data.subMode = option.subMode;
    }
    var json = await eapi('/api/v1/radio/get', data, { timeout: 20000 });
    ensureOk(json, '获取私人漫游');
    var list = json.data || [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var dto = mapSong(list[i], null);
      if (dto) items.push(dto);
    }
    return items;
  }

  async function getFmTracks(channelId, optionId) {
    await ensureSession();
    var items = await fetchFmBatch(optionId);
    return { items: items, total: items.length, hasMore: true };
  }

  async function reportFmFeedback(song, feedback) {
    await ensureSession();
    var fb = feedback && typeof feedback === 'object' ? feedback : {};
    var optionId = asText(fb.optionId);
    resolveFmOption(optionId);
    var isGarbage = fb.garbage === true || asText(fb.action) === 'garbage';
    if (isGarbage) {
      var songId = asInt(song && song.id);
      if (!songId) throw new Error('缺少歌曲 id');
      var playtime = Math.max(25, asInt(fb.playtime) || 25);
      var trash = await eapi('/api/radio/trash/add', {
        songId: songId,
        alg: 'RT',
        time: playtime,
      });
      ensureOk(trash, '私人漫游垃圾桶');
    }
    return await fetchFmBatch(optionId);
  }

  function collectReplacementSongs(node, out) {
    if (!node) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) collectReplacementSongs(node[i], out);
      return;
    }
    if (typeof node !== 'object') return;
    if (node.id != null && (node.name || node.ar || node.al)) {
      out.push(node);
      return;
    }
    if (node.data) collectReplacementSongs(node.data, out);
    if (node.song) collectReplacementSongs(node.song, out);
    if (node.songs) collectReplacementSongs(node.songs, out);
  }

  function collectDailyReplacements(json) {
    var raw = [];
    collectReplacementSongs(json && json.data, raw);
    collectReplacementSongs(json && json.song, raw);
    collectReplacementSongs(json && json.songs, raw);
    var seen = {};
    var items = [];
    for (var i = 0; i < raw.length; i++) {
      var dto = mapSong(raw[i], null);
      if (!dto || seen[dto.id]) continue;
      seen[dto.id] = true;
      items.push(dto);
    }
    return items;
  }

  function throwIfAuthOrRateLimit(json, what) {
    if (!json || !json.code) return;
    if (isRateLimitedCode(json.code)) {
      throw host.sources.error('rate-limited', '网易云要求安全验证，请稍后重试');
    }
    if (json.code === 301 || json.code === 302 || json.code === 401) {
      throw host.sources.error('auth-required', '网易云登录已失效，请重新登录');
    }
  }

  async function reportDailyFeedback(song) {
    await ensureSession();
    var id = asInt(song && song.id);
    if (!id) throw new Error('缺少歌曲 id');
    var json = await eapi('/api/v2/discovery/recommend/dislike', {
      resId: id,
      resType: 4,
      sceneType: 1,
    });
    throwIfAuthOrRateLimit(json, '每日推荐不感兴趣');
    var registered = !!json && json.code === 200;
    var used = '新版接口';
    var items = registered ? collectDailyReplacements(json) : [];
    if (!items.length) {
      // 新版接口只登记「不感兴趣」，真机实测不返回替换新歌；再调旧接口取补位歌
      // （公开文档：返回一首新推荐歌）。新版已登记成功时，旧接口失败不影响结果。
      try {
        var old = await eapi('/api/recommend/songs/dislike', { id: id });
        if (registered) {
          if (old && old.code === 200) {
            items = collectDailyReplacements(old);
            if (items.length) used = '旧接口';
            else host.log.warn('网易云每日推荐不感兴趣已登记，旧接口没有返回替换新歌');
          } else {
            host.log.warn('网易云每日推荐不感兴趣已登记，旧接口取补位歌失败（' + ((old && old.code) != null ? old.code : '无返回') + '）');
          }
        } else {
          throwIfAuthOrRateLimit(old, '每日推荐不感兴趣');
          ensureOk(old, '每日推荐不感兴趣');
          items = collectDailyReplacements(old);
          used = '旧接口';
        }
      } catch (e) {
        if (!registered) throw e;
        host.log.warn('网易云每日推荐不感兴趣已登记，旧接口取补位歌异常：' + (e && e.message ? e.message : e));
      }
    }
    host.log.info('网易云每日推荐不感兴趣完成（' + used + '，替换新歌 ' + items.length + ' 首）');
    return items;
  }

  // ---------- mutations@1 ----------

  function enqueueMutation(fn) {
    var result = mutationChain.then(function () {
      return fn();
    });
    mutationChain = result.then(
      function () {},
      function () {},
    );
    return result;
  }

  async function assertWritablePlaylist(pid) {
    var cache = await ensurePlaylistCache();
    var find = function () {
      for (var i = 0; i < cache.items.length; i++) {
        if (String(cache.items[i].id) === String(pid)) return cache.items[i];
      }
      return null;
    };
    var found = find();
    if (!found) {
      cache = await fetchUserPlaylists();
      found = find();
    }
    if (!found) throw new Error('找不到这个歌单，请刷新后重试');
    if (found.isLiked) throw new Error('「我喜欢的音乐」不支持这样编辑');
    if (!found.isOwn) throw new Error('只能编辑自己创建的歌单');
    return found;
  }

  async function fetchLikedIdsFresh() {
    var cache = await ensurePlaylistCache();
    if (!cache.likedId) cache = await fetchUserPlaylists();
    if (!cache.likedId) return [];
    var detail = await fetchPlaylistTrackIds(cache.likedId);
    return detail.ids;
  }

  async function likeSong(song, liked) {
    await ensureSession();
    return await enqueueMutation(async function () {
      var id = asInt(song && song.id);
      if (!id) throw new Error('缺少歌曲 id');
      var want = liked === true;
      var json = await eapi('/api/radio/like', {
        alg: 'itembased',
        trackId: id,
        like: want,
        time: '3',
      });
      ensureOk(json, want ? '收藏歌曲' : '取消收藏');
      var ids = await fetchLikedIdsFresh();
      var isLiked = ids.indexOf(id) >= 0;
      if (isLiked !== want) {
        throw new Error('网易云没有确认写入成功，请稍后重试');
      }
      return { changed: true, song: song };
    });
  }

  async function addSongToPlaylist(playlistId, song) {
    await ensureSession();
    return await enqueueMutation(async function () {
      var pid = asText(playlistId);
      var id = asInt(song && song.id);
      if (!pid) throw new Error('缺少歌单 id');
      if (!id) throw new Error('缺少歌曲 id');
      var target = await assertWritablePlaylist(pid);
      var before = await fetchPlaylistTrackIds(pid);
      if (before.ids.indexOf(id) >= 0) return { changed: false, song: song };
      var json = await eapi('/api/playlist/manipulate/tracks', {
        op: 'add',
        pid: pid,
        trackIds: JSON.stringify([id]),
        imme: 'true',
      });
      ensureOk(json, '添加歌曲到歌单');
      var after = await fetchPlaylistTrackIds(pid);
      if (after.ids.indexOf(id) < 0) {
        throw new Error('网易云没有确认写入成功，请稍后重试');
      }
      target.trackCount = asInt(target.trackCount) + 1;
      host.storage.set(PLAYLISTS_KEY, await ensurePlaylistCache());
      return { changed: true, song: song };
    });
  }

  async function removeSongFromPlaylist(playlistId, song) {
    await ensureSession();
    await enqueueMutation(async function () {
      var pid = asText(playlistId);
      var id = asInt(song && song.id);
      if (!pid) throw new Error('缺少歌单 id');
      if (!id) throw new Error('缺少歌曲 id');
      var target = await assertWritablePlaylist(pid);
      var json = await eapi('/api/playlist/manipulate/tracks', {
        op: 'del',
        pid: pid,
        trackIds: JSON.stringify([id]),
        imme: 'true',
      });
      ensureOk(json, '从歌单移除歌曲');
      var after = await fetchPlaylistTrackIds(pid);
      if (after.ids.indexOf(id) >= 0) {
        throw new Error('网易云没有确认写入成功，请稍后重试');
      }
      target.trackCount = Math.max(0, asInt(target.trackCount) - 1);
      host.storage.set(PLAYLISTS_KEY, await ensurePlaylistCache());
    });
    return null;
  }

  function cleanPlaylistName(name) {
    var raw = asText(name).replace(/[\u0000-\u001f\u007f]/g, '');
    if (!raw) throw new Error('歌单名不能为空');
    if (raw.length > 40) throw new Error('歌单名最多 40 个字');
    return raw;
  }

  async function createPlaylist(name) {
    await ensureSession();
    return await enqueueMutation(async function () {
      var clean = cleanPlaylistName(name);
      var json = await eapi('/api/playlist/create', {
        name: clean,
        privacy: '0',
        type: 'NORMAL',
      });
      ensureOk(json, '创建歌单');
      var id =
        json.id != null
          ? asText(json.id)
          : json.playlist && json.playlist.id != null
            ? asText(json.playlist.id)
            : '';
      if (!id) throw new Error('网易云没有返回新歌单 id');
      await fetchUserPlaylists();
      return {
        id: id,
        name: clean,
        trackCount: 0,
        isOwn: true,
        isLiked: false,
        data: { specialType: 0, subscribed: false },
      };
    });
  }

  async function deletePlaylist(playlistId) {
    await ensureSession();
    await enqueueMutation(async function () {
      var pid = asText(playlistId);
      if (!pid) throw new Error('缺少歌单 id');
      await assertWritablePlaylist(pid);
      var json = await eapi('/api/playlist/remove', { ids: '[' + pid + ']' });
      ensureOk(json, '删除歌单');
      var cache = await fetchUserPlaylists();
      for (var i = 0; i < cache.items.length; i++) {
        if (String(cache.items[i].id) === pid) {
          throw new Error('网易云没有确认删除成功，请稍后重试');
        }
      }
    });
    return null;
  }

  // ---------- 歌曲评论（读取） ----------

  function commentCursorOffset(cursor) {
    var text = asText(cursor);
    if (text.indexOf('o:') === 0) {
      var n = Number(text.slice(2));
      if (isFinite(n) && n >= 0) return Math.floor(n);
    }
    return 0;
  }

  function ensureCommentOk(json, what) {
    var code = json && json.code;
    if (code === 200) return json;
    if (code === 301 || code === 302 || code === 401) {
      throw host.sources.error('auth-required', '查看评论需要先在网易云登录');
    }
    if (isRateLimitedCode(code)) {
      throw host.sources.error('rate-limited', '网易云评论请求太频繁，请稍后重试');
    }
    var msg = asText(json && (json.message || json.msg));
    throw new Error(
      '网易云' + (what || '评论') + '失败' +
      (code != null ? '（' + code + '）' : '') +
      (msg ? '：' + msg : ''),
    );
  }

  function mapComment(raw, viewerId) {
    if (!raw || typeof raw !== 'object') return null;
    var id = raw.commentId != null ? asText(raw.commentId) : '';
    var content = asText(raw.content);
    if (!id || !content) return null;
    var u = raw.user && typeof raw.user === 'object' ? raw.user : {};
    var ts = asInt(raw.time);
    if (ts > 0 && ts < 100000000000) ts = ts * 1000;
    var out = {
      id: id,
      content: content,
      createdAtMs: ts > 0 ? ts : 0,
      user: {
        nickname: asText(u.nickname) || '网易云用户',
        avatarUrl: httpsImage(u.avatarUrl),
      },
    };
    if (u.userId != null) out.user.id = asText(u.userId);
    out.canDelete = !!viewerId && asText(u.userId) === viewerId;
    if (raw.likedCount != null) out.likedCount = Math.max(0, asInt(raw.likedCount));
    if (typeof raw.liked === 'boolean') out.liked = raw.liked;
    var replyRaw =
      raw.replyCount != null
        ? raw.replyCount
        : raw.showFloorComment && raw.showFloorComment.replyCount;
    if (replyRaw != null) out.replyCount = Math.max(0, asInt(replyRaw));
    var be = Array.isArray(raw.beReplied) && raw.beReplied.length
      ? raw.beReplied[0]
      : null;
    if (be && typeof be === 'object') {
      var rUser = be.user || be.beRepliedUser || {};
      var ref = {
        commentId:
          be.beRepliedCommentId != null ? asText(be.beRepliedCommentId) : '',
        nickname: asText(rUser.nickname),
        content: asText(be.content),
      };
      if (ref.commentId || ref.nickname || ref.content) out.replyTo = ref;
    }
    return out;
  }

  function mapCommentList(list, viewerId) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var dto = mapComment(list[i], viewerId);
      if (dto) out.push(dto);
    }
    return out;
  }

  async function resolveCommentUserId() {
    if (commentUserIdCache !== null) return commentUserIdCache;
    if (sessionCache && asText(sessionCache.userId)) {
      commentUserIdCache = asText(sessionCache.userId);
      return commentUserIdCache;
    }
    try {
      var raw = await host.secrets.get('session');
      if (raw && typeof raw === 'string') {
        var parsed = JSON.parse(raw);
        if (parsed && asText(parsed.userId)) {
          commentUserIdCache = asText(parsed.userId);
          return commentUserIdCache;
        }
      }
    } catch (e) {}
    commentUserIdCache = '';
    return commentUserIdCache;
  }

  function commentSongId(song) {
    if (!song || typeof song !== 'object') return '';
    var data = song.data && typeof song.data === 'object' ? song.data : {};
    var id = data.id != null && asText(data.id) !== '' ? data.id : song.id;
    return asText(id);
  }

  async function getComments(song, sort, cursor, limit) {
    var songId = commentSongId(song);
    if (!songId) throw new Error('缺少歌曲 id，无法加载评论');
    var size = clampInt(limit, 1, 50);
    if (!size) size = 20;
    var offset = commentCursorOffset(cursor);
    var mode = asText(sort).toLowerCase() === 'latest' ? 'latest' : 'hot';
    var numericId = Number(songId);
    var json;
    try {
      json = await eapi(
        '/api/v1/resource/comments/R_SO_4_' + encodeURIComponent(songId),
        { rid: isFinite(numericId) ? numericId : songId, limit: size, offset: offset },
        { timeout: 20000 },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '评论加载失败，请检查网络后重试');
    }
    ensureCommentOk(json, '评论');
    var viewerId = await resolveCommentUserId();
    var latest = mapCommentList(json.comments, viewerId);
    var hot = mapCommentList(json.hotComments, viewerId);
    var items;
    var hasMore = false;
    var nextCursor = '';
    if (mode === 'latest') {
      items = latest;
      var more = json.more === true || json.more === 1 || json.more === 'true';
      if (more && items.length > 0) {
        hasMore = true;
        nextCursor = 'o:' + (offset + items.length);
      }
    } else {
      // 热评接口空值时用同页最新评论兜底；首版热评只取第一页，不翻页。
      items = hot.length ? hot : latest;
    }
    var page = { items: items, hasMore: hasMore };
    if (nextCursor) page.nextCursor = nextCursor;
    if (json.total != null) {
      var total = Math.max(0, asInt(json.total));
      if (total > 0) page.total = total;
    }
    return page;
  }

  async function getReplies(song, commentId, cursor, limit) {
    var songId = commentSongId(song);
    var parentId = asText(commentId);
    if (!songId) throw new Error('缺少歌曲 id，无法加载回复');
    if (!parentId) throw new Error('缺少评论 id，无法加载回复');
    var size = clampInt(limit, 1, 50);
    if (!size) size = 10;
    var offset = commentCursorOffset(cursor);
    var json;
    try {
      json = await eapi(
        '/api/resource/comment/floor/get',
        {
          parentCommentId: parentId,
          threadId: 'R_SO_4_' + songId,
          time: -1,
          limit: size,
          offset: offset,
        },
        { timeout: 15000 },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '回复加载失败，请检查网络后重试');
    }
    ensureCommentOk(json, '回复');
    var data = json.data && typeof json.data === 'object' ? json.data : {};
    var viewerId = await resolveCommentUserId();
    var items = mapCommentList(data.comments, viewerId);
    var total = data.totalCount != null ? Math.max(0, asInt(data.totalCount)) : null;
    var hasMore;
    if (data.hasMore != null) {
      hasMore = data.hasMore === true || data.hasMore === 1 || data.hasMore === 'true';
    } else if (total != null) {
      hasMore = total > offset + items.length;
    } else {
      hasMore = false;
    }
    var nextCursor = hasMore && items.length > 0 ? 'o:' + (offset + items.length) : '';
    if (!nextCursor) hasMore = false;
    var page = { items: items, hasMore: hasMore };
    if (nextCursor) page.nextCursor = nextCursor;
    if (total != null && total > 0) page.total = total;
    return page;
  }

  // ---------- 歌曲评论（写入：发评论 / 回复 / 删除） ----------

  function formEncode(data) {
    var parts = [];
    var obj = data && typeof data === 'object' ? data : {};
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var value = obj[key];
      if (value === undefined || value === null) continue;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
    }
    return parts.join('&');
  }

  function bytesConcat(parts) {
    var total = 0;
    var i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (i = 0; i < parts.length; i++) {
      out.set(parts[i], offset);
      offset += parts[i].length;
    }
    return out;
  }

  function bytesXorRotate(ciphertext, randomBytes) {
    var xored = new Uint8Array(ciphertext.length);
    var i;
    for (i = 0; i < ciphertext.length; i++) {
      xored[i] = ciphertext[i] ^ randomBytes[i & 0x0f];
    }
    var rot = xored.length ? (randomBytes[0] & 0x0f) % xored.length : 0;
    return bytesConcat([randomBytes, xored.slice(rot), xored.slice(0, rot)]);
  }

  async function xeapiStaticKey() {
    if (!xeapiStaticKeyBytes) {
      xeapiStaticKeyBytes = await host.codec.hex.decode(XEAPI_STATIC_KEY_HEX);
    }
    return xeapiStaticKeyBytes;
  }

  async function aesEcbEncryptBytes(data, keyBytes) {
    return await host.crypto.aes.encrypt(data, keyBytes, {
      mode: 'ecb',
      output: 'bytes',
    });
  }

  async function randomDigits(length) {
    var bytes = await host.crypto.randomBytes(length);
    var out = '';
    for (var i = 0; i < length; i++) out += String(bytes[i] % 10);
    return out;
  }

  async function getAntiCheatToken() {
    var res;
    try {
      res = await host.net.fetch(CHECKTOKEN_URL, {
        method: 'GET',
        headers: { 'User-Agent': XEAPI_UA },
        timeout: 10000,
        cookies: false,
      });
    } catch (e) {
      throw host.sources.error('network', '评论安全校验初始化失败，请检查网络后重试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '评论安全校验初始化失败（HTTP ' + res.status + '）');
    }
    var text = await res.text();
    var match = /null\(\[(\d+),\d+,"([^"]+)"\]\)/.exec(text || '');
    if (!match || match[1] !== '200' || !match[2]) {
      throw host.sources.error('network', '评论安全校验初始化失败，请稍后重试');
    }
    return match[2];
  }

  async function ensureXeapiKey(deviceId, forceRefresh) {
    var now = Date.now();
    if (
      !forceRefresh &&
      xeapiKeyCache &&
      xeapiKeyCache.publicKey &&
      xeapiKeyCache.sk &&
      (!xeapiKeyCache.nextUpdateTime || now < xeapiKeyCache.nextUpdateTime)
    ) {
      return xeapiKeyCache;
    }
    var nonce = await randomDigits(16);
    var timestamp = String(now);
    var signature = await host.crypto.hmac(
      'sha256',
      XEAPI_SIGN_KEY,
      timestamp + nonce,
      'base64',
    );
    var body = formEncode({
      appVersion: XEAPI_APPVER,
      currentKeyVersion: '',
      deviceId: deviceId,
      nonce: nonce,
      os: 'android',
      requestType: 'active',
      signature: signature,
      t1: '',
      t2: '',
      timestamp: timestamp,
      uid: '',
    });
    var res;
    try {
      res = await host.net.fetch('https://interface.music.163.com/api/bsr/sk/get', {
        method: 'POST',
        headers: {
          'User-Agent': XEAPI_UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: 'deviceId=' + encodeURIComponent(deviceId),
        },
        body: body,
        timeout: 10000,
        cookies: false,
      });
    } catch (e) {
      throw host.sources.error('network', '评论安全校验初始化失败，请检查网络后重试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '评论安全校验初始化失败（HTTP ' + res.status + '）');
    }
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw host.sources.error('network', '评论安全校验返回格式异常');
    }
    if (!json || json.code !== 200 || !json.data || !json.data.encryptedData) {
      var code = json && json.code;
      if (isRateLimitedCode(code)) {
        throw host.sources.error('rate-limited', '网易云要求安全验证或限制了请求，请稍后重试');
      }
      throw host.sources.error('network', '评论安全校验初始化失败' + (code != null ? '（' + code + '）' : ''));
    }
    var expectedSig = await host.crypto.hmac(
      'sha256',
      XEAPI_SIGN_KEY,
      String(json.data.timestamp || '') + nonce,
      'base64',
    );
    if (json.data.signature && expectedSig !== json.data.signature) {
      throw host.sources.error('network', '评论安全校验签名校验失败，请稍后重试');
    }
    var encrypted = await host.codec.base64.decode(json.data.encryptedData);
    var staticKey = await xeapiStaticKey();
    var decrypted = await host.crypto.aes.decrypt(encrypted, staticKey, {
      mode: 'ecb',
      output: 'utf8',
    });
    var state;
    try {
      state = JSON.parse(decrypted);
    } catch (e) {
      throw host.sources.error('network', '评论安全校验返回格式异常');
    }
    if (!state || !state.publicKey || !state.sk) {
      throw host.sources.error('network', '评论安全校验返回格式异常');
    }
    xeapiKeyCache = {
      publicKey: String(state.publicKey),
      version: state.version != null ? state.version : '',
      sk: String(state.sk),
      nextUpdateTime: Number(state.nextUpdateTime) || 0,
    };
    return xeapiKeyCache;
  }

  async function xeapiEncrypt(uri, data, keyState, os) {
    var staticKey = await xeapiStaticKey();
    var content = formEncode(data);
    var plainJson = JSON.stringify({ content: content, queryString: 'e_r=true' });
    var plainBytes = await host.codec.utf8.encode(plainJson);
    var inner = await aesEcbEncryptBytes(plainBytes, staticKey);
    var midRandom = await host.crypto.randomBytes(16);
    var mid = bytesXorRotate(inner, midRandom);
    var dynamicKey = await host.crypto.randomBytes(16);
    var cBytes = await aesEcbEncryptBytes(mid, dynamicKey);
    var C = await host.codec.base64.encode(cBytes, { url: true });

    var peerPublicKey = await host.codec.base64.decode(keyState.publicKey);
    var privateKey = await host.crypto.randomBytes(32);
    var ephemeralPublicKey = await host.crypto.x25519.publicKey(privateKey);
    var sharedSecret = await host.crypto.x25519.sharedSecret(privateKey, peerPublicKey);
    var zero32 = new Uint8Array(32);
    var prk = await host.crypto.hmac('sha256', zero32, sharedSecret, 'bytes');
    var hkdfInfo = bytesConcat([ephemeralPublicKey, new Uint8Array([1])]);
    var derived = await host.crypto.hmac('sha256', prk, hkdfInfo, 'bytes');
    var aesKey = derived.slice(0, 16);
    var iv = await host.crypto.randomBytes(12);
    var secretText =
      (await host.codec.base64.encode(dynamicKey)) + '|' + os + '|' + (keyState.sk || '');
    var secretPlain = await host.codec.utf8.encode(secretText);
    var secretBox = await host.crypto.aes.encrypt(secretPlain, aesKey, {
      mode: 'gcm',
      iv: iv,
      output: 'bytes',
    });
    var S = await host.codec.base64.encode(bytesConcat([ephemeralPublicKey, iv, secretBox]));

    var rPlain = await host.codec.utf8.encode(String(keyState.version) + '|');
    var rBytes = await aesEcbEncryptBytes(rPlain, staticKey);
    var R = await host.codec.base64.encode(rBytes);
    return { C: C, S: S, R: R };
  }

  async function decodeXeapiResponse(res) {
    var raw = await res.bytes();
    var text = '';
    try {
      var dec = await host.crypto.aes.decrypt(raw, EAPI_KEY, {
        mode: 'ecb',
        output: 'bytes',
      });
      if (dec && dec.length >= 2 && dec[0] === 0x1f && dec[1] === 0x8b) {
        dec = await host.codec.gzip.decompress(dec);
      }
      text = await host.codec.utf8.decode(dec);
    } catch (e) {
      text = await host.codec.utf8.decode(raw);
    }
    try {
      return JSON.parse(text);
    } catch (e) {
      throw host.sources.error('network', '网易云接口返回格式异常');
    }
  }

  async function xeapi(path, data, opts) {
    opts = opts || {};
    var deviceId = await ensureDeviceId();
    var musicU = asText(await host.net.cookies.get('MUSIC_U'));
    if (!musicU) {
      throw host.sources.error('auth-required', '请先登录网易云音乐');
    }
    var csrf = asText(await host.net.cookies.get('__csrf'));
    var nmtid = asText(await host.net.cookies.get('NMTID'));
    var token = opts.checkToken ? await getAntiCheatToken() : '';
    var keyState = await ensureXeapiKey(deviceId, false);
    var encrypted = await xeapiEncrypt(path, data || {}, keyState, 'android');
    var body = formEncode({ C: encrypted.C, S: encrypted.S, R: encrypted.R });
    var buildver = String(Math.floor(Date.now() / 1000)).slice(0, 10);
    var nuid = asText(host.storage.get('nuid.v1', ''));
    if (!/^[a-f0-9]{32}$/.test(nuid)) {
      nuid = await randomHex(16);
      host.storage.set('nuid.v1', nuid);
    }
    var wnmcid = asText(host.storage.get('wnmcid.v1', ''));
    if (!wnmcid) {
      var letters = 'abcdefghijklmnopqrstuvwxyz';
      var prefix = '';
      var rnd = await host.crypto.randomBytes(6);
      for (var ri = 0; ri < 6; ri++) prefix += letters.charAt(rnd[ri] % 26);
      wnmcid = prefix + '.' + Date.now() + '.01.0';
      host.storage.set('wnmcid.v1', wnmcid);
    }
    var cookieParts = [
      'os=android',
      'appver=' + XEAPI_X_APPVER,
      'osver=' + XEAPI_OSVER,
      'deviceId=' + encodeURIComponent(deviceId),
      'sDeviceId=' + encodeURIComponent(deviceId),
      'buildver=' + buildver,
      'channel=netease',
      '__remember_me=true',
      'ntes_kaola_ad=1',
      '_ntes_nuid=' + encodeURIComponent(nuid),
      '_ntes_nnid=' + encodeURIComponent(nuid + ',' + Date.now()),
      'WNMCID=' + encodeURIComponent(wnmcid),
      'WEVNSM=1.0.0',
      '__csrf=' + encodeURIComponent(csrf),
      'MUSIC_U=' + encodeURIComponent(musicU),
    ];
    var userId = asText(sessionCache && sessionCache.userId);
    if (userId) cookieParts.push('uid=' + encodeURIComponent(userId));
    if (nmtid) cookieParts.push('NMTID=' + encodeURIComponent(nmtid));
    var headers = {
      'User-Agent': XEAPI_UA,
      'X-Client-Enc-State': 'ENCRYPTED',
      'x-aeapi': 'true',
      'content-type': 'application/x-www-form-urlencoded;charset=utf-8',
      'x-deviceid': deviceId,
      'x-os': 'android',
      'x-osver': XEAPI_OSVER,
      'x-appver': XEAPI_X_APPVER,
      'x-sdeviceid': deviceId,
      'x-buildver': buildver,
      'x-music-u': musicU,
      Cookie: cookieParts.join('; '),
    };
    if (token) headers['X-antiCheatToken'] = token;
    var res;
    try {
      res = await host.net.fetch(
        XEAPI_HOST + '/xeapi/' + path.replace(/^\/api\//, ''),
        {
          method: 'POST',
          headers: headers,
          body: body,
          timeout: opts.timeout || 20000,
          cookies: true,
        },
      );
    } catch (e) {
      throw host.sources.error('network', '评论请求失败，请检查网络后重试');
    }
    if (res.status === 429) {
      throw host.sources.error('rate-limited', '网易云评论请求太频繁，请稍后再试');
    }
    if (!res.ok) {
      throw host.sources.error('network', '网易云评论接口请求失败（HTTP ' + res.status + '）');
    }
    return await decodeXeapiResponse(res);
  }

  function ensureWriteOk(json, what) {
    var code = json && json.code;
    if (code === 200) return json;
    if (code === 301 || code === 302 || code === 401) {
      throw host.sources.error('auth-required', '发布评论需要先在网易云登录');
    }
    if (isRateLimitedCode(code)) {
      throw host.sources.error('rate-limited', '评论发布太频繁或被安全验证拦截，请稍后再试');
    }
    var msg = asText(json && (json.message || json.msg));
    if (!msg && json && json.data && typeof json.data === 'object') {
      msg = asText(json.data.message || json.data.msg);
    }
    throw new Error(
      '网易云' + (what || '评论发布') + '失败' +
      (code != null ? '（' + code + '）' : '') +
      (msg ? '：' + msg : ''),
    );
  }

  function sanitizeCommentContent(content) {
    var text = String(content == null ? '' : content).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) {
      throw host.sources.error('invalid-argument', '评论内容不能为空');
    }
    var chars = Array.from ? Array.from(text) : text.split('');
    if (chars.length > COMMENT_MAX_LENGTH) {
      throw host.sources.error(
        'invalid-argument',
        '评论内容最多 ' + COMMENT_MAX_LENGTH + ' 个字',
      );
    }
    return text;
  }

  function findCreatedComment(json, viewerId) {
    if (!json || typeof json !== 'object') return null;
    var roots = [
      json.comment,
      json.data && json.data.comment,
      json.data && json.data.userComment,
      json.data,
    ];
    for (var i = 0; i < roots.length; i++) {
      var raw = roots[i];
      if (!raw || typeof raw !== 'object') continue;
      if (raw.commentId == null && raw.content == null) continue;
      var dto = mapComment(raw, viewerId);
      if (dto && dto.id) return dto;
    }
    return null;
  }

  async function postComment(song, content) {
    var songId = commentSongId(song);
    if (!songId) throw new Error('缺少歌曲 id，无法发布评论');
    var text = sanitizeCommentContent(content);
    await ensureSession();
    var json;
    try {
      json = await xeapi(
        '/api/resource/comments/add',
        {
          threadId: 'R_SO_4_' + songId,
          content: text,
          resourceType: '0',
          expressionPicId: '-1',
          bubbleId: '-1',
        },
        { checkToken: true, timeout: 20000 },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '评论发布失败，请检查网络后重试');
    }
    if (json && json.code === 250) {
      // xeapi 偶发风控 250 时先校验当前会话是否仍有效，再回退到网页 weapi 发评。
      host.log.warn('网易云评论 xeapi 返回 250，校验会话后尝试 weapi 回退');
      var sessionValid = true;
      try {
        await verifyAndBuildSession();
      } catch (err) {
        if (isAuthError(err)) throw err;
        sessionValid = false;
      }
      if (sessionValid) {
        var fallbackMusicU = asText(await host.net.cookies.get('MUSIC_U'));
        var csrf = asText(await host.net.cookies.get('__csrf'));
        var nmtid = asText(await host.net.cookies.get('NMTID'));
        var cookieParts = ['os=pc', 'MUSIC_U=' + fallbackMusicU];
        if (csrf) cookieParts.push('__csrf=' + csrf);
        if (nmtid) cookieParts.push('NMTID=' + nmtid);
        try {
          var fallback = await weapi(
            '/api/resource/comments/add',
            { threadId: 'R_SO_4_' + songId, content: text },
            { headers: { Cookie: cookieParts.join('; ') }, cookies: false, timeout: 20000 },
          );
          host.log.info('网易云评论 weapi 回退结果 code=' + (fallback && fallback.code));
          if (fallback && fallback.code === 200) json = fallback;
        } catch (err) {
          // 回退失败时保留 xeapi 的原始错误，便于定位。
        }
      }
    }
    ensureWriteOk(json, '评论发布');
    var viewerId = await resolveCommentUserId();
    return { comment: findCreatedComment(json, viewerId) };
  }

  async function postReply(song, commentId, content) {
    var songId = commentSongId(song);
    var parentId = asText(commentId);
    if (!songId) throw new Error('缺少歌曲 id，无法回复评论');
    if (!parentId) throw new Error('缺少评论 id，无法回复');
    var text = sanitizeCommentContent(content);
    await ensureSession();
    var json;
    try {
      json = await xeapi(
        '/api/v1/resource/comments/reply',
        {
          threadId: 'R_SO_4_' + songId,
          commentId: parentId,
          content: text,
          resourceType: '0',
        },
        { checkToken: true, timeout: 20000 },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '回复发布失败，请检查网络后重试');
    }
    ensureWriteOk(json, '回复发布');
    var viewerId = await resolveCommentUserId();
    var dto = findCreatedComment(json, viewerId);
    if (!dto && json && json.data && typeof json.data === 'object') {
      var data = json.data;
      var rawReply = {
        commentId: data.commentId || data.replyId || data.id || '',
        content: text,
        time: Math.floor(Date.now() / 1000),
        user: {
          userId: viewerId,
          nickname: sessionCache && sessionCache.nickname ? sessionCache.nickname : '我',
          avatarUrl: sessionCache && sessionCache.avatarUrl ? sessionCache.avatarUrl : '',
        },
        beReplied: [
          {
            beRepliedCommentId: parentId,
            user: { nickname: data.nickname || '' },
            content: '',
          },
        ],
      };
      if (!rawReply.commentId) {
        rawReply.commentId =
          json.replyId || json.commentId || (json.data && json.data.reply && json.data.reply.id) || '';
      }
      if (rawReply.commentId) dto = mapComment(rawReply, viewerId);
    }
    return { comment: dto || null };
  }

  function ensureLikeOk(json) {
    var code = json && json.code;
    if (code === 200) return json;
    if (code === 301 || code === 302 || code === 401) {
      throw host.sources.error('auth-required', '点赞评论需要先在网易云登录');
    }
    if (isRateLimitedCode(code)) {
      throw host.sources.error('rate-limited', '评论点赞太频繁，请稍后再试');
    }
    var msg = asText(json && (json.message || json.msg));
    if (!msg && json && json.data && typeof json.data === 'object') {
      msg = asText(json.data.message || json.data.msg);
    }
    throw new Error(
      '网易云评论点赞失败' +
      (code != null ? '（' + code + '）' : '') +
      (msg ? '：' + msg : ''),
    );
  }

  // 评论点赞/取消点赞：对齐网页端 weapi /api/v1/comment/{like|unlike}，
  // 登录态 Cookie 保存在 interface.music.163.com 域下，这里显式拼给 music.163.com。
  async function likeComment(song, commentId, liked) {
    var songId = commentSongId(song);
    var cid = asText(commentId);
    if (!songId) throw new Error('缺少歌曲 id，无法点赞评论');
    if (!cid) throw new Error('缺少评论 id，无法点赞评论');
    var want = liked === true;
    await ensureSession();
    var musicU = asText(await host.net.cookies.get('MUSIC_U'));
    if (!musicU) {
      throw host.sources.error('auth-required', '点赞评论需要先在网易云登录');
    }
    var csrf = asText(await host.net.cookies.get('__csrf'));
    var nmtid = asText(await host.net.cookies.get('NMTID'));
    var cookieParts = ['os=pc', 'MUSIC_U=' + musicU];
    if (csrf) cookieParts.push('__csrf=' + csrf);
    if (nmtid) cookieParts.push('NMTID=' + nmtid);
    var json;
    try {
      json = await weapi(
        '/api/v1/comment/' + (want ? 'like' : 'unlike'),
        {
          threadId: 'R_SO_4_' + songId,
          commentId: cid,
        },
        {
          headers: { Cookie: cookieParts.join('; ') },
          cookies: false,
          timeout: 15000,
        },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '评论点赞失败，请检查网络后重试');
    }
    ensureLikeOk(json);
    var data = json && json.data && typeof json.data === 'object' ? json.data : json;
    var out = {
      liked: typeof data.liked === 'boolean' ? data.liked : want,
    };
    var countRaw = data.likedCount != null ? data.likedCount : (json && json.likedCount);
    if (countRaw != null) {
      var count = asInt(countRaw);
      if (count >= 0) out.likedCount = count;
    }
    return out;
  }

  async function deleteComment(song, commentId) {
    var songId = commentSongId(song);
    var cid = asText(commentId);
    if (!songId) throw new Error('缺少歌曲 id，无法删除评论');
    if (!cid) throw new Error('缺少评论 id，无法删除评论');
    await ensureSession();
    var json;
    try {
      json = await xeapi(
        '/api/resource/comments/delete',
        {
          commentId: cid,
          threadId: 'R_SO_4_' + songId,
        },
        { checkToken: false, timeout: 15000 },
      );
    } catch (err) {
      if (err && typeof err.code === 'string' && err.code) throw err;
      throw host.sources.error('network', '删除评论失败，请检查网络后重试');
    }
    ensureWriteOk(json, '删除评论');
    return { deleted: true };
  }

  // ---------- 注册 ----------

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'search@1': {
        searchSongs: searchSongs,
        searchPlaylists: searchPlaylists,
        getPlaylistTracks: getPublicPlaylistTracks,
      },
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: false,
        timeoutMs: 45000,
        getAudioSource: getAudioSource,
      },
      'lyrics@1': { getLyrics: getLyrics },
      'comments@1': {
        getComments: getComments,
        getReplies: getReplies,
        postComment: postComment,
        postReply: postReply,
        deleteComment: deleteComment,
        likeComment: likeComment,
      },
      'auth@1': {
        getLoginMethods: getLoginMethods,
        createQrLogin: createQrLogin,
        pollQrLogin: pollQrLogin,
        cancelLogin: cancelLogin,
        sendSmsCode: sendSmsCode,
        smsLogin: smsLogin,
        webLogin: webLogin,
        restoreSession: restoreSession,
        refreshSession: refreshSession,
        logout: logout,
      },
      'library@1': {
        getUserPlaylists: getUserPlaylists,
        getPlaylistTracks: getPlaylistTracks,
        getLikedSongs: getLikedSongs,
      },
      'recommendations@1': {
        getDailySongs: getDailySongs,
        getFmChannels: getFmChannels,
        getRecommendationEntries: getRecommendationEntries,
        getFmOptions: getFmOptions,
        getFmTracks: getFmTracks,
        reportFmFeedback: reportFmFeedback,
        reportDailyFeedback: reportDailyFeedback,
        getRecommendedPlaylists: getRecommendedPlaylists,
      },
      'mutations@1': {
        likeSong: likeSong,
        addSongToPlaylist: addSongToPlaylist,
        removeSongFromPlaylist: removeSongFromPlaylist,
        createPlaylist: createPlaylist,
        deletePlaylist: deletePlaylist,
      },
    },
  });

  return {
    dispose: function () {
      sessionCache = null;
    },
  };
};