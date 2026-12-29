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
  assert.equal(plugin.manifest.version, '1.0.3');
  assert.deepEqual(plugin.capability.qualities, ['standard', 'high']);
  assert.deepEqual(plugin.capability.foreignSources, ['qq', 'netease', 'kugou', 'kuwo']);
  assert.equal(plugin.capability.foreignSongs, true);
  assert.equal(plugin.capability.selfCrossSearch, true);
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
  assert.equal(plugin.manifest.version, '1.0.2');
  assert.deepEqual(plugin.capability.qualities, ['standard', 'high']);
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
  assert.equal(plugin.manifest.version, '1.0.3');
  assert.deepEqual(plugin.capability.qualities, ['standard', 'high', 'lossless']);
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.qqmp3.vip/api/songs.php') {
      assert.equal(req.options.query.keyword, '晴天 周杰伦');
      assert.equal(req.options.query.type, 'search');
      assert.equal(req.options.headers.Origin, 'https://www.qqmp3.vip');
      assert.match(req.options.headers['User-Agent'], /iPhone/);
      return makeResponse({
        code: 200,
        data: [
          { rid: '238098', name: '晴天', artist: '心静的大守' },
          { rid: '50', name: '晴天', artist: '周杰伦' },
        ],
      });
    }
    if (req.url === 'https://www.qqmp3.vip/api/kw.php') {
      assert.equal(req.options.query.rid, '50');
      assert.equal(req.options.query.type, 'json');
      assert.equal(req.options.query.level, 'lossless');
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
    if (req.url === 'https://www.qqmp3.vip/api/songs.php') {
      return makeResponse({ code: 200, data: [{ rid: '9', name: '晴天', artist: '周杰伦' }] });
    }
    if (req.url === 'https://www.qqmp3.vip/api/kw.php') {
      return makeResponse({ code: 500, msg: '解析失败', data: {} });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'no-stream' && /解析失败/.test(err.message),
  );
});

test('煎饼搜：低于 16kbps 的语音播报片段直接判失败，不当试听兜底', async () => {
  const plugin = loadPlugin('jbsou');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=voice-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      return makeResponse({
        data: [{ name: '我爱过你 于心有愧', artist: '卢卢快闭嘴', url: 'api.php?get=url&id=voice' }],
      });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=voice') {
      return audioResponse('https://kw-er.kuwo.cn/voice.mp3', {
        range: 'bytes 0-0/90000',
      });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource({
      id: '001jkNtM3ky7Ay',
      title: '我爱过你 于心有愧',
      artists: [{ name: '卢卢快闭嘴' }],
      durationMs: 223000,
      source: 'qq',
    }, 'lossless'),
    (err) => err.code === 'no-stream' && /语音播报/.test(err.message),
  );
});

test('煎饼搜：模式 B 跳过原曲平台，并发搜索两个目标平台并拒绝低码率语音片段', async () => {
  const plugin = loadPlugin('jbsou');
  const postTypes = [];
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=cross-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      const type = req.options.form.type;
      postTypes.push(type);
      assert.equal(req.options.form.input, '我爱过你 于心有愧 卢卢快闭嘴');
      if (type === 'netease') {
        return makeResponse({
          data: [{ name: '我爱过你 于心有愧', artist: '卢卢快闭嘴', url: 'api.php?get=url&id=wy-voice' }],
        });
      }
      if (type === 'kugou') {
        return makeResponse({
          data: [{ name: '我爱过你 于心有愧', artist: '卢卢快闭嘴', url: 'api.php?get=url&id=kg-full' }],
        });
      }
      throw new Error('模式 B 不应搜索原曲平台：' + type);
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=wy-voice') {
      return audioResponse('https://m801.music.126.net/voice.mp3', {
        range: 'bytes 0-0/90000',
      });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=kg-full') {
      return audioResponse('https://fsandroid.kugou.com/full.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });
  const result = await plugin.capability.getAudioSource({
    id: '001jkNtM3ky7Ay',
    title: '我爱过你 于心有愧',
    artists: [{ name: '卢卢快闭嘴' }],
    durationMs: 223000,
    source: 'qq',
    candidates: [],
  }, 'lossless');
  assert.equal(result.url, 'https://fsandroid.kugou.com/full.mp3');
  assert.equal(result.viaSource, 'kugou');
  assert.equal(result.partial, false);
  assert.deepEqual(postTypes.sort(), ['kugou', 'netease']);
  assert.equal(plugin.requests.filter((req) => req.url === 'https://www.jbsou.cn/' && !req.options.method).length, 1);
});

const KOREAN_SONG = {
  id: 'kugou:NOT',
  title: '아니 (Not)',
  artists: [{ name: 'PUNCH' }],
  durationMs: 223000,
  source: 'kugou',
};

test('煎饼搜：括号别名（아니 (Not)）可匹配主标题或英文别名，仍拒绝 Inst. 版本', async () => {
  const plugin = loadPlugin('jbsou');
  let target = 'orig';
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=korean-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      assert.equal(req.options.form.input, '아니 (Not) PUNCH');
      assert.equal(req.options.form.type, 'kugou');
      const data = target === 'orig'
        ? [
            { name: '아니 (Inst.)', artist: 'PUNCH', url: 'api.php?get=url&id=inst' },
            { name: '아니', artist: 'PUNCH', url: 'api.php?get=url&id=orig' },
          ]
        : [
            { name: '아니 (Inst.)', artist: 'PUNCH', url: 'api.php?get=url&id=inst' },
            { name: 'Not', artist: 'PUNCH', url: 'api.php?get=url&id=alias' },
          ];
      return makeResponse({ data });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=orig') {
      return audioResponse('https://fsandroid.kugou.com/not-orig.mp3', {
        range: 'bytes 0-0/7368840',
      });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=alias') {
      return audioResponse('https://fsandroid.kugou.com/not-alias.mp3', {
        range: 'bytes 0-0/7368840',
      });
    }
    throw new Error('意外的请求：' + req.url);
  });

  const byMainTitle = await plugin.capability.getAudioSource(KOREAN_SONG, 'lossless');
  assert.equal(byMainTitle.url, 'https://fsandroid.kugou.com/not-orig.mp3');
  assert.equal(byMainTitle.partial, false);
  assert.equal(byMainTitle.bitrate, 264000);
  assert.ok(!plugin.requests.some((req) => req.url.endsWith('id=inst')));

  target = 'alias';
  const byAlias = await plugin.capability.getAudioSource(KOREAN_SONG, 'lossless');
  assert.equal(byAlias.url, 'https://fsandroid.kugou.com/not-alias.mp3');
  assert.ok(!plugin.requests.some((req) => req.url.endsWith('id=inst')));
});

test('煎饼搜：别名匹配不会放过不同歌手的同名歌曲', async () => {
  const plugin = loadPlugin('jbsou');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=korean-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      return makeResponse({
        data: [
          { name: '아니', artist: '其他歌手', url: 'api.php?get=url&id=bad' },
          { name: 'Not', artist: 'OTHER', url: 'api.php?get=url&id=bad2' },
        ],
      });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(KOREAN_SONG, 'lossless'),
    (err) => err.code === 'no-stream',
  );
});

test('布谷：括号别名歌曲匹配主标题并过滤 Inst. 版本', async () => {
  const plugin = loadPlugin('buguyy');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://buguyy.top/api/search') {
      assert.equal(req.options.query.keyword, '아니 (Not)');
      return makeResponse({
        data: [
          { id: 'inst', title: '아니 (Inst.)', singer: 'PUNCH' },
          { id: 'orig', title: '아니', singer: 'PUNCH' },
        ],
      });
    }
    if (req.url === 'https://buguyy.top/api/geturl') {
      assert.equal(req.options.query.id, 'orig');
      return makeResponse({ url: 'http://car-er.kuwo.cn/not.mp3' });
    }
    if (req.url === 'https://car-er.kuwo.cn/not.mp3' && req.options.method === 'HEAD') {
      return audioResponse('https://car-er.kuwo.cn/not.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });
  const result = await plugin.capability.getAudioSource(KOREAN_SONG, 'high');
  assert.equal(result.url, 'https://car-er.kuwo.cn/not.mp3');
});

test('米兔：改用 www 主站与移动 UA，括号别名歌曲匹配且 Inst. 被过滤', async () => {
  const plugin = loadPlugin('mitu');
  plugin.setHandler(async (req) => {
    if (req.url.startsWith('https://www.qqmp3.vip/')) {
      assert.match(req.options.headers['User-Agent'], /iPhone/);
      assert.equal(req.options.headers.Referer, 'https://www.qqmp3.vip/');
    }
    if (req.url === 'https://www.qqmp3.vip/api/songs.php') {
      assert.equal(req.options.query.keyword, '아니 (Not) PUNCH');
      return makeResponse({
        code: 200,
        data: [
          { rid: 'inst', name: '아니 (Inst.)', artist: 'PUNCH' },
          { rid: 'orig', name: '아니', artist: 'PUNCH' },
        ],
      });
    }
    if (req.url === 'https://www.qqmp3.vip/api/kw.php') {
      assert.equal(req.options.query.rid, 'orig');
      return makeResponse({
        code: 200,
        data: { url: 'http://car-er.kuwo.cn/mitu-not.mp3', lrc: '' },
      });
    }
    if (req.url === 'https://car-er.kuwo.cn/mitu-not.mp3' && req.options.method === 'HEAD') {
      return audioResponse('https://car-er.kuwo.cn/mitu-not.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });
  const result = await plugin.capability.getAudioSource(KOREAN_SONG, 'lossless');
  assert.equal(result.url, 'https://car-er.kuwo.cn/mitu-not.mp3');
  assert.ok(!plugin.requests.some((req) => req.url === 'https://www.qqmp3.vip/api/kw.php' && req.options.query.rid === 'inst'));
});

test('米兔：搜索被 WAF 403 时给出网络错误', async () => {
  const plugin = loadPlugin('mitu');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.qqmp3.vip/api/songs.php') {
      return makeResponse('forbidden', { status: 403 });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'network' && /403/.test(err.message),
  );
});

test('煎饼搜：目标标注 Live 时不会用普通版顶替，且歌名含 live 子串不误判', async () => {
  const liveSong = {
    id: 'kugou:QT-LIVE',
    title: '晴天 (Live)',
    artists: [{ name: '周杰伦' }],
    durationMs: 269000,
    source: 'kugou',
  };
  const plugin = loadPlugin('jbsou');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=live-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      return makeResponse({
        data: [
          { name: '晴天', artist: '周杰伦', url: 'api.php?get=url&id=studio' },
          { name: '晴天 (伴奏)', artist: '周杰伦', url: 'api.php?get=url&id=inst' },
        ],
      });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => plugin.capability.getAudioSource(liveSong, 'lossless'),
    (err) => err.code === 'no-stream',
  );
  assert.ok(!plugin.requests.some((req) => req.url.endsWith('id=studio')));

  const alivePlugin = loadPlugin('jbsou');
  alivePlugin.setHandler(async (req) => {
    if (req.url === 'https://www.jbsou.cn/' && !req.options.method) {
      return makeResponse('document.cookie="mk_visit=alive-cookie;path=/";');
    }
    if (req.url === 'https://www.jbsou.cn/' && req.options.method === 'POST') {
      return makeResponse({
        data: [
          { name: 'Alive (Live)', artist: '测试歌手', url: 'api.php?get=url&id=live' },
        ],
      });
    }
    if (req.url === 'https://www.jbsou.cn/api.php?get=url&id=live') {
      return audioResponse('https://fsandroid.kugou.com/alive.mp3');
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => alivePlugin.capability.getAudioSource(
      { id: 'kugou:ALIVE', title: 'Alive', artists: [{ name: '测试歌手' }], durationMs: 200000, source: 'kugou' },
      'high',
    ),
    (err) => err.code === 'no-stream',
  );
});

function audioRangeResponse(url, options = {}) {
  const bytes = options.bytes || Buffer.from('ID3\u0003\u0000\u0000\u0000\u0000\u0000', 'binary');
  const text = bytes.toString('binary');
  const headers = {
    'content-type': options.contentType || 'audio/mpeg',
    'content-range': options.range || 'bytes 0-63/10792943',
  };
  const map = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: true,
    status: options.status ?? 206,
    url,
    headers: { get(name) { return map[String(name).toLowerCase()] ?? null; } },
    bytes: async () => new Uint8Array(bytes),
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

test('QQ 音乐补源：manifest 与能力声明为 QQ 单平台最高 320K，不伪称无损', () => {
  const plugin = loadPlugin('qqbackup');
  assert.equal(plugin.manifest.id, 'kesong-qqbackup');
  assert.equal(plugin.manifest.version, '1.0.0');
  assert.deepEqual(plugin.capability.qualities, ['standard', 'high']);
  assert.deepEqual(plugin.capability.foreignSources, ['qq']);
  assert.equal(plugin.capability.foreignSongs, true);
  assert.equal(plugin.capability.selfCrossSearch, undefined);
  assert.ok(plugin.manifest.hosts.includes('cyapi.top'));
  assert.ok(plugin.manifest.hosts.includes('api.xunhuisi.store'));
  assert.ok(plugin.manifest.hosts.includes('*.stream.qqmusic.qq.com'));
});

test('QQ 音乐补源：cyapi 首枚 key 失败自动换第二枚并返回 320K MP3', async () => {
  const plugin = loadPlugin('qqbackup');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://cyapi.top/API/qq_music.php') {
      assert.equal(req.options.query.mid, SONG.id);
      assert.equal(req.options.query.type, 'json');
      assert.equal(req.options.query.quality, 'lossless');
      if (req.options.query.apikey.startsWith('1ffdf')) {
        return makeResponse('busy', { status: 503 });
      }
      assert.ok(req.options.query.apikey.startsWith('2baf'));
      return makeResponse({ url: 'http://isure6.stream.qqmusic.qq.com/M800-sunny.mp3', duration: 269 });
    }
    if (req.url === 'https://isure6.stream.qqmusic.qq.com/M800-sunny.mp3') {
      assert.equal(req.options.method, 'GET');
      assert.equal(req.options.headers.Range, 'bytes=0-63');
      assert.equal(req.options.headers.Referer, 'https://y.qq.com/');
      return audioRangeResponse(req.url);
    }
    throw new Error('意外的请求：' + req.url);
  });

  const result = await plugin.capability.getAudioSource(SONG, 'lossless');
  assert.equal(result.url, 'https://isure6.stream.qqmusic.qq.com/M800-sunny.mp3');
  assert.equal(result.format, 'mp3');
  assert.equal(result.bitrate, 321000);
  assert.equal(result.partial, false);
  assert.equal(result.headers.Referer, 'https://y.qq.com/');
  const cyRequests = plugin.requests.filter((r) => r.url === 'https://cyapi.top/API/qq_music.php');
  assert.equal(cyRequests.length, 2);
  assert.ok(!plugin.requests.some((r) => r.url === 'https://api.xunhuisi.store/API/QQMusic/Song.php'));
});

test('QQ 音乐补源：cyapi 两枚 key 都失败时回退巡回寺 M4A AAC，并如实识别格式与码率', async () => {
  const plugin = loadPlugin('qqbackup');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://cyapi.top/API/qq_music.php') {
      return makeResponse({ error: 'key invalid' });
    }
    if (req.url === 'https://api.xunhuisi.store/API/QQMusic/Song.php') {
      assert.equal(req.options.query.mid, SONG.id);
      assert.equal(req.options.query.type, 'json');
      return makeResponse({
        code: 200,
        music_url: 'http://isure6.stream.qqmusic.qq.com/M500-xun.m4a',
        title: '晴天',
      });
    }
    if (req.url === 'https://isure6.stream.qqmusic.qq.com/M500-xun.m4a') {
      return audioRangeResponse(req.url, {
        contentType: 'audio/mp4',
        range: 'bytes 0-63/6519764',
        bytes: Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypmp42', 'ascii')]),
      });
    }
    throw new Error('意外的请求：' + req.url);
  });

  const result = await plugin.capability.getAudioSource(SONG, 'high');
  assert.equal(result.url, 'https://isure6.stream.qqmusic.qq.com/M500-xun.m4a');
  assert.equal(result.format, 'm4a');
  assert.equal(result.bitrate, 194000);
  assert.equal(result.partial, false);
  const cyRequests = plugin.requests.filter((r) => r.url === 'https://cyapi.top/API/qq_music.php');
  assert.equal(cyRequests.length, 2);
  assert.ok(plugin.requests.some((r) => r.url === 'https://api.xunhuisi.store/API/QQMusic/Song.php'));
});

test('QQ 音乐补源：cyapi 给试听片段时继续找巡回寺完整流；两路都失败汇总原因', async () => {
  const plugin = loadPlugin('qqbackup');
  plugin.setHandler(async (req) => {
    if (req.url === 'https://cyapi.top/API/qq_music.php') {
      return makeResponse({ url: 'https://isure6.stream.qqmusic.qq.com/preview.mp3' });
    }
    if (req.url === 'https://isure6.stream.qqmusic.qq.com/preview.mp3') {
      return audioRangeResponse(req.url, { range: 'bytes 0-63/300000' });
    }
    if (req.url === 'https://api.xunhuisi.store/API/QQMusic/Song.php') {
      return makeResponse({ music_url: 'https://isure6.stream.qqmusic.qq.com/full.mp3' });
    }
    if (req.url === 'https://isure6.stream.qqmusic.qq.com/full.mp3') {
      // 时长按 269s 计算：10,792,943 字节 ≈ 321000
      return audioRangeResponse(req.url, { range: 'bytes 0-63/10792943' });
    }
    throw new Error('意外的请求：' + req.url);
  });
  const result = await plugin.capability.getAudioSource(SONG, 'high');
  assert.equal(result.url, 'https://isure6.stream.qqmusic.qq.com/full.mp3');
  assert.equal(result.partial, false);

  const failing = loadPlugin('qqbackup');
  failing.setHandler(async (req) => {
    if (req.url === 'https://cyapi.top/API/qq_music.php') {
      return makeResponse('bad gateway', { status: 502 });
    }
    if (req.url === 'https://api.xunhuisi.store/API/QQMusic/Song.php') {
      return makeResponse({ code: 500, msg: '无版权' });
    }
    throw new Error('意外的请求：' + req.url);
  });
  await assert.rejects(
    () => failing.capability.getAudioSource(SONG, 'high'),
    (err) => err.code === 'no-stream' && /cyapi：HTTP 502/.test(err.message) && /巡回寺：无版权/.test(err.message),
  );

  await assert.rejects(
    () => failing.capability.getAudioSource({ ...SONG, id: '' }, 'high'),
    (err) => err.code === 'invalid',
  );
});
