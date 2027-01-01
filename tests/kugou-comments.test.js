'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const pluginCode = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'kugou', 'index.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'kugou', 'plugin.json'), 'utf8'));
const SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
const CODE = 'fc4be23b4e972707f36b8a828a93ba8a';

function md5(text) {
  return crypto.createHash('md5').update(String(text)).digest('hex');
}

function response(payload) {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

function commentItem(overrides = {}) {
  return {
    id: 315129160,
    content: '好听到单曲循环',
    user_id: 4242,
    user_name: '测试用户',
    user_pic: 'http://imge.kugou.com/avatar.jpg',
    addtime: '2026-12-30 08:30:00',
    like: { count: 15, likenum: 15, haslike: false },
    reply_num: 2,
    special_child_id: '20505418',
    special_child_name: '周杰伦 - 晴天',
    ...overrides,
  };
}

function loadPlugin({ loggedIn = false } = {}) {
  const storage = new Map();
  const secrets = new Map();
  const requests = [];
  storage.set('device.v1', {
    dfid: 'dfid-test',
    mid: 'm'.repeat(32),
    uuid: '-',
    registered: true,
  });
  if (loggedIn) {
    secrets.set('session', JSON.stringify({
      token: 'kg-token-1',
      userid: '4242',
      nickname: '测试用户',
      avatar: 'https://imge.kugou.com/me.jpg',
    }));
  }
  const replies = {
    recommendPlaylists: { status: 1, error_code: 0, data: { special_list: [] } },
    rankHot: {
      status: 1,
      err_code: 0,
      childrenid: '20505418',
      count: 6,
      combine_count: 0,
      list: [
        commentItem(),
        commentItem({
          id: 2,
          content: '   ',
          user_id: 9,
        }),
        commentItem({
          id: 3,
          content: '第二页的热评',
          user_id: 7,
          user_name: '小酷',
          user_pic: 'https://imge.kugou.com/avatar2.jpg',
          addtime: '2026-12-29 23:59:59',
          like: { count: 0, likenum: 0, haslike: true },
          reply_num: 0,
        }),
      ],
    },
    rankLatest: {
      status: 1,
      err_code: 0,
      childrenid: '20505418',
      count: 1,
      list: [
        commentItem({ id: 8, content: '最新一条', reply_num: 0 }),
      ],
    },
    replyList: {
      status: 1,
      err_code: 0,
      comments_num: 3,
      current_page: 1,
      list: [
        commentItem({ id: 9001, content: '楼中楼回复', user_id: 9, user_name: '路人', puser: '测试用户', pcontent: '好听到单曲循环', pid: 315129160 }),
      ],
    },
    writeSeq: [],
    write: { status: 1, err_code: 0, data: {} },
  };
  const host = {
    net: {
      async fetch(url, options) {
        const opts = options || {};
        requests.push({ url: String(url), options: opts });
        if (!/^https:\/\//i.test(String(url))) throw new Error('仅允许 HTTPS 请求');
        const u = new URL(String(url));
        if (u.hostname !== 'gateway.kugou.com') throw new Error('域名未在白名单：' + u.hostname);
        if (u.pathname === '/v2/special_recommend') return response(replies.recommendPlaylists);
        if (u.pathname === '/r/v1/rank/topliked') return response(replies.rankHot);
        if (u.pathname === '/r/v1/rank/newest') return response(replies.rankLatest);
        if (u.pathname === '/mcomment/v1/hot_replylist') return response(replies.replyList);
        if (u.pathname === '/index.php') {
          return response(replies.writeSeq.length ? replies.writeSeq.shift() : replies.write);
        }
        throw new Error('未预期的请求：' + url);
      },
      cookies: { clear() {} },
    },
    crypto: {
      async md5(text) { return md5(text); },
      async randomBytes(length) { return new Uint8Array(length).fill(7); },
    },
    codec: {
      hex: {
        encode: async (bytes) => Buffer.from(bytes).toString('hex'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'hex')),
      },
      base64: {
        encode: async (bytes) => Buffer.from(bytes).toString('base64'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'base64')),
      },
      utf8: {
        encode: async (text) => new Uint8Array(Buffer.from(String(text), 'utf8')),
        decode: async (bytes) => Buffer.from(bytes).toString('utf8'),
      },
    },
    storage: {
      get: (key) => storage.get(key),
      set: (key, value) => storage.set(key, value),
      remove: (key) => storage.delete(key),
    },
    secrets: {
      get: async (key) => secrets.get(key),
      set: async (key, value) => secrets.set(key, value),
      remove: async (key) => secrets.delete(key),
    },
    sources: {
      registered: null,
      register(r) { this.registered = r; },
      error(code, message) { const err = new Error(message); err.code = code; return err; },
    },
  };
  const moduleObj = { exports: {} };
  new Function('module', 'exports', 'host', pluginCode)(moduleObj, moduleObj.exports, host);
  moduleObj.exports.activate(host);
  return {
    comments: host.sources.registered.capabilities['comments@1'],
    recs: host.sources.registered.capabilities['recommendations@1'],
    requests,
    replies,
    secrets,
  };
}

function verifySignature(query, body = '') {
  const copy = { ...query };
  delete copy.signature;
  const joined = Object.keys(copy).sort().map((k) => `${k}=${copy[k]}`).join('');
  return md5(SALT + joined + body + SALT);
}

const song = {
  id: 'B3A52A7A958BF0AED0EBFBA2E9A818B7',
  title: '晴天',
  artists: [{ name: '周杰伦' }],
  source: 'kugou',
  data: { cloudAudioId: '32100650', kugouHqHash: 'ac251544423473c2888b191f832144e7' },
};

test('酷狗插件声明 comments@1 与完整评论读写能力', () => {
  assert.equal(manifest.version, '1.3.4');
  assert.ok(manifest.sources[0].requires.includes('comments@1'));
  const { comments } = loadPlugin();
  assert.equal(typeof comments.getComments, 'function');
  assert.equal(typeof comments.getReplies, 'function');
  assert.equal(typeof comments.postComment, 'function');
  assert.equal(typeof comments.postReply, 'function');
  assert.equal(typeof comments.deleteComment, 'function');
});

test('酷狗最热评论按 top liked 拉取，签名、参数与 DTO 映射正确', async () => {
  const { comments, requests } = loadPlugin();
  const page = await comments.getComments(song, 'hot', '', 2);
  assert.equal(requests.length, 1);
  const req = requests[0];
  assert.equal(req.options.method || 'GET', 'GET');
  assert.equal(new URL(req.url).pathname, '/r/v1/rank/topliked');
  assert.equal(req.options.headers['x-router'], 'm.comment.service.kugou.com');
  assert.match(req.options.headers['User-Agent'], /11621/);
  assert.equal(req.options.query.appid, 3116);
  assert.equal(req.options.query.clientver, 11440);
  assert.equal(req.options.query.mixsongid, '32100650');
  assert.equal(req.options.query.extdata, song.id);
  assert.equal(req.options.query.schash, song.id);
  assert.equal(req.options.query.p, 1);
  assert.equal(req.options.query.pagesize, 2);
  assert.equal(req.options.query.code, CODE);
  assert.equal(req.options.query.ver, 10);
  assert.equal(req.options.query.signature, verifySignature(req.options.query));
  assert.equal(page.items.length, 2, '空白正文应被过滤');
  assert.equal(page.items[0].id, '315129160');
  assert.equal(page.items[0].content, '好听到单曲循环');
  assert.equal(page.items[0].user.nickname, '测试用户');
  assert.equal(page.items[0].user.avatarUrl, 'https://imge.kugou.com/avatar.jpg');
  assert.equal(page.items[0].createdAtMs, Date.UTC(2026, 11, 30, 0, 30, 0));
  assert.equal(page.items[0].likedCount, 15);
  assert.equal(page.items[0].liked, false);
  assert.equal(page.items[0].replyCount, 2);
  assert.equal(page.items[0].canDelete, false);
  assert.equal(page.items[1].liked, true);
  assert.equal(page.items[1].replyCount, 0);
  assert.equal(page.total, 6);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, '2');
  const second = await comments.getComments(song, 'hot', page.nextCursor, 2);
  assert.equal(requests[1].options.query.p, 2);
  assert.equal(second.items[0].id, '315129160');
});

test('酷狗最新评论走 newest，登录用户自己的评论可删除', async () => {
  const { comments, requests } = loadPlugin({ loggedIn: true });
  const page = await comments.getComments(song, 'latest', '', 20);
  assert.equal(new URL(requests[0].url).pathname, '/r/v1/rank/newest');
  assert.equal(requests[0].options.query.pagesize, 20);
  assert.equal(page.items[0].id, '8');
  assert.equal(page.items[0].canDelete, true);
  assert.equal(page.total, 1);
  assert.equal(page.hasMore, false);
  assert.equal(page.nextCursor, '');
});

test('酷狗楼层回复走 hot_replylist 且不带 comment 路由头，回复 id 映射父评论', async () => {
  const { comments, requests, replies } = loadPlugin();
  await comments.getComments(song, 'hot', '', 2);
  const page = await comments.getReplies(song, '315129160', '', 1);
  const req = requests[requests.length - 1];
  assert.equal(new URL(req.url).pathname, '/mcomment/v1/hot_replylist');
  assert.equal(req.options.method, 'POST');
  assert.equal(req.options.headers['x-router'], undefined, '楼层回复接口带 x-router 会被网关 Access Deny');
  assert.equal(req.options.query.childrenid, '20505418');
  assert.equal(req.options.query.tid, '315129160');
  assert.equal(req.options.query.mixsongid, '32100650');
  assert.equal(req.options.query.p, 1);
  assert.equal(req.options.query.pagesize, 1);
  assert.equal(req.options.query.signature, verifySignature(req.options.query));
  assert.equal(page.items[0].id, '9001');
  assert.equal(page.items[0].replyTo.nickname, '测试用户');
  assert.equal(page.items[0].replyTo.content, '好听到单曲循环');
  assert.equal(page.total, 3);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, '2');
  replies.replyList = { ...replies.replyList, comments_num: 1, list: [] };
  const exhausted = await comments.getReplies(song, '315129160', '2', 1);
  assert.equal(exhausted.hasMore, false);
  assert.equal(exhausted.nextCursor, '');
});

test('酷狗评论读接口遇到失效 token 响应时映射 auth-required', async () => {
  const { comments, replies } = loadPlugin();
  replies.rankHot = { status: 0, err_code: 20017 };
  await assert.rejects(() => comments.getComments(song, 'hot', '', 10), (err) => {
    assert.equal(err.code, 'auth-required');
    return true;
  });
});

test('酷狗楼中楼回复未缓存资源时会先用最新评论接口补取 childrenid', async () => {
  const { comments, requests } = loadPlugin();
  await comments.getReplies(song, '315129160', '', 10);
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0].url).pathname, '/r/v1/rank/newest');
  assert.equal(requests[0].options.query.pagesize, 1);
  assert.equal(new URL(requests[1].url).pathname, '/mcomment/v1/hot_replylist');
});

test('酷狗发评论：概念版签名 key、JSON body、childrenid 与内容校验', async () => {
  const { comments, requests } = loadPlugin({ loggedIn: true });
  await comments.getComments(song, 'hot', '', 2);
  const result = await comments.postComment(song, '  新评论  ');
  assert.deepEqual(result, { comment: null });
  const req = requests[requests.length - 1];
  assert.equal(new URL(req.url).pathname, '/index.php');
  assert.equal(req.options.method, 'POST');
  assert.equal(req.options.query.r, 'commentsv3/add');
  assert.equal(req.options.query.childrenid, '20505418');
  assert.equal(req.options.query.childrenname, '周杰伦 - 晴天');
  assert.equal(req.options.query.kugouid, '4242');
  assert.equal(req.options.query.clienttoken, 'kg-token-1');
  assert.equal(req.options.query.appid, 3116);
  assert.equal(req.options.query.clientver, 11440);
  assert.equal(req.options.query.dfid, 'dfid-test');
  assert.match(req.options.headers.Cookie, /token=kg-token-1/);
  assert.match(req.options.headers.Cookie, /userid=4242/);
  assert.equal(req.options.headers['Content-Type'], 'application/json; charset=UTF-8');
  assert.equal(req.options.headers['x-router'], 'm.comment.service.kugou.com');
  const body = JSON.parse(req.options.body);
  assert.deepEqual(body, {
    data: {
      content: '新评论',
      album_audio_id: 32100650,
      title: '晴天',
      images: [],
    },
  });
  assert.equal(
    req.options.query.key,
    md5('3116' + SALT + '11440' + req.options.query.clienttime + req.options.query.mid + req.options.body)
  );
  await assert.rejects(() => comments.postComment(song, '   '), (err) => err.code === 'invalid-argument');
  await assert.rejects(() => comments.postComment(song, '字'.repeat(141)), (err) => err.code === 'invalid-argument');
});

test('酷狗回复与删除评论：参数、key、楼中楼 tid 与登录态校验', async () => {
  const { comments, requests } = loadPlugin({ loggedIn: true });
  await comments.getComments(song, 'hot', '', 2);
  await comments.getReplies(song, '315129160', '', 10);
  await comments.postReply(song, '315129160', '回复内容');
  const replyReq = requests[requests.length - 1];
  assert.equal(replyReq.options.method, 'POST');
  assert.equal(replyReq.options.body, undefined);
  assert.equal(replyReq.options.query.r, 'commentsv2/reply');
  assert.equal(replyReq.options.query.tid, '315129160');
  assert.equal(replyReq.options.query.is_t, 1);
  assert.equal(replyReq.options.query.pid, 0);
  assert.equal(replyReq.options.query.content, '回复内容');
  assert.equal('extdata' in replyReq.options.query, false);
  assert.equal(
    replyReq.options.query.key,
    md5('3116' + SALT + '11440' + replyReq.options.query.clienttime + replyReq.options.query.mid)
  );
  await comments.deleteComment(song, '9001');
  const delReq = requests[requests.length - 1];
  assert.equal(delReq.options.method, 'GET');
  assert.equal(delReq.options.query.r, 'commentsv2/delcomment');
  assert.equal(delReq.options.query.cid, '9001');
  assert.equal(delReq.options.query.tid, '315129160', '删除楼中楼回复应带父评论 tid');
  await comments.deleteComment(song, '315129160');
  const topDel = requests[requests.length - 1];
  assert.equal(topDel.options.query.tid, undefined);
  assert.equal(
    topDel.options.query.key,
    md5('3116' + SALT + '11440' + topDel.options.query.clienttime + topDel.options.query.mid)
  );
});

test('酷狗未登录时不发写请求，写接口失效 token 映射 auth-required', async () => {
  const anon = loadPlugin();
  await assert.rejects(() => anon.comments.postComment(song, '你好'), (err) => err.code === 'auth-required');
  assert.equal(anon.requests.length, 0);
  const { comments, replies } = loadPlugin({ loggedIn: true });
  await comments.getComments(song, 'hot', '', 2);
  replies.write = { status: 0, err_code: 20018 };
  await assert.rejects(() => comments.postComment(song, '你好'), (err) => err.code === 'auth-required');
  replies.write = { status: 0, err_code: 20028, msg: '操作太频繁' };
  await assert.rejects(() => comments.postComment(song, '你好'), (err) => err.code === 'rate-limited');
});

test('酷狗缺少 mixsongid 时读评论给出明确错误且不发请求', async () => {
  const { comments, requests } = loadPlugin();
  await assert.rejects(
    () => comments.getComments({ id: 'hash-only', title: '无 ID', data: {} }, 'hot', '', 10),
    /缺少评论所需的信息/
  );
  assert.equal(requests.length, 0);
});


test('推荐歌单：带账号 Cookie 拉取酷狗推荐歌单并映射为公开歌单 DTO', async () => {
  const { recs, requests, replies } = loadPlugin({ loggedIn: true });
  assert.equal(typeof recs.getRecommendedPlaylists, 'function');
  replies.recommendPlaylists = {
    status: 1,
    error_code: 0,
    data: {
      has_next: 1,
      special_list: [
        { specialid: 6179624, specialname: '只有 specialid 的歌单不能打开' },
        {
          specialid: 6179625,
          global_collection_id: 'collection_3_410509924_48_0',
          specialname: '小资情调，与下午茶绝配',
          imgurl: 'http://c1.kgimg.com/custom/{size}/a.jpg',
          nickname: '陈燃潇潇',
          intro: '咖啡店适用曲目，爵士偏多',
          play_count: 3995452,
          song_count: 40,
        },
        { specialid: 6179625, specialname: '重复歌单' },
        { global_collection_id: 'collection_3_1_2_0', specialname: '  ' },
      ],
    },
  };
  const list = await recs.getRecommendedPlaylists();
  assert.equal(list.length, 1);
  const item = list[0];
  assert.equal(item.id, 'collection_3_410509924_48_0');
  assert.equal(item.name, '小资情调，与下午茶绝配');
  assert.equal(item.coverUrl, 'https://c1.kgimg.com/custom/480/a.jpg');
  assert.equal(item.creator, '陈燃潇潇');
  assert.equal(item.trackCount, 40);
  assert.equal(item.playCount, 3995452);
  assert.equal(item.description, '咖啡店适用曲目，爵士偏多');
  assert.deepEqual(item.data, { gid: 'collection_3_410509924_48_0', specialid: 6179625 });

  const req = requests[requests.length - 1];
  assert.equal(new URL(req.url).pathname, '/v2/special_recommend');
  assert.equal(req.options.headers['x-router'], 'specialrec.service.kugou.com');
  assert.match(req.options.headers.Cookie, /token=kg-token-1/);
  assert.match(req.options.headers.Cookie, /userid=4242/);
  const body = JSON.parse(req.options.body);
  assert.equal(body.userid, '4242');
  assert.equal(body.appid, 3116);
  assert.equal(body.clientver, 11440);
  assert.equal(body.special_recommend.withsong, 0);
  assert.equal(body.special_recommend.categoryid, 0);
  assert.equal(String(req.options.query.clienttime), body.clienttime);
  assert.equal(req.options.query.signature, verifySignature(req.options.query, req.options.body));
});

test('推荐歌单：未登录时不请求酷狗推荐接口', async () => {
  const { recs, requests } = loadPlugin();
  await assert.rejects(() => recs.getRecommendedPlaylists(), /还没登录酷狗账号/);
  assert.equal(requests.length, 0);
});
