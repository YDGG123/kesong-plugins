'use strict';

// 可颂官方纯音源插件：海棠（为酷我补完整音源地址）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'haitang';
  var ENDPOINT = 'https://musicapi.haitangw.net/music/kw.php';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
  var LOSSLESS = ['flac', '320', '128'];
  var HIGH = ['320', '128'];
  var STANDARD = ['128'];

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  async function probeAudio(rawUrl, seconds, format, headers) {
    var url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('播放地址格式不对');
    url = url.replace(/^http:\/\//i, 'https://');
    var res = null;
    try {
      res = await host.net.fetch(url, { method: 'HEAD', headers: headers, timeout: 10000 });
    } catch (e) { res = null; }
    if (!res || !res.ok || res.status === 405) {
      var getHeaders = {};
      for (var k in headers) getHeaders[k] = headers[k];
      getHeaders.Range = 'bytes=0-0';
      res = await host.net.fetch(url, { method: 'GET', headers: getHeaders, timeout: 10000 });
    }
    if (!res.ok) throw new Error('链接打不开（HTTP ' + res.status + '）');
    var type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type && !/audio|video|octet-stream|mpegurl/.test(type)) {
      throw new Error('返回的不是音频（' + type + '）');
    }
    var total = 0;
    var range = String(res.headers.get('content-range') || '');
    var match = range.match(/\/(\d+)\s*$/);
    if (match) total = parseInt(match[1], 10);
    if (!total) total = parseInt(String(res.headers.get('content-length') || '0'), 10) || 0;
    var bitrate = null, partial = false;
    if (total > 0 && seconds > 0) {
      bitrate = Math.round((total * 8) / seconds / 1000) * 1000;
      partial = bitrate < 40000;
    }
    return { url: url, format: format, bitrate: bitrate, headers: headers, partial: partial };
  }

  async function resolveLevels(song, levels) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) throw host.sources.error('invalid', '缺少歌曲 id');
    var seconds = song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var partial = null, lastMessage = '';
    for (var i = 0; i < levels.length; i++) {
      var level = levels[i];
      var body;
      try {
        var res = await host.net.fetch(ENDPOINT, {
          query: { id: ref, level: level, type: 'json' },
          headers: { 'User-Agent': UA },
          timeout: 10000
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
      if (code !== 200 || typeof url !== 'string' || !url) {
        lastMessage = String(body.msg == null ? ('code ' + code) : body.msg);
        continue;
      }
      var format = /\.m4a(\?|$)/i.test(url) || url.indexOf('mp4') >= 0 ? 'm4a' : 'mp3';
      try {
        var play = await probeAudio(url, seconds, format, { 'User-Agent': UA });
        if (!play.partial) return play;
        if (!partial) partial = play;
      } catch (e) {
        lastMessage = String((e && e.message) || e);
      }
    }
    if (partial) return partial;
    throw host.sources.error('no-stream', lastMessage ? ('海棠：' + lastMessage) : '海棠没给地址');
  }

  async function getAudioSource(song, preference) {
    var levels = preference === 'standard' ? STANDARD : (preference === 'high' ? HIGH : LOSSLESS);
    return resolveLevels(song, levels);
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: true,
        foreignSources: ['kuwo'],
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      }
    }
  });
};
