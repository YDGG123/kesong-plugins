'use strict';

// 可颂官方纯音源插件：QQ 音乐补源（cyapi 320K MP3 优先，巡回寺 API M4A AAC 兜底）。
// 两个上游都只提供有损音频，不提供 QQ 无损；无损偏好由宿主继续尝试其它无损候选。
module.exports.activate = function (host) {
  var SOURCE_ID = 'qqbackup';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';
  var REFERER = 'https://y.qq.com/';
  var CYAPI_ENDPOINT = 'https://cyapi.top/API/qq_music.php';
  // musicdl QQ 解析链内置的两枚公共 apikey；单枚失效或被限流时自动换下一枚重试。
  var CYAPI_KEYS = [
    '1ffdf5733f5d538760e63d7e46ba17438d9f7b9dfc18c51be1109386fd74c3a1',
    '2baf39266d8ef0580aba937245d5bb569fe376f230ff508f1faa0922dc320fe4'
  ];
  var XUNHUISI_ENDPOINT = 'https://api.xunhuisi.store/API/QQMusic/Song.php';

  function asString(v) {
    return typeof v === 'string' ? v : '';
  }

  function playHeaders() {
    return { 'User-Agent': UA, 'Referer': REFERER };
  }

  function isFlacMagic(buf) {
    return !!buf && buf.length >= 4 &&
      buf[0] === 102 && buf[1] === 76 && buf[2] === 97 && buf[3] === 67;
  }

  function isM4aMagic(buf) {
    // ISO BMFF: 前 4 字节是 box 长度，随后是 'ftyp'
    return !!buf && buf.length >= 8 &&
      buf[4] === 102 && buf[5] === 116 && buf[6] === 121 && buf[7] === 112;
  }

  function detectFormat(buf, contentType, url) {
    if (isFlacMagic(buf)) return 'flac';
    if (isM4aMagic(buf)) return 'm4a';
    var ct = String(contentType || '').toLowerCase();
    if (ct.indexOf('audio/mp4') >= 0 || ct.indexOf('audio/m4a') >= 0 || ct.indexOf('audio/x-m4a') >= 0) {
      return 'm4a';
    }
    if (/\.m4a(?:$|[?#])/i.test(String(url || ''))) return 'm4a';
    return 'mp3';
  }

  function totalFromHeaders(headers, status) {
    var range = String(headers.get('content-range') || '');
    var match = range.match(/\/(\d+)\s*$/);
    if (match) return parseInt(match[1], 10) || 0;
    if (status === 206) return 0;
    var len = parseInt(String(headers.get('content-length') || '0'), 10);
    return isNaN(len) ? 0 : len;
  }

  async function probeAudio(rawUrl, seconds) {
    var url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('播放地址格式不对');
    url = url.replace(/^http:\/\//i, 'https://');
    var headers = playHeaders();
    var res;
    try {
      res = await host.net.fetch(url, {
        method: 'GET',
        headers: Object.assign({}, headers, { Range: 'bytes=0-63' }),
        timeout: 8000
      });
    } catch (e) {
      throw new Error('链接探测失败（' + String((e && e.message) || e) + '）');
    }
    if (!res.ok) throw new Error('链接打不开（HTTP ' + res.status + '）');
    var contentType = String(res.headers.get('content-type') || '');
    var type = contentType.split(';')[0].trim().toLowerCase();
    if (/text\/html|application\/json/.test(type)) {
      throw new Error('返回的不是音频（' + type + '）');
    }
    var buf = await res.bytes();
    var format = detectFormat(buf, contentType, url);
    var total = totalFromHeaders(res.headers, res.status);
    if (!total) {
      try {
        var head = await host.net.fetch(url, { method: 'HEAD', headers: headers, timeout: 8000 });
        if (head.ok) total = totalFromHeaders(head.headers, head.status);
      } catch (e) { /* 忽略 HEAD 兜底失败，码率未知时由宿主实测 */ }
    }
    var bitrate = null, partial = false;
    if (total > 0 && seconds > 0) {
      bitrate = Math.round((total * 8) / seconds / 1000) * 1000;
      partial = bitrate < 40000;
    }
    return { url: url, format: format, bitrate: bitrate, headers: headers, partial: partial };
  }

  function errorText(e) {
    return String((e && e.message) || e || '未知错误');
  }

  async function resolveCyapi(song) {
    var ref = String((song && song.id) || '').trim();
    var seconds = song && song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var lastMessage = '';
    for (var i = 0; i < CYAPI_KEYS.length; i++) {
      var body;
      try {
        var res = await host.net.fetch(CYAPI_ENDPOINT, {
          query: {
            apikey: CYAPI_KEYS[i],
            type: 'json',
            mid: ref,
            quality: 'lossless'
          },
          headers: { 'User-Agent': UA },
          timeout: 10000
        });
        if (!res.ok) {
          lastMessage = 'HTTP ' + res.status;
          continue;
        }
        body = await res.json();
      } catch (e) {
        lastMessage = errorText(e);
        continue;
      }
      if (!body || typeof body !== 'object') {
        lastMessage = '返回格式异常';
        continue;
      }
      var url = asString(body.url).trim();
      if (!url) {
        var msg = asString(body.message || body.msg || body.error).trim();
        lastMessage = msg || '没给播放地址';
        continue;
      }
      try {
        return await probeAudio(url, seconds);
      } catch (e) {
        lastMessage = errorText(e);
      }
    }
    throw new Error(lastMessage ? ('cyapi：' + lastMessage) : 'cyapi 没有可用地址');
  }

  async function resolveXunhuisi(song) {
    var ref = String((song && song.id) || '').trim();
    var seconds = song && song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var res;
    try {
      res = await host.net.fetch(XUNHUISI_ENDPOINT, {
        query: { mid: ref, type: 'json' },
        headers: { 'User-Agent': UA },
        timeout: 10000
      });
    } catch (e) {
      throw new Error('巡回寺：' + errorText(e));
    }
    if (!res.ok) throw new Error('巡回寺：HTTP ' + res.status);
    var body;
    try {
      body = await res.json();
    } catch (e) {
      throw new Error('巡回寺：返回格式异常');
    }
    var url = asString(body && body.music_url).trim();
    if (!url) {
      var msg = asString(body && (body.msg || body.message || body.error)).trim();
      throw new Error('巡回寺：' + (msg || '没给播放地址'));
    }
    try {
      return await probeAudio(url, seconds);
    } catch (e) {
      throw new Error('巡回寺：' + errorText(e));
    }
  }

  async function getAudioSource(song, preference) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) throw host.sources.error('invalid', '缺少歌曲 mid');
    var errors = [];
    var partialResult = null;
    try {
      var cy = await resolveCyapi(song);
      if (!cy.partial) return cy;
      partialResult = cy;
      errors.push('cyapi：只拿到试听片段');
    } catch (e) {
      errors.push(errorText(e));
    }
    try {
      var xun = await resolveXunhuisi(song);
      if (!xun.partial) return xun;
      if (!partialResult || ((xun.bitrate || 0) > (partialResult.bitrate || 0))) {
        partialResult = xun;
      }
      errors.push('巡回寺：只拿到试听片段');
    } catch (e) {
      errors.push(errorText(e));
    }
    if (partialResult) return partialResult;
    throw host.sources.error('no-stream', errors.join('；') || '没有可用地址');
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'playback.audio@1': {
        qualities: ['standard', 'high'],
        foreignSongs: true,
        foreignSources: ['qq'],
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      }
    }
  });
};
