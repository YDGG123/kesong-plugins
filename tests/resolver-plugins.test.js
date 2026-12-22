'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadPlugin(name) {
  const dir = path.join(__dirname, '..', 'plugins', name);
  const code = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  const requests = [];
  let handler = async () => {
    throw new Error('没有配置模拟响应');
  };
  const host = {
    net: {
      async fetch(url, options) {
        const request = { url: String(url), options: options || {} };
        requests.push(request);
        return handler(request);
      },
    },
    sources: {
      registered: null,
      register(registration) {
        this.registered = registration;
      },
      error(code, message) {
        const err = new Error(message);
        err.code = code;
        return err;
      },
    },
  };
  const moduleObj = { exports: {} };
  new Function('module', 'exports', 'host', code)(moduleObj, moduleObj.exports, host);
  moduleObj.exports.activate(host);
  assert.ok(host.sources.registered, name + ' 应注册来源');
  return {
    manifest,
    requests,
    host,
    registration: host.sources.registered,
    capability: host.sources.registered.capabilities['playback.audio@1'],
    setHandler(fn) {
      handler = fn;
    },
  };
}

function makeResponse(payload, options = {}) {
  const status = options.status ?? 200;
  const headers = options.headers || {};
  const map = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  return {
    ok: status >= 200 && status < 300,
    status,
    url: options.url,
    headers: {
      get(name) {
        return map[String(name).toLowerCase()] ?? null;
      },
    },
    text: async () => text,
    json: async () => JSON.parse(text),
    bytes: async () => new Uint8Array(Buffer.from(text, 'utf8')),
  };
}

function audioResponse(url, options = {}) {
  const status = options.status ?? 206;
  return makeResponse('', {
    status,
    url,
    headers: {
      'content-type': options.contentType || 'audio/mpeg',
      'content-range': options.range || 'bytes 0-0/10792943',
    },
  });
}

const SONG = {
  id: '0039MnYb0qxYhV',
  title: '晴天',
  artists: [{ name: '周杰伦' }],
  durationMs: 269000,
  source: 'qq',
};

test('煎饼搜：取访客 Cookie、POST 搜索、跟随跳转并拒绝翻唱版本', async () => {
  const plugin = loadPlugin('jbsou');
  assert.deepEqual(plugin.capability.foreignSources, ['qq', 'netease', 'kugou', 'kuwo']);
  assert.equal(plugin.capability.foreignSongs, true);
  assert.ok(plugin.manifest.hosts.includes('www.jbsou.cn'));
  assert.ok(plugin.manifest.hosts.includes('*.kuwo.cn'));

  plugin.setHandler(async (req) => {
    assert.match(req.url, /^https:\/\//);
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse(
        '<script>try{document.cookie="mk_visit=1797915540-abc123;path=/;max-age=43200;SameSite=Lax";}catch(e){}</script>',
        { headers: { 'content-type': 'text/html' } },
      );
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      assert.equal(req.options.form.input, '晴天 周杰伦');
      assert.equal(req.options.form.type, 'qq');
      assert.equal(req.options.headers.Cookie, 'mk_visit=1797915540-abc123');
      return makeResponse({
        data: [
          { name: '晴天 (原唱 周杰伦) RyaVocal', artist: '周杰伦', url: 'api.php?get=url&id=cover' },
          { name: '晴天', artist: '周杰伦', url: 'api.php?get=url&id=orig' },
        ],
      });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=orig') {
      assert.equal(req.options.headers.Range, 'bytes=0-0');
      assert.equal(req.options.headers.Cookie, 'mk_visit=1797915540-abc123');
      return audioResponse('https://aqqmusic.tc.qq.com/orig.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });

  const result = await plugin.capability.getAudioSource(SONG, 'high');
  assert.equal(result.url, 'https://aqqmusic.tc.qq.com/orig.mp3');
  assert.equal(result.format, 'mp3');
  assert.equal(result.partial, false);
  assert.equal(result.bitrate, 321000);
  assert.equal(plugin.requests.length, 3);

  // 第二次取流复用缓存 Cookie，不再重新拉首页。
  await plugin.capability.getAudioSource(SONG, 'high');
  const homeFetches = plugin.requests.filter(
    (req) => req.url === 'https://www.jbsou.cn/' && !req.options.method,
  );
  assert.equal(homeFetches.length, 1);
});

test('煎饼搜：组合关键词无匹配时退回歌名再搜；仍然没有匹配则明确报错', async () => {
  const plugin = loadPlugin('jbsou');
  let searchCount = 0;
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=cookie-xyz;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      searchCount += 1;
      if (searchCount === 1) {
        assert.equal(req.options.form.input, '晴天 周杰伦');
        return makeResponse({ data: [{ name: '晴天', artist: '其他歌手', url: 'api.php?get=url&id=bad' }] });
      }
      assert.equal(req.options.form.input, '晴天');
      return makeResponse({ data: [{ name: '晴天', artist: '周杰伦', url: 'api.php?get=url&id=good' }] });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=good') {
      return audioResponse('https://kw-er.kuwo.cn/good.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });

  const ok = await plugin.capability.getAudioSource(SONG, 'high');
  assert.equal(ok.url, 'https://kw-er.kuwo.cn/good.mp3');
  assert.equal(searchCount, 2);

  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=cookie-xyz;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      return makeResponse({ data: [{ name: '晴天', artist: '其他歌手', url: 'api.php?get=url&id=bad' }] });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'no-stream',
  );
});

test('煎饼搜：403 时刷新 Cookie 重试，并拒绝不支持的来源', async () => {
  const plugin = loadPlugin('jbsou');
  let cookieSeq = 0;
  let postSeq = 0;
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      cookieSeq += 1;
      return makeResponse('document.cookie="mk_visit=cookie-' + cookieSeq + ';path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      postSeq += 1;
      if (postSeq === 1) {
        assert.equal(req.options.headers.Cookie, 'mk_visit=cookie-1');
        return makeResponse('forbidden', { status: 403 });
      }
      assert.equal(req.options.headers.Cookie, 'mk_visit=cookie-2');
      return makeResponse({ data: [{ name: '晴天', artist: '周杰伦', url: 'api.php?get=url&id=ok' }] });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=ok') {
      return audioResponse('https://m801.music.126.net/ok.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });

  const result = await plugin.capability.getAudioSource({ ...SONG, source: 'netease' }, 'standard');
  assert.equal(result.url, 'https://m801.music.126.net/ok.mp3');
  assert.equal(cookieSeq, 2);

  await assert.rejects(
    () => plugin.capability.getAudioSource({ ...SONG, source: 'migu' }, 'standard'),
    (err) => err.code === 'invalid',
  );
  assert.equal(postSeq, 2);
});

test('布谷：搜索匹配歌手、405 时改用 Range 探测，并拒绝翻唱与错歌手', async () => {
  const plugin = loadPlugin('buguyy');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://buguyy.top/api/search') {
      assert.equal(req.options.query.keyword, '晴天');
      return makeResponse({
        data: [
          { id: 'bad', title: '晴天', singer: '其他歌手' },
          { id: 'cover', title: '晴天(治愈版)', singer: '周杰伦/街道办GDC' },
          { id: 'good', title: '晴天', singer: '周杰伦' },
        ],
      });
    }
    if (req.url === 'https://buguyy.top/api/geturl') {
      assert.equal(req.options.query.id, 'good');
      return makeResponse({ url: 'http://car-er.kuwo.cn/good.mp3' });
    }
    if (req.url === 'https://car-er.kuwo.cn/good.mp3' && req.options.method === 'HEAD') {
      return makeResponse('', { status: 405 });
    }
    if (req.url === 'https://car-er.kuwo.cn/good.mp3' && req.options.method === 'GET') {
      assert.equal(req.options.headers.Range, 'bytes=0-0');
      return audioResponse('https://car-er.kuwo.cn/good.mp3');
    }
    throw new Error('意外的请求：' + req.url + ' ' + JSON.stringify(req.options));
  });

  const result = await plugin.capability.getAudioSource(SONG, 'high');
  assert.equal(result.url, 'https://car-er.kuwo.cn/good.mp3');
  assert.equal(result.partial, false);

  plugin.setHandler(async (req) => {
    if (req.url === 'https://buguyy.top/api/search') {
      return makeResponse({ data: [{ id: 'bad', title: '晴天', singer: '其他歌手' }] });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'no-stream',
  );
});

test('米兔：组合关键词搜索、把 http 地址升级为 https 并校验解析返回', async () => {
  const plugin = loadPlugin('mitu');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://api.qqmp3.vip/api/songs.php') {
      assert.equal(req.options.query.keyword, '晴天 周杰伦');
      assert.equal(req.options.query.type, 'search');
      assert.equal(req.options.headers.Origin, 'https://www.qqmp3.vip');
      return makeResponse({
        code: 200,
        data: [
          { rid: '238098', name: '晴天', artist: '心静的大守' },
          { rid: '50', name: '晴天', artist: '周杰伦' },
        ],
      });
    }
    if (req.url === 'https://api.qqmp3.vip/api/kw.php') {
      assert.equal(req.options.query.rid, '50');
      assert.equal(req.options.query.type, 'json');
      assert.equal(req.options.query.level, 'exhigh');
      return makeResponse({
        code: 200,
        data: { url: 'http://car-er.kuwo.cn/mitu.mp3', lrc: '' },
      });
    }
    if (req.url === 'https://car-er.kuwo.cn/mitu.mp3' && req.options.method === 'HEAD') {
      return audioResponse('https://car-er.kuwo.cn/mitu.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });

  const result = await plugin.capability.getAudioSource(SONG, 'lossless');
  assert.equal(result.url, 'https://car-er.kuwo.cn/mitu.mp3');
  assert.equal(result.format, 'mp3');
  assert.equal(result.partial, false);

  plugin.setHandler(async (req) => {
    if (req.url === 'https://api.qqmp3.vip/api/songs.php') {
      return makeResponse({ code: 200, data: [{ rid: '9', name: '晴天', artist: '周杰伦' }] });
    }
    if (req.url === 'https://api.qqmp3.vip/api/kw.php') {
      return makeResponse({ code: 500, msg: '解析失败', data: {} });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'no-stream' && /解析失败/.test(err.message),
  );
});