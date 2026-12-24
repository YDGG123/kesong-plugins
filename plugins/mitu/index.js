'use strict';

// 可颂官方纯音源插件：米兔音乐（为 QQ、酷狗、酷我、网易云补完整音源地址）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'mitu';
  var SEARCH_URL = 'https://www.qqmp3.vip/api/songs.php';
  var PARSE_URL = 'https://www.qqmp3.vip/api/kw.php';
  var REFERER = 'https://www.qqmp3.vip/';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  var SUPPORTED = ['qq', 'netease', 'kugou', 'kuwo'];
  var BAD_MARKERS = [
    'remix', 'dj', '伴奏', '翻唱', 'cover', 'live', '现场', '纯音乐', '钢琴',
    '烟嗓', '治愈', '原唱', '童声', '合唱', '片段', '剪辑', '热播', '吉他',
    'karaoke', 'instrumental', 'ryavocal'
  ];

  function artistsText(song) {
    var list = song && song.artists;
    if (!Array.isArray(list)) return '';
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var name = typeof item === 'string' ? item : (item && item.name) || '';
      if (name) out.push(String(name));
    }
    return out.join(' / ');
  }

  function normalize(raw) {
    return String(raw == null ? '' : raw)
      .toLowerCase()
      .replace(/\u3000/g, ' ')
      .replace(/\s+/g, '')
      .replace(/[·•・]/g, '');
  }

  function artistTokens(raw) {
    return String(raw == null ? '' : raw)
      .toLowerCase()
      .split(/[\/,，、&;；]|\bfeat\.?\b|\bft\.?\b/i)
      .map(function (item) {
        return normalize(item).replace(/^\.+|\.+$/g, '');
      })
      .filter(function (item) { return !!item; });
  }

  var VERSION_MARKERS = BAD_MARKERS.concat([
    'inst', 'ver', 'version', 'demo', 'acoustic', 'tv size', 'tvsize'
  ]);

  function hasMarkerWord(text, word) {
    var source = String(text == null ? '' : text).toLowerCase();
    var search = String(word == null ? '' : word).toLowerCase();
    if (!source || !search) return false;
    var from = 0;
    while (from <= source.length - search.length) {
      var idx = source.indexOf(search, from);
      if (idx < 0) return false;
      var before = idx > 0 ? source.charAt(idx - 1) : '';
      var after = idx + search.length < source.length
        ? source.charAt(idx + search.length)
        : '';
      var wordChar = /[a-z0-9]/;
      if (!wordChar.test(before) && !wordChar.test(after)) return true;
      from = idx + 1;
    }
    return false;
  }

  // 目标与候选的版本标记必须一致，避免 Live / Inst. / 伴奏 / 翻唱被主标题匹配放行。
  function hasBadMarker(title, candidateTitle) {
    var original = String(title == null ? '' : title);
    var candidate = String(candidateTitle == null ? '' : candidateTitle);
    for (var i = 0; i < VERSION_MARKERS.length; i++) {
      var marker = VERSION_MARKERS[i];
      if (hasMarkerWord(original, marker) !== hasMarkerWord(candidate, marker)) {
        return true;
      }
    }
    return false;
  }

  function splitTitle(raw) {
    var text = String(raw == null ? '' : raw);
    var main = text.replace(/[\(（\[【][^\)）\]】]*[\)）\]】]/g, ' ');
    return { text: text, main: normalize(main), full: normalize(text) };
  }

  function isVersionAlias(normalized) {
    for (var i = 0; i < VERSION_MARKERS.length; i++) {
      var marker = normalize(VERSION_MARKERS[i]);
      if (marker && normalized.indexOf(marker) >= 0) return true;
    }
    return false;
  }

  // 标题归一化变体：主标题、完整标题、括号内的别名（如 "아니 (Not)" → "아니" / "not"）。
  // 括号里的 Live / Inst. / 伴奏 / 翻唱等版本词不作为别名，避免匹配到不同版本。
  function titleVariants(raw) {
    var parts = splitTitle(raw);
    var out = [];
    if (parts.main) out.push(parts.main);
    if (parts.full && out.indexOf(parts.full) < 0) out.push(parts.full);
    var re = /[\(（\[【]([^\)）\]】]*)[\)）\]】]/g;
    var match;
    while ((match = re.exec(parts.text))) {
      var aliases = String(match[1] || '').split(/[\/,，、]/);
      for (var i = 0; i < aliases.length; i++) {
        var value = normalize(aliases[i]);
        if (!value || out.indexOf(value) >= 0) continue;
        if (isVersionAlias(value)) continue;
        out.push(value);
      }
    }
    return out;
  }

  function scoreTitle(title, candidateTitle) {
    var wanted = normalize(title);
    var got = normalize(candidateTitle);
    if (!wanted || !got) return -1000;
    if (got === wanted) return 12;
    var wantedVariants = titleVariants(title);
    var gotVariants = titleVariants(candidateTitle);
    var i;
    var j;
    for (i = 0; i < wantedVariants.length; i++) {
      for (j = 0; j < gotVariants.length; j++) {
        if (wantedVariants[i] === gotVariants[j]) return 11;
      }
    }
    if (got.indexOf(wanted) >= 0) return 8;
    if (wanted.indexOf(got) >= 0) return 4;
    for (i = 0; i < wantedVariants.length; i++) {
      for (j = 0; j < gotVariants.length; j++) {
        var a = wantedVariants[i];
        var b = gotVariants[j];
        if (a.length >= 2 && b.indexOf(a) >= 0) return 5;
        if (b.length >= 2 && a.indexOf(b) >= 0) return 4;
      }
    }
    return -1000;
  }

  function scoreCandidate(title, artist, candidateTitle, candidateArtist) {
    var score = scoreTitle(title, candidateTitle);
    if (score <= -1000) return -1000;
    if (hasBadMarker(title, candidateTitle)) return -1000;
    var wantedArtists = artistTokens(artist);
    var gotArtists = artistTokens(candidateArtist);
    if (wantedArtists.length > 0) {
      var exact = false;
      var partial = false;
      for (var i = 0; i < wantedArtists.length; i++) {
        for (var j = 0; j < gotArtists.length; j++) {
          if (gotArtists[j] === wantedArtists[i]) {
            exact = true;
          } else if (gotArtists[j].indexOf(wantedArtists[i]) >= 0 ||
              wantedArtists[i].indexOf(gotArtists[j]) >= 0) {
            partial = true;
          }
        }
      }
      if (exact) score += 10;
      else if (partial) score += 5;
      else score -= 8;
    }
    return score;
  }

  function pickBest(title, artist, items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    var threshold = artistTokens(artist).length > 0 ? 16 : 10;
    var best = null;
    var bestScore = -1000;
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var score = scoreCandidate(title, artist, item.name || item.title || '', item.artist || item.singer || '');
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    }
    if (!best || bestScore < threshold) return null;
    return best;
  }

  async function probeAudio(rawUrl, seconds) {
    var url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw host.sources.error('no-stream', '米兔给的地址格式不对');
    url = url.replace(/^http:\/\//i, 'https://');
    var headers = { 'User-Agent': UA };
    var res = null;
    try {
      res = await host.net.fetch(url, { method: 'HEAD', headers: headers, timeout: 10000 });
    } catch (e) {
      res = null;
    }
    if (!res || !res.ok || res.status === 405) {
      res = await host.net.fetch(url, {
        method: 'GET',
        headers: Object.assign({}, headers, { Range: 'bytes=0-0' }),
        timeout: 10000
      });
    }
    if (!res.ok) throw host.sources.error('no-stream', '链接打不开（HTTP ' + res.status + '）');
    var finalUrl = String(res.url || url).trim();
    if (/^http:\/\//i.test(finalUrl)) finalUrl = finalUrl.replace(/^http:\/\//i, 'https://');
    if (!/^https:\/\//i.test(finalUrl)) finalUrl = url;
    var type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type && !/audio|video|octet-stream|mpegurl/.test(type)) {
      throw host.sources.error('no-stream', '返回的不是音频（' + type + '）');
    }
    var total = 0;
    var range = String(res.headers.get('content-range') || '');
    var match = range.match(/\/(\d+)\s*$/);
    if (match) total = parseInt(match[1], 10);
    if (!total) total = parseInt(String(res.headers.get('content-length') || '0'), 10) || 0;
    var bitrate = null;
    var partial = false;
    if (total > 0 && seconds > 0) {
      bitrate = Math.round((total * 8) / seconds / 1000) * 1000;
      partial = bitrate < 40000;
    }
    var isFlac = /\.flac(\?|$)/i.test(finalUrl) || type.indexOf('flac') >= 0;
    return {
      url: finalUrl,
      format: isFlac ? 'flac' : 'mp3',
      bitrate: bitrate,
      headers: { 'User-Agent': UA },
      partial: partial
    };
  }

  async function search(keyword) {
    var res = await host.net.fetch(SEARCH_URL, {
      query: { keyword: keyword, type: 'search' },
      headers: {
        'User-Agent': UA,
        'Origin': 'https://www.qqmp3.vip',
        'Referer': REFERER,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 12000
    });
    if (!res.ok) throw host.sources.error('network', '米兔搜索失败（HTTP ' + res.status + '）');
    var body = await res.json();
    return body && Array.isArray(body.data) ? body.data : [];
  }

  async function getAudioSource(song, preference) {
    var source = String((song && song.source) || '').trim().toLowerCase();
    if (SUPPORTED.indexOf(source) < 0) {
      throw host.sources.error('invalid', '米兔只支持 QQ、酷狗、酷我、网易云');
    }
    var title = String((song && song.title) || '').trim();
    if (!title) throw host.sources.error('invalid', '缺少歌曲标题');
    var artist = artistsText(song);
    var seconds = song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var keyword = artist ? (title + ' ' + artist) : title;
    var items = await search(keyword);
    var pick = pickBest(title, artist, items);
    if (!pick && artist) {
      items = await search(title);
      pick = pickBest(title, artist, items);
    }
    if (!pick) throw host.sources.error('no-stream', '米兔没找到匹配的歌曲');
    var level = preference === 'lossless' ? 'lossless' : 'exhigh';
    var res = await host.net.fetch(PARSE_URL, {
      query: { rid: pick.rid, type: 'json', level: level, lrc: 'true' },
      headers: {
        'User-Agent': UA,
        'Origin': 'https://www.qqmp3.vip',
        'Referer': REFERER,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 12000
    });
    if (!res.ok) throw host.sources.error('network', '米兔取流失败（HTTP ' + res.status + '）');
    var body = await res.json();
    var code = body && body.code != null ? body.code : 0;
    var url = body && body.data && body.data.url;
    if (String(code) !== '200' || !url) {
      var msg = body && body.msg ? body.msg : ('code ' + code);
      throw host.sources.error('no-stream', '米兔：' + msg);
    }
    return probeAudio(url, seconds);
  }

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: true,
        foreignSources: ['qq', 'netease', 'kugou', 'kuwo'],
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      }
    }
  });
};