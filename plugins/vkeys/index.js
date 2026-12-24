'use strict';

// 可颂官方纯音源插件：vkeys（为 QQ 音乐补会员曲/下架曲地址）。
// 落月直链 /music/tencent/song/link 实测音质码：6=128k、8=320k、10=flac（与 /v2 接口的 11 不同）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'vkeys';
  var ENDPOINT = 'https://api.vkeys.cn/music/tencent/song/link';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
  var REFERER = 'https://y.qq.com/';
  var LOSSLESS = ['10', '8', '6'];
  var HIGH = ['8', '6'];
  var STANDARD = ['6', '8'];

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  function playHeaders() {
    return { 'User-Agent': UA, 'Referer': REFERER };
  }

  function isFlacMagic(buf) {
    if (!buf || buf.length < 4) return false;
    // 'fLaC' = 0x66 0x4C 0x61 0x43
    return buf[0] === 102 && buf[1] === 76 && buf[2] === 97 && buf[3] === 67;
  }

  function totalFromHeaders(headers, status) {
    var range = String(headers.get('content-range') || '');
    var match = range.match(/\/(\d+)\s*$/);
    if (match) return parseInt(match[1], 10) || 0;
    if (status === 206) return 0;
    var len = parseInt(String(headers.get('content-length') || '0'), 10);
    return isNaN(len) ? 0 : len;
  }

  async function probeAudio(rawUrl, seconds, wantFlac) {
    var url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('播放地址格式不对');
    // 宿主 net.fetch 只允许 HTTPS；QQ CDN 的 http 直链改 https 已实测可正常返回同一文件。
    url = url.replace(/^http:\/\//i, 'https://');
    var headers = playHeaders();
    var format = 'mp3';
    var total = 0;

    if (wantFlac) {
      // 请求无损档时用一次 4KB Range GET 同时拿文件头魔数与总大小，避免被静默降级 MP3 冒充无损。
      try {
        var rangeHeaders = { 'User-Agent': UA, 'Referer': REFERER, Range: 'bytes=0-4095' };
        var res = await host.net.fetch(url, { method: 'GET', headers: rangeHeaders, timeout: 8000 });
        if (!res.ok) throw new Error('链接打不开（HTTP ' + res.status + '）');
        var buf = await res.bytes();
        format = isFlacMagic(buf) ? 'flac' : 'mp3';
        total = totalFromHeaders(res.headers, res.status);
      } catch (e) {
        // Range GET 网络抖动、HTTP 非 2xx 或服务器忽略 Range 吐整文件超限时，统一回退 HEAD 只取大小与类型。
        var head = await host.net.fetch(url, { method: 'HEAD', headers: headers, timeout: 8000 });
        if (!head.ok) throw new Error('链接打不开（HTTP ' + head.status + '）');
        total = totalFromHeaders(head.headers, head.status);
        var ct = String(head.headers.get('content-type') || '').toLowerCase();
        if (url.toLowerCase().indexOf('.flac') >= 0 || ct.indexOf('flac') >= 0) format = 'flac';
      }
    } else {
      var headOk = false;
      try {
        var hres = await host.net.fetch(url, { method: 'HEAD', headers: headers, timeout: 8000 });
        if (hres.ok) {
          total = totalFromHeaders(hres.headers, hres.status);
          headOk = true;
        }
      } catch (e) { headOk = false; }
      if (!headOk) {
        var gres = await host.net.fetch(url, { method: 'GET', headers: { 'User-Agent': UA, 'Referer': REFERER, Range: 'bytes=0-63' }, timeout: 8000 });
        if (!gres.ok) throw new Error('链接打不开（HTTP ' + gres.status + '）');
        var gbuf = await gres.bytes();
        if (isFlacMagic(gbuf)) format = 'flac';
        total = totalFromHeaders(gres.headers, gres.status);
      }
    }

    var bitrate = null, partial = false;
    if (total > 0 && seconds > 0) {
      bitrate = Math.round((total * 8) / seconds / 1000) * 1000;
      partial = bitrate < 40000;
    }
    return { url: url, format: format, bitrate: bitrate, headers: headers, partial: partial };
  }

  async function resolveLevels(song, levels) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) throw host.sources.error('invalid', '缺少歌曲 mid');
    var seconds = song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var partial = null, lastMessage = '';
    for (var i = 0; i < levels.length; i++) {
      var quality = levels[i];
      var body;
      try {
        var res = await host.net.fetch(ENDPOINT, {
          query: { mid: ref, quality: quality },
          headers: { 'User-Agent': UA, 'Referer': REFERER },
          timeout: 8000
        });
        if (!res.ok) {
          lastMessage = 'HTTP ' + res.status;
          break;
        }
        body = await res.json();
      } catch (e) {
        lastMessage = String((e && e.message) || e);
        break;
      }
      if (!body || typeof body !== 'object') {
        lastMessage = '返回格式异常';
        continue;
      }
      var code = asInt(body.code);
      var url = body.data && typeof body.data === 'object' ? body.data.url : null;
      if (code !== 0 || typeof url !== 'string' || !url) {
        lastMessage = String(body.message == null ? ('code ' + code) : body.message);
        if (code === 110001) break;
        continue;
      }
      try {
        var play = await probeAudio(url, seconds, quality === '10');
        // 拿到非试听片段立即返回：若 quality=10 上游静默降级为 320K MP3，如实标 format=mp3 且不浪费下一档请求。
        if (!play.partial) return play;
        if (!partial) partial = play;
      } catch (e) {
        lastMessage = String((e && e.message) || e);
      }
    }
    if (partial) return partial;
    throw host.sources.error('no-stream', lastMessage ? ('vkeys：' + lastMessage) : 'vkeys 没给地址');
  }

  async function getAudioSource(song, preference) {
    var levels = preference === 'lossless' ? LOSSLESS : (preference === 'standard' ? STANDARD : HIGH);
    return resolveLevels(song, levels);
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: true,
        foreignSources: ['qq'],
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      }
    }
  });
};
