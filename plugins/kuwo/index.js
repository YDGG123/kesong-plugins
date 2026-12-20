'use strict';

// 可颂官方插件：酷我音乐（搜索 / 取流 / 歌词）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'kuwo';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1';
  var SEARCH = 'https://search.kuwo.cn/r.s';
  var PLAY = 'https://antiserver.kuwo.cn/anti.s';
  var LYRIC = 'https://m.kuwo.cn/newh5/singles/songinfoandlrc';
  var COVER_HOST = 'https://img1.kuwo.cn/star/albumcover';
  var ARTIST_HOST = 'https://img1.kuwo.cn/star/starheads/500';

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  function unescapeHtml(text) {
    text = String(text == null ? '' : text);
    if (text.indexOf('&') < 0) return text;
    var out = text
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'");
    out = out.replace(/&#(\d+);/g, function (m, d) {
      var code = parseInt(d, 10);
      return isNaN(code) ? m : String.fromCharCode(code);
    });
    out = out.replace(/&#x([0-9a-fA-F]+);/g, function (m, h) {
      var code = parseInt(h, 16);
      return isNaN(code) ? m : String.fromCharCode(code);
    });
    return out;
  }

  function coverOf(albumPic, artistPic) {
    var useArtist = !albumPic;
    var pic = useArtist ? artistPic : albumPic;
    if (!pic) return null;
    if (pic.indexOf('http') === 0) return pic.replace(/^http:\/\//, 'https://');
    var path = pic.charAt(0) === '/' ? pic.substring(1) : pic;
    if (useArtist) path = path.replace(/^\d+\//, '');
    return (useArtist ? ARTIST_HOST : COVER_HOST) + '/' + path;
  }

  function qualityOf(minfo) {
    if (/format:flac/i.test(minfo)) return 'flac';
    var top = 0;
    var re = /bitrate:(\d+)/g, m;
    while ((m = re.exec(minfo)) !== null) top = Math.max(top, asInt(m[1]));
    return top >= 320 ? '320k' : '128k';
  }

  function toSong(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var rawRid = String(raw.MUSICRID == null ? '' : raw.MUSICRID).trim();
    if (!rawRid) return null;
    var ref = rawRid.replace(/^MUSIC_/, '');
    if (!ref) return null;
    var title = String(raw.SONGNAME == null ? '' : raw.SONGNAME).trim();
    if (!title) return null;
    var artist = String(raw.ARTIST == null ? '' : raw.ARTIST).trim();
    var album = String(raw.ALBUM == null ? '' : raw.ALBUM).trim();
    var pic = String(raw.web_albumpic_short == null ? '' : raw.web_albumpic_short).trim();
    var artistPic = String(raw.web_artistpic_short == null ? '' : raw.web_artistpic_short).trim();
    var duration = asInt(raw.DURATION);
    var song = {
      id: ref,
      title: unescapeHtml(title),
      artists: [{ name: artist ? unescapeHtml(artist) : '未知歌手' }],
      quality: qualityOf(String(raw.MINFO == null ? '' : raw.MINFO)),
      vip: false,
      data: {}
    };
    if (album) song.album = { name: unescapeHtml(album) };
    var cover = coverOf(pic, artistPic);
    if (cover) song.coverUrl = cover;
    if (duration > 0) song.durationMs = duration * 1000;
    return song;
  }

  async function searchSongs(keyword, page, pageSize) {
    var pn = (Math.max(1, page) - 1) * pageSize;
    var res = await host.net.fetch(SEARCH, {
      query: {
        all: String(keyword || ''), ft: 'music', itemset: 'web_2013', client: 'kt',
        pn: String(pn), rn: String(pageSize), rformat: 'json', encoding: 'utf8',
        vipver: '1', show_copyright_off: '1', pcmp4: '1', isbang: '1', mobi: '1'
      },
      headers: { 'User-Agent': UA },
      timeout: 15000
    });
    if (!res.ok) throw host.sources.error('network', '酷我搜索失败（HTTP ' + res.status + '）');
    var body = await res.json();
    if (!body || typeof body !== 'object') throw host.sources.error('parse', '酷我搜索返回格式异常');
    var list = Array.isArray(body.abslist) ? body.abslist : [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var song = toSong(list[i]);
      if (song) items.push(song);
    }
    var total = asInt(body.TOTAL);
    if (total <= 0) total = items.length;
    return { items: items, total: total, hasMore: items.length >= pageSize };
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
    var fmt = /\.flac(\?|$)/i.test(url) ? 'flac' : format;
    return { url: url, format: fmt, bitrate: bitrate, headers: headers, partial: partial };
  }

  async function requestPlay(ref, format, br) {
    var query = { type: 'convert_url', format: format, response: 'url', rid: 'MUSIC_' + ref };
    if (br) query.br = br;
    var res = await host.net.fetch(PLAY, {
      query: query, headers: { 'User-Agent': UA }, timeout: 10000
    });
    if (!res.ok) throw new Error('酷我取流失败（HTTP ' + res.status + '）');
    var text = (await res.text()).trim();
    if (!/^https?:\/\//i.test(text)) {
      var preview = text.substring(0, 40);
      throw new Error('酷我没给播放地址（' + (preview || '空响应') + '）');
    }
    return text;
  }

  async function getAudioSource(song, preference) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) throw host.sources.error('invalid', '缺少歌曲 id');
    var seconds = song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var levels;
    if (preference === 'lossless') {
      levels = [{ format: 'flac', br: 'flac' }, { format: 'mp3', br: '320kmp3' }, { format: 'mp3' }];
    } else if (preference === 'standard') {
      levels = [{ format: 'mp3', br: '128kmp3' }, { format: 'mp3' }];
    } else {
      levels = [{ format: 'mp3', br: '320kmp3' }, { format: 'mp3' }];
    }
    var partial = null, lastMessage = '';
    for (var i = 0; i < levels.length; i++) {
      var level = levels[i];
      try {
        var url = await requestPlay(ref, level.format, level.br);
        var play = await probeAudio(url, seconds, level.format, { 'User-Agent': UA });
        if (!play.partial) return play;
        if (!partial) partial = play;
        lastMessage = '只给到试听片段';
      } catch (e) {
        lastMessage = String((e && e.message) || e);
      }
    }
    if (partial) return partial;
    throw host.sources.error('no-stream', lastMessage || '酷我没给播放地址');
  }

  function stamp(seconds) {
    var safe = isFinite(seconds) && seconds > 0 ? seconds : 0;
    var hundredths = Math.round(safe * 100);
    var min = Math.floor(hundredths / 6000);
    var rest = hundredths % 6000;
    var sec = Math.floor(rest / 100);
    var frac = rest % 100;
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return '[' + pad(min) + ':' + pad(sec) + '.' + pad(frac) + ']';
  }

  async function requestId() {
    var bytes = await host.crypto.randomBytes(16);
    var s = '';
    for (var i = 0; i < bytes.length; i++) {
      s += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return s;
  }

  async function getLyrics(song) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) return null;
    var lastBody = null;
    for (var attempt = 0; attempt < 3; attempt++) {
      var res = await host.net.fetch(LYRIC, {
        query: { musicId: ref, httpsStatus: '1', reqId: await requestId() },
        headers: { 'User-Agent': UA }, timeout: 15000
      });
      if (!res.ok) throw host.sources.error('network', '酷我歌词失败（HTTP ' + res.status + '）');
      var body = await res.json();
      lastBody = body;
      if (!body || typeof body !== 'object') return null;
      var data = body.data, status = asInt(body.status);
      if ((data == null || typeof data !== 'object') && status !== 0 && status !== 200) {
        if (attempt < 2) continue;
        throw host.sources.error('lyrics', '酷我歌词查询失败（' + status + '）');
      }
      var rawList = data && typeof data === 'object' ? data.lrclist : null;
      if (!Array.isArray(rawList) || rawList.length === 0) return null;
      var lines = [];
      for (var i = 0; i < rawList.length; i++) {
        var item = rawList[i];
        if (!item || typeof item !== 'object') continue;
        var text = unescapeHtml(item.lineLyric == null ? '' : item.lineLyric).trim();
        if (!text) continue;
        var sec = parseFloat(String(item.time == null ? '' : item.time));
        if (isNaN(sec)) sec = 0;
        lines.push(stamp(sec) + text);
      }
      if (!lines.length) return null;
      return { raw: lines.join('\n'), format: 'lrc' };
    }
    return null;
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'search@1': { searchSongs: searchSongs },
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: false,
        timeoutMs: 40000,
        getAudioSource: getAudioSource
      },
      'lyrics@1': { getLyrics: getLyrics }
    }
  });
};
