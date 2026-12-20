'use strict';

// 可颂官方插件：QQ 音乐（搜索 / vkey 取流 / 歌词）。
module.exports.activate = function (host) {
  var SOURCE_ID = 'qq';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1';
  var REFERER = 'https://y.qq.com/';
  var GUID = '10000';
  var SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/search_cp';
  var VKEY = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
  var LYRIC = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg';

  function asInt(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.trunc(v);
    var n = parseInt(String(v == null ? '' : v), 10);
    return isNaN(n) ? 0 : n;
  }

  function nonEmpty(v) {
    var text = String(v == null ? '' : v).trim();
    return text || null;
  }

  function qualityOf(raw) {
    if (asInt(raw.sizeflac) > 0) return 'flac';
    if (asInt(raw.size320) > 0) return '320k';
    return '128k';
  }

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
    var song = {
      id: mid,
      title: title,
      artists: singers.length ? singers.map(function (n) { return { name: n }; }) : [{ name: '未知歌手' }],
      quality: qualityOf(raw),
      vip: vip,
      data: {}
    };
    var album = nonEmpty(raw.albumname);
    if (album) song.album = { name: album };
    if (cover) song.coverUrl = cover;
    if (duration > 0) song.durationMs = duration * 1000;
    return song;
  }

  async function searchSongs(keyword, page, pageSize) {
    var res = await host.net.fetch(SEARCH, {
      query: {
        w: String(keyword || ''), format: 'json', p: String(page), n: String(pageSize),
        cr: '1', t: '0', aggr: '1', lossless: '0', flag_qc: '0'
      },
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      timeout: 15000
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

  async function fetchVkey(ref, filename, bitrate, format) {
    var param = {
      guid: GUID,
      songmid: [ref],
      songtype: [0],
      uin: '0',
      loginflag: 1,
      platform: '20'
    };
    if (filename) param.filename = [filename];
    var body = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: param
      },
      comm: { uin: 0, format: 'json', ct: 24, cv: 0 }
    };
    var res = await host.net.fetch(VKEY, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      json: body,
      timeout: 10000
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

  async function getLyrics(song) {
    var ref = String((song && song.id) || '').trim();
    if (!ref) return null;
    var res = await host.net.fetch(LYRIC, {
      query: {
        songmid: ref, pcachetime: String(Date.now()), g_tk: '5381', loginUin: '0',
        hostUin: '0', format: 'json', inCharset: 'utf8', outCharset: 'utf-8',
        notice: '0', platform: 'yqq.json', needNewCode: '0'
      },
      headers: { 'User-Agent': UA, 'Referer': REFERER },
      timeout: 15000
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

  host.sources.register({
    id: SOURCE_ID,
    capabilities: {
      'search@1': { searchSongs: searchSongs },
      'playback.audio@1': {
        qualities: ['standard', 'high', 'lossless'],
        foreignSongs: false,
        timeoutMs: 45000,
        getAudioSource: getAudioSource
      },
      'lyrics@1': { getLyrics: getLyrics }
    }
  });
};
