'use strict';

// 可颂官方纯音源插件：煎饼搜（为 QQ、酷狗、酷我、网易云补完整音源地址）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'jbsou';
  var HOME = 'https://www.jbsou.cn/';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
  var SUPPORTED = ['qq', 'netease', 'kugou', 'kuwo'];
  var COOKIE_TTL_MS = 10 * 60 * 1000;
  var BAD_MARKERS = [
    'remix', 'dj', '伴奏', '翻唱', 'cover', 'live', '现场', '纯音乐', '钢琴',
    '烟嗓', '治愈', '原唱', '童声', '合唱', '片段', '剪辑', '热播', '吉他',
    'karaoke', 'instrumental', 'ryavocal'
  ];
  var cookieValue = '';
  var cookieExpiresAt = 0;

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

  function hasBadMarker(title, candidateTitle) {
    var original = String(title == null ? '' : title).toLowerCase();
    var candidate = String(candidateTitle == null ? '' : candidateTitle).toLowerCase();
    for (var i = 0; i < BAD_MARKERS.length; i++) {
      var word = BAD_MARKERS[i];
      if (candidate.indexOf(word) >= 0 && original.indexOf(word) < 0) return true;
    }
    return false;
  }

  function scoreCandidate(title, artist, candidateTitle, candidateArtist) {
    var wanted = normalize(title);
    var got = normalize(candidateTitle);
    if (!wanted || !got) return -1000;
    var score = 0;
    if (got === wanted) score += 12;
    else if (got.indexOf(wanted) >= 0) score += 5;
    else if (wanted.indexOf(got) >= 0) score += 2;
    else return -1000;
    if (hasBadMarker(title, candidateTitle)) score -= 30;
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

  async function ensureCookie(forceRefresh) {
    if (!forceRefresh && cookieValue && Date.now() < cookieExpiresAt) return cookieValue;
    var res = await host.net.fetch(HOME, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 10000
    });
    if (!res.ok) throw host.sources.error('network', '煎饼搜首页打不开（HTTP ' + res.status + '）');
    var text = await res.text();
    var match = String(text || '').match(/mk_visit=([^";\s]+)/);
    if (!match) throw host.sources.error('network', '煎饼搜没给访客 Cookie');
    cookieValue = match[1];
    cookieExpiresAt = Date.now() + COOKIE_TTL_MS;
    return cookieValue;
  }

  async function postSearch(platform, keyword, cookie) {
    var res = await host.net.fetch(HOME, {
      method: 'POST',
      form: {
        input: keyword,
        filter: 'name',
        type: platform,
        page: '1'
      },
      headers: {
        'User-Agent': UA,
        'Cookie': 'mk_visit=' + cookie,
        'Origin': HOME.replace(/\/$/, ''),
        'Referer': HOME,
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 12000
    });
    return res;
  }

  async function search(platform, keyword) {
    var cookie = await ensureCookie(false);
    var res = await postSearch(platform, keyword, cookie);
    if (res.status === 403) {
      cookie = await ensureCookie(true);
      res = await postSearch(platform, keyword, cookie);
    }
    if (!res.ok) throw host.sources.error('network', '煎饼搜索失败（HTTP ' + res.status + '）');
    var body = await res.json();
    var items = body && Array.isArray(body.data) ? body.data : [];
    return { items: items, cookie: cookie };
  }

  async function probeAudio(rawUrl, seconds, headers) {
    var url = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw host.sources.error('no-stream', '煎饼搜给的地址格式不对');
    url = url.replace(/^http:\/\//i, 'https://');
    var res = await host.net.fetch(url, {
      method: 'GET',
      headers: Object.assign({}, headers, { Range: 'bytes=0-0' }),
      timeout: 12000
    });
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
    return {
      url: finalUrl,
      format: 'mp3',
      bitrate: bitrate,
      headers: { 'User-Agent': UA },
      partial: partial
    };
  }

  async function getAudioSource(song) {
    var source = String((song && song.source) || '').trim().toLowerCase();
    if (SUPPORTED.indexOf(source) < 0) {
      throw host.sources.error('invalid', '煎饼搜只支持 QQ、酷狗、酷我、网易云');
    }
    var title = String((song && song.title) || '').trim();
    if (!title) throw host.sources.error('invalid', '缺少歌曲标题');
    var artist = artistsText(song);
    var seconds = song.durationMs && song.durationMs > 0 ? song.durationMs / 1000 : 0;
    var keyword = artist ? (title + ' ' + artist) : title;
    var found = await search(source, keyword);
    var pick = pickBest(title, artist, found.items);
    if (!pick && artist) {
      found = await search(source, title);
      pick = pickBest(title, artist, found.items);
    }
    if (!pick) throw host.sources.error('no-stream', '煎饼搜没找到匹配的歌曲');
    var raw = String(pick.url || '').trim();
    if (!raw) throw host.sources.error('no-stream', '煎饼搜没给播放地址');
    var url;
    if (/^https?:\/\//i.test(raw)) url = raw;
    else if (raw.indexOf('//') === 0) url = 'https:' + raw;
    else url = HOME + raw.replace(/^\/+/, '');
    return probeAudio(url, seconds, {
      'User-Agent': UA,
      'Referer': HOME,
      'Cookie': 'mk_visit=' + found.cookie
    });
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