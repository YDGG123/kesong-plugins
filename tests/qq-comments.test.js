'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const pluginCode = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'qq', 'index.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'qq', 'plugin.json'), 'utf8'));
const LONG_CMID = '1!pWdY9ocguBtMb1cIuNWXP7mpEJSR5Sw0X3AmnrXV56wMLtmHJz4js253p5p3420F';

function baseDevice(now) {
  return {
    androidId: '0123456789abcdef',
    openUdid: 'open-udid-test',
    imei: '860000000000000',
    osRelease: '10',
    model: 'Pixel 6',
    sdk: 29,
    fingerprint: 'google/test/fingerprint',
    qimei: '123456789012345',
    qimei36: '0123456789abcdef0123456789abcdef0123',
    qimeiSavedAt: now,
    qimeiFailAt: 0,
    sessionUid: 'device-session-uid',
    sessionSid: 'device-session-sid',
    sessionVkey: 0,
  };
}

function response(payload) {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
    bytes: async () => new Uint8Array(Buffer.from(text, 'utf8')),
  };
}

function envelope(data, code = 0) {
  return { code: 0, req_0: { code, data } };
}

function qqComment(overrides = {}) {
  return {
    CmId: LONG_CMID,
    Content: 'QQ 音乐热评',
    Nick: '听歌的人',
    Avatar: 'http://thirdwx.qlogo.cn/avatar.jpg',
    PubTime: 1798550400,
    PraiseNum: 88,
    ReplyCnt: 6,
    IsPraised: 1,
    IsSelf: 0,
    SeqNo: '1798550400',
    ...overrides,
  };
}

function loadPlugin({ loggedIn = false } = {}) {
  const storage = new Map();
  const secrets = new Map();
  const requests = [];
  storage.set('device.v1', baseDevice(Date.now()));
  if (loggedIn) {
    secrets.set('session', JSON.stringify({
      userid: '10001',
      credential: {
        musicid: '10001',
        str_musicid: '10001',
        musickey: 'W_X_TEST_KEY',
        loginType: 2,
        musickeyCreateTime: Math.floor(Date.now() / 1000),
        keyExpiresIn: 7776000,
      },
      profile: { nickname: '测试用户', avatarUrl: 'https://y.qq.com/avatar.jpg' },
    }));
  }
  const replies = {
    hot: envelope({
      CommentList: {
        Comments: [
          qqComment(),
          qqComment({ CmId: '1!second-comment-id', Content: '   ', SeqNo: '1798550300' }),
          qqComment({
            CmId: '1!third-comment-id',
            Content: '第二条热评',
            Nick: '',
            Avatar: '',
            PubTime: 1798550000000,
            PraiseNum: 0,
            ReplyCnt: 0,
            IsPraised: 0,
            SeqNo: '1798550000',
          }),
        ],
        HasMore: 1,
        Total: 3964,
      },
    }),
    fresh: envelope({
      CommentList: {
        Comments: [
          qqComment({ CmId: '1!new-comment-id', Content: '最新评论', SeqNo: '1798550500' }),
        ],
        HasMore: true,
        Total: 412170,
      },
    }),
    count: envelope({ response: { count: 412170 } }),
    replies: envelope({
      CommentList: {
        Comments: [
          qqComment({
            CmId: '1!reply-one',
            Content: '楼中楼回复一',
            Nick: '回复者甲',
            PraiseNum: 12,
            ReplyCnt: 0,
            IsSelf: 1,
            SeqNo: '1127616203456699648',
            RankScore: '12',
            RepliedComments: [{
              CmId: LONG_CMID,
              Nick: '听歌的人',
              Content: 'QQ 音乐热评',
            }],
          }),
          qqComment({
            CmId: '1!reply-blank',
            Content: '   ',
            Nick: '空白回复',
            RankScore: '9',
            SeqNo: '1127616203456699649',
          }),
          qqComment({
            CmId: '1!reply-two',
            Content: '楼中楼回复二',
            Nick: '回复者乙',
            Avatar: '',
            PubTime: 1798550400000,
            PraiseNum: 0,
            ReplyCnt: 0,
            IsPraised: 0,
            IsSelf: 0,
            SeqNo: '1127616203456699650',
            RankScore: '0',
          }),
        ],
        HasMore: 1,
        Total: 166,
      },
    }),
    add: envelope({ SubCode: 0, Msg: '', AddedCmId: '1!added' }),
    del: envelope({ SubCode: 0, Msg: '' }),
    detail: envelope({ track_info: { id: 97773, mid: '0039MnYb0qxYhV', name: '晴天', singer: [{ name: '周杰伦' }], album: { name: '叶惠美', mid: 'album-mid' }, interval: 269 } }),
    readSeq: [],
    writeSeq: [],
    countSeq: [],
  };
  const host = {
    net: {
      async fetch(url, options) {
        const opts = options || {};
        requests.push({ url: String(url), options: opts });
        const u = new URL(String(url));
        if (u.hostname !== 'u.y.qq.com' || u.pathname !== '/cgi-bin/musicu.fcg') {
          throw new Error('未预期的请求：' + url);
        }
        const body = opts.json;
        const moduleName = body.req_0.module;
        const method = body.req_0.method;
        if (moduleName === 'music.globalComment.CommentRead') {
          if (replies.readSeq.length) return response(replies.readSeq.shift());
          if (method === 'GetReplyCommentList') return response(replies.replies);
          return response(method === 'GetHotCommentList' ? replies.hot : replies.fresh);
        }
        if (moduleName === 'music.globalComment.CommentCountSrv') {
          return response(replies.countSeq.length ? replies.countSeq.shift() : replies.count);
        }
        if (moduleName === 'music.globalComment.CommentWriteServer') {
          if (replies.writeSeq.length) return response(replies.writeSeq.shift());
          return response(method === 'AddComment' ? replies.add : replies.del);
        }
        if (moduleName === 'music.pf_song_detail_svr') return response(replies.detail);
        throw new Error('未处理的 musicu 模块：' + moduleName);
      },
      cookies: { clear() {} },
      websocket: {
        open: async () => {},
        send: async () => {},
        receive: async () => ({ data: '' }),
        close: async () => {},
      },
    },
    crypto: {
      async md5(text) { return crypto.createHash('md5').update(String(text)).digest('hex'); },
      async sha1(value, encoding) {
        const bytes = value && value.hex ? Buffer.from(String(value.hex), 'hex') : Buffer.from(String(value), 'utf8');
        const digest = crypto.createHash('sha1').update(bytes).digest();
        return encoding === 'hex' ? digest.toString('hex') : new Uint8Array(digest);
      },
      async randomBytes(length) { return new Uint8Array(length).fill(7); },
      async uuid() { return 'uuid-test'; },
      aes: { encrypt: async () => '' },
      rsa: { encrypt: async () => '' },
    },
    codec: {
      hex: {
        encode: async (bytes) => Buffer.from(bytes).toString('hex'),
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'hex')),
      },
      base64: {
        encode: async (value) => {
          if (value && value.hex) return Buffer.from(String(value.hex), 'hex').toString('base64');
          return Buffer.from(String(value), 'utf8').toString('base64');
        },
        decode: async (text) => new Uint8Array(Buffer.from(String(text), 'base64')),
      },
      utf8: {
        encode: async (text) => new Uint8Array(Buffer.from(String(text), 'utf8')),
        decode: async (bytes) => Buffer.from(bytes).toString('utf8'),
      },
      zlib: { decompress: async () => new Uint8Array() },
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
    slice: (value, start, end) => String(value).slice(start, end),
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
    requests,
    replies,
    secrets,
  };
}

const song = {
  id: '0039MnYb0qxYhV',
  source: 'qq',
  title: '晴天',
  artists: [{ name: '周杰伦' }],
  data: { qqSongMid: '0039MnYb0qxYhV', qqSongId: '97773' },
};

function dataRequests(requests, method) {
  return requests.filter((r) => r.options.json &&
    r.options.json.req_0.module === 'music.globalComment.CommentRead' &&
    r.options.json.req_0.method === method);
}

test('QQ 插件声明 comments@1：只读热评/最新/楼中楼、发主楼、删自己的评论', () => {
  assert.equal(manifest.version, '1.5.1');
  assert.ok(manifest.sources[0].requires.includes('comments@1'));
  const { comments } = loadPlugin();
  assert.equal(typeof comments.getComments, 'function');
  assert.equal(typeof comments.getReplies, 'function');
  assert.equal(typeof comments.postComment, 'function');
  assert.equal(typeof comments.deleteComment, 'function');
  assert.equal(comments.postReply, undefined, 'QQ 楼中楼写入待真机验证后再注册');
  assert.equal(comments.likeComment, undefined);
});

test('QQ 热评匿名读取：参数、评论数接口与长 CmId DTO 映射', async () => {
  const { comments, requests } = loadPlugin();
  const page = await comments.getComments(song, 'hot', '', 20);
  const reads = dataRequests(requests, 'GetHotCommentList');
  assert.equal(reads.length, 1);
  const body = reads[0].options.json;
  assert.deepEqual(body.req_0.param, {
    BizType: 1,
    BizId: '97773',
    LastCommentSeqNo: '',
    PageSize: 20,
    PageNum: 0,
    HotType: 1,
    WithAirborne: 0,
    PicEnable: 1,
  });
  assert.equal(body.comm.qq, undefined, '匿名读取不应携带登录账号');
  assert.equal(reads[0].options.headers.Cookie, undefined);
  assert.equal(reads[0].options.cookies, false);
  const countReq = requests.find((r) => r.options.json && r.options.json.req_0.module === 'music.globalComment.CommentCountSrv');
  assert.deepEqual(countReq.options.json.req_0.param, {
    request: { biz_id: '97773', biz_type: 1, biz_sub_type: 2 },
  });
  assert.equal(page.items.length, 2, '空白正文应过滤');
  assert.equal(page.items[0].id, LONG_CMID, 'QQ CmId 可超过 64 字符，插件不截断');
  assert.equal(page.items[0].content, 'QQ 音乐热评');
  assert.equal(page.items[0].user.nickname, '听歌的人');
  assert.equal(page.items[0].user.avatarUrl, 'https://thirdwx.qlogo.cn/avatar.jpg');
  assert.equal(page.items[0].createdAtMs, 1798550400000);
  assert.equal(page.items[0].likedCount, 88);
  assert.equal(page.items[0].liked, true);
  assert.equal(page.items[0].replyCount, 6);
  assert.equal(page.items[0].canDelete, false);
  assert.equal(page.items[1].user.nickname, '');
  assert.equal(page.items[1].user.avatarUrl, '');
  assert.equal(page.items[1].createdAtMs, 1798550000000, '已是毫秒的时间戳不应再次乘 1000');
  assert.equal(page.items[1].likedCount, 0);
  assert.equal(page.items[1].replyCount, 0);
  assert.equal(page.total, 412170, '总数应取评论数接口，而不是热评列表的 Total');
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, '1|1798550000');
});

test('QQ 最新评论分页：上一页最后一条 SeqNo 作为 LastCommentSeqNo，翻页不重复请求总数', async () => {
  const { comments, requests } = loadPlugin();
  const first = await comments.getComments(song, 'latest', '', 2);
  const reads = dataRequests(requests, 'GetNewCommentList');
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].options.json.req_0.param, {
    PageSize: 2,
    PageNum: 0,
    HashTagID: '',
    BizType: 1,
    PicEnable: 1,
    LastCommentSeqNo: '',
    SelfSeeEnable: 1,
    BizId: '97773',
    AudioEnable: 1,
  });
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, '1|1798550500');
  const second = await comments.getComments(song, 'latest', first.nextCursor, 2);
  const reads2 = dataRequests(requests, 'GetNewCommentList');
  assert.equal(reads2[1].options.json.req_0.param.PageNum, 1);
  assert.equal(reads2[1].options.json.req_0.param.LastCommentSeqNo, '1798550500');
  assert.equal(second.total, null, '翻页不再覆盖已有总数');
  const countReqs = requests.filter((r) => r.options.json && r.options.json.req_0.module === 'music.globalComment.CommentCountSrv');
  assert.equal(countReqs.length, 1);
});

test('QQ 评论数接口失败时回退列表 Total，且不拖垮评论读取', async () => {
  const { comments, replies } = loadPlugin();
  replies.countSeq = [{ code: 0, req_0: { code: -1, data: null } }];
  const page = await comments.getComments(song, 'hot', '', 20);
  assert.equal(page.items.length, 2);
  assert.equal(page.total, 3964);
});

test('QQ 登录读取携带账号凭证，自己的评论 canDelete 为 true；凭证失效自动匿名回退', async () => {
  const { comments, requests, replies } = loadPlugin({ loggedIn: true });
  replies.hot = envelope({
    CommentList: {
      Comments: [qqComment({ IsSelf: 1 })],
      HasMore: 0,
      Total: 1,
    },
  });
  const page = await comments.getComments(song, 'hot', '', 20);
  const readReq = dataRequests(requests, 'GetHotCommentList')[0];
  assert.equal(readReq.options.json.comm.qq, '10001');
  assert.match(readReq.options.headers.Cookie, /uin=10001/);
  assert.equal(page.items[0].canDelete, true);
  // 凭证失效时自动匿名读一次，仍能看到评论
  replies.hot = { code: 0, req_0: { code: 1000, data: null } };
  const anonHarness = loadPlugin({ loggedIn: true });
  anonHarness.replies.readSeq = [
    { code: 0, req_0: { code: 1000, data: null } },
    envelope({ CommentList: { Comments: [qqComment()], HasMore: 0, Total: 1 } }),
  ];
  const fallback = await anonHarness.comments.getComments(song, 'hot', '', 20);
  assert.equal(fallback.items.length, 1);
  const fallbackReads = dataRequests(anonHarness.requests, 'GetHotCommentList');
  assert.equal(fallbackReads.length, 2);
  assert.equal(fallbackReads[0].options.json.comm.qq, '10001');
  assert.equal(fallbackReads[1].options.json.comm.qq, undefined);
});

test('QQ 歌曲缺少数字 id 时按 songmid 查详情解析后读评论', async () => {
  const { comments, requests } = loadPlugin();
  const page = await comments.getComments({
    id: '0039MnYb0qxYhV', source: 'qq', title: '晴天', artists: [{ name: '周杰伦' }], data: {},
  }, 'hot', '', 20);
  const detailReq = requests.find((r) => r.options.json && r.options.json.req_0.module === 'music.pf_song_detail_svr');
  assert.ok(detailReq);
  assert.deepEqual(detailReq.options.json.req_0.param, { song_type: 0, song_mid: '0039MnYb0qxYhV' });
  assert.equal(page.items.length, 2);
});

test('QQ 楼中楼热评匿名读取：RootCmId、引用对象与首页总数', async () => {
  const { comments, requests } = loadPlugin();
  const first = await comments.getReplies(song, LONG_CMID, '', 10);
  const reads = dataRequests(requests, 'GetReplyCommentList');
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].options.json.req_0.param, {
    RootCmId: LONG_CMID,
    LastCommentSeqNo: '',
    PageSize: 10,
    LastRankScore: '',
    RankType: 1,
    PicEnable: 1,
  });
  assert.equal(reads[0].options.json.comm.qq, undefined, '匿名读取楼中楼不应携带登录账号');
  assert.equal(reads[0].options.headers.Cookie, undefined);
  assert.equal(reads[0].options.cookies, false);
  assert.equal(first.items.length, 2, '空白正文回复应过滤');
  assert.equal(first.items[0].id, '1!reply-one');
  assert.equal(first.items[0].content, '楼中楼回复一');
  assert.equal(first.items[0].user.nickname, '回复者甲');
  assert.equal(first.items[0].likedCount, 12);
  assert.equal(first.items[0].replyCount, 0);
  assert.equal(first.items[0].canDelete, false, '匿名态不能标记可删除');
  assert.deepEqual(first.items[0].replyTo, {
    commentId: LONG_CMID,
    nickname: '听歌的人',
    content: 'QQ 音乐热评',
  });
  assert.equal(first.items[1].user.nickname, '回复者乙');
  assert.equal(first.items[1].createdAtMs, 1798550400000, '毫秒时间戳不应再次乘 1000');
  assert.equal(first.items[1].likedCount, 0);
  assert.equal(first.items[1].liked, false);
  assert.equal(first.total, 166);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, '0|1127616203456699650', '末条是 0 赞，仍应带 RankScore 与 SeqNo 作为稳定游标');
});

test('QQ 楼中楼翻页：游标同时传 LastRankScore 与 LastCommentSeqNo，翻页不再覆盖总数', async () => {
  const { comments, requests, replies } = loadPlugin();
  replies.replies = envelope({
    CommentList: {
      Comments: [qqComment({
        CmId: '1!reply-next',
        Content: '下一页回复',
        Nick: '回复者丙',
        PraiseNum: 0,
        ReplyCnt: 0,
        SeqNo: '1127616203456699651',
        RankScore: '0',
      })],
      HasMore: 0,
      Total: 0,
    },
  });
  const page = await comments.getReplies(song, LONG_CMID, '0|1127616203456699650', 10);
  const read = dataRequests(requests, 'GetReplyCommentList')[0];
  assert.equal(read.options.json.req_0.param.LastRankScore, '0');
  assert.equal(read.options.json.req_0.param.LastCommentSeqNo, '1127616203456699650');
  assert.equal(page.items.length, 1);
  assert.equal(page.total, null, '翻页接口返回的 Total=0 不应覆盖首页总数');
  assert.equal(page.hasMore, false);
  assert.equal(page.nextCursor, '');
});

test('QQ 楼中楼边界：空回复目标拒绝、单页最多 20 条、游标不前进时停止翻页、登录失效匿名回退', async () => {
  const { comments, requests, replies } = loadPlugin();
  await assert.rejects(() => comments.getReplies(song, '   ', '', 10), (err) => err.code === 'invalid-argument');
  assert.equal(requests.length, 0);
  await comments.getReplies(song, LONG_CMID, '', 50);
  assert.equal(dataRequests(requests, 'GetReplyCommentList')[0].options.json.req_0.param.PageSize, 20);

  replies.replies = envelope({
    CommentList: {
      Comments: [qqComment({
        CmId: '1!reply-repeat',
        Content: '重复游标',
        RankScore: '0',
        SeqNo: '1127616203456699650',
      })],
      HasMore: 1,
      Total: 166,
    },
  });
  const stalled = await comments.getReplies(song, LONG_CMID, '0|1127616203456699650', 10);
  assert.equal(stalled.hasMore, false, '游标与请求相同不能再返回 hasMore');
  assert.equal(stalled.nextCursor, '');

  const anon = loadPlugin({ loggedIn: true });
  anon.replies.readSeq = [
    { code: 0, req_0: { code: 1000, data: null } },
    envelope({ CommentList: { Comments: [qqComment({
      CmId: '1!reply-fallback', Content: '匿名回退', RankScore: '1', SeqNo: '1',
    })], HasMore: 0, Total: 1 } }),
  ];
  const fallback = await anon.comments.getReplies(song, LONG_CMID, '', 10);
  assert.equal(fallback.items.length, 1);
  const fallbackReads = dataRequests(anon.requests, 'GetReplyCommentList');
  assert.equal(fallbackReads.length, 2);
  assert.equal(fallbackReads[0].options.json.comm.qq, '10001');
  assert.equal(fallbackReads[1].options.json.comm.qq, undefined);
});

test('QQ 楼中楼返回异常列表时保留明确错误', async () => {
  const { comments, replies } = loadPlugin();
  replies.replies = envelope({ CommentList: null });
  await assert.rejects(() => comments.getReplies(song, LONG_CMID, '', 10), /加载回复失败：返回格式异常/);
});

test('QQ 发评论：登录态、参数字段与内容校验，失败保留明确错误', async () => {
  const anon = loadPlugin();
  await assert.rejects(() => anon.comments.postComment(song, '你好'), (err) => err.code === 'auth-required');
  assert.equal(anon.requests.length, 0);

  const { comments, requests } = loadPlugin({ loggedIn: true });
  const result = await comments.postComment(song, '  新评论  ');
  assert.deepEqual(result, { comment: null });
  const req = requests[requests.length - 1];
  assert.equal(req.options.json.req_0.module, 'music.globalComment.CommentWriteServer');
  assert.equal(req.options.json.req_0.method, 'AddComment');
  assert.deepEqual(req.options.json.req_0.param, {
    Content: '新评论',
    BizType: 1,
    BizId: '97773',
  });
  assert.equal(req.options.json.comm.qq, '10001');
  assert.match(req.options.headers.Cookie, /uin=10001/);
  await assert.rejects(() => comments.postComment(song, '   '), (err) => err.code === 'invalid-argument');
  await assert.rejects(() => comments.postComment(song, '😀'.repeat(141)), (err) => err.code === 'invalid-argument');
  // 140 个 emoji 按字符计数可以发送（代理对不重复计数）
  await comments.postComment(song, '😀'.repeat(140));
  assert.equal(requests[requests.length - 1].options.json.req_0.param.Content.length, 280);
});

test('QQ 发评论业务失败与凭证失效映射', async () => {
  const { comments, replies } = loadPlugin({ loggedIn: true });
  replies.writeSeq = [envelope({ SubCode: 37, Msg: '评论内容不合适' })];
  await assert.rejects(() => comments.postComment(song, '你好'), /发表评论失败：评论内容不合适/);
  replies.writeSeq = [{ code: 0, req_0: { code: 1000, data: null } }];
  await assert.rejects(() => comments.postComment(song, '你好'), (err) => err.code === 'auth-required');
});

test('QQ 删除自己的评论：不额外解析歌曲、SubCode 非 0 报错、未登录不请求', async () => {
  const anon = loadPlugin();
  await assert.rejects(() => anon.comments.deleteComment(song, LONG_CMID), (err) => err.code === 'auth-required');
  assert.equal(anon.requests.length, 0);
  const { comments, requests, replies } = loadPlugin({ loggedIn: true });
  const result = await comments.deleteComment(song, LONG_CMID);
  assert.deepEqual(result, { deleted: true });
  assert.equal(requests.length, 1, '删除评论只需 CommentId，不应为歌曲 id 发额外请求');
  const req = requests[0];
  assert.equal(req.options.json.req_0.module, 'music.globalComment.CommentWriteServer');
  assert.equal(req.options.json.req_0.method, 'DelComment');
  assert.deepEqual(req.options.json.req_0.param, { CommentId: LONG_CMID });
  assert.equal(req.options.json.comm.qq, '10001');
  replies.writeSeq = [envelope({ SubCode: 5, Msg: '评论不存在' })];
  await assert.rejects(() => comments.deleteComment(song, LONG_CMID), /删除评论失败：评论不存在/);
  replies.writeSeq = [envelope({ SubCode: 0 })];
  await comments.deleteComment(song, '1!id');
  const retry = requests[requests.length - 1];
  assert.equal(retry.options.json.req_0.module, 'music.globalComment.CommentWriteServer');
  assert.equal(retry.options.json.req_0.method, 'DelComment');
  assert.deepEqual(retry.options.json.req_0.param, { CommentId: '1!id' });
});
