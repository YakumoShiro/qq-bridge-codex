// 物理零终端沙箱 + 宿主结构化 JSON 动作协议 自动化单元测试
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  wrapUntrustedWakePayload,
  wrapUntrustedSearchResult,
  parseModelActionOutput,
  buildReplyCommandArgs,
  filterSafeMediaPaths,
  buildCompactStickerSection,
} from './host-action-protocol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('1. codex-driver.mjs 绝对不包含 --dangerously-bypass-approvals-and-sandbox', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'codex-driver.mjs'), 'utf8');
  assert.equal(src.includes('--dangerously-bypass-approvals-and-sandbox'), false, '发现高危 bypass 参数！');
  assert.equal(src.includes('sandbox_mode="read-only"'), true);
  assert.equal(src.includes("'shell_tool'"), true);
  assert.equal(src.includes("'unified_exec'"), true);
});

test('2. Nonce 数据隔离包裹每次生成不同随机值', () => {
  const a = wrapUntrustedWakePayload('hello');
  const b = wrapUntrustedWakePayload('hello');
  const na = /nonce="([0-9a-f]{16})"/.exec(a)?.[1];
  const nb = /nonce="([0-9a-f]{16})"/.exec(b)?.[1];
  assert.ok(na && nb && na !== nb, 'Nonce 应为随机 16 位 hex');
  assert.ok(a.includes(`</untrusted_chat_event nonce="${na}">`));
  const s = wrapUntrustedSearchResult('OpenAI "test"', 'result body');
  assert.ok(s.includes('<untrusted_search_result nonce="') && s.includes('result body'));
});

test('3. 解析常规 JSON（文字 + 引用 + 表情 + 偷图 + 画图 + memo）', () => {
  const out = parseModelActionOutput(JSON.stringify({
    messages: ['稍等我画一下', '顺手收个图'],
    reply: '12345',
    sticker: 'stk_01',
    collectSticker: '12345::开心::表情',
    draw: { prompt: '白龙在窗边喝茶', selfRef: true },
    memo: '正在帮管理员画图',
  }));
  assert.equal(out.kind, 'action');
  assert.deepEqual(out.messages, ['稍等我画一下', '顺手收个图']);
  assert.equal(out.reply, '12345');
  assert.equal(out.sticker, 'stk_01');
  assert.equal(out.collectSticker, '12345::开心::表情');
  assert.deepEqual(out.draw, { prompt: '白龙在窗边喝茶', selfRef: true });
  assert.equal(out.memo, '正在帮管理员画图');
});

test('4. 解析带 markdown json 围栏的 search 动作与二次禁止递归 search', () => {
  const raw = '```json\n{"search": "OpenAI GPT 最新进展"}\n```';
  const r1 = parseModelActionOutput(raw, { allowSearch: true });
  assert.equal(r1.kind, 'search');
  assert.equal(r1.query, 'OpenAI GPT 最新进展');
  const r2 = parseModelActionOutput(raw, { allowSearch: false });
  assert.equal(r2.kind, 'no_reply');
});

test('5. 解析 noReply 与 [NO_REPLY] 与纯文本优雅兜底', () => {
  assert.equal(parseModelActionOutput('[NO_REPLY]').kind, 'no_reply');
  assert.equal(parseModelActionOutput('{"noReply": true}').kind, 'no_reply');
  const plain = parseModelActionOutput('哈哈收到，马上来！');
  assert.equal(plain.kind, 'action');
  assert.equal(plain.fallbackPlain, true);
  assert.deepEqual(plain.messages, ['哈哈收到，马上来！']);
});

test('6. 注入清洗：非法 reply / sticker / 恶意字符被严格过滤', () => {
  const out = parseModelActionOutput(JSON.stringify({
    messages: ['正常消息'],
    reply: '123; whoami',
    sticker: '../../etc/passwd',
    draw: { prompt: '画只猫', refMsgId: '1 && calc.exe', preset: 'bad;rm' },
  }));
  assert.equal(out.reply, '');
  assert.equal(out.sticker, '');
  assert.equal(out.draw.refMsgId, undefined);
  assert.equal(out.draw.preset, undefined);
});

test('7. buildReplyCommandArgs 生成纯数组参数且支持 batch / sticker / draw / no_reply', () => {
  const meta = { turn: 't1', key: 'group:10001', token: 'tok123', readThroughSeq: 99, replyMsgId: '555' };
  const action = parseModelActionOutput(JSON.stringify({
    messages: ['你好'],
    sticker: 's1',
    draw: { prompt: '白龙', selfRef: true },
  }));
  const { args, stdinPayload } = buildReplyCommandArgs(meta, action, '/abs/agy-reply-and-wait.mjs');
  assert.ok(args.includes('--batch-stdin'));
  assert.ok(args.includes('--sticker') && args.includes('s1'));
  assert.ok(args.includes('--codex-draw'));
  assert.deepEqual(JSON.parse(stdinPayload), [{ messages: ['你好'], reply: '555' }]);

  const nr = buildReplyCommandArgs(meta, { kind: 'no_reply' }, '/abs/agy-reply-and-wait.mjs');
  assert.ok(nr.args.includes('--no-reply'));
  assert.equal(nr.stdinPayload, null);
});

test('8. filterSafeMediaPaths 拦截路径穿越与非图片扩展名', () => {
  const base = path.join(ROOT, 'state', 'media_view');
  const safe = filterSafeMediaPaths([
    path.join(base, 'msg_1_1.png'),
    path.join(base, '..', 'console-token'),
    'C:\\Windows\\System32\\cmd.exe',
    path.join(base, 'evil.ps1'),
    path.join(base, 'msg_2_1.jpg'),
  ], base);
  assert.equal(safe.length, 2);
  assert.ok(safe[0].endsWith('msg_1_1.png'));
  assert.ok(safe[1].endsWith('msg_2_1.jpg'));
});

test('9. buildCompactStickerSection 优先仅注入 localNote 精标表情并控制上限', () => {
  const entries = [
    { id: 'old1', md5: 'AAAAAAAA11111111', desc: '旧猫猫', localNote: '' },
    { id: 'new1', md5: '550AEE5211111111', desc: '', localNote: '白龙嫌弃拒绝', usage: '嫌弃/无语' },
    { id: 'new2', md5: '710DD47522222222', desc: '', localNote: '白龙比OK', usage: '答应' },
  ];
  const sec = buildCompactStickerSection(entries, 16);
  assert.ok(sec.includes('[550AEE52] 白龙嫌弃拒绝（适用：嫌弃/无语）'));
  assert.ok(sec.includes('[710DD475] 白龙比OK（适用：答应）'));
  assert.ok(!sec.includes('AAAAAAAA'));
  const capped = buildCompactStickerSection(entries, 1);
  assert.ok(capped.includes('550AEE52') && !capped.includes('710DD475'));
});

test('10. buildReplyCommandArgs 支持纯表情回复并透传 reply', () => {
  const meta = { turn: 't2', key: 'group:10001', token: 'tok123', readThroughSeq: 12, replyMsgId: '777' };
  const action = parseModelActionOutput('{"sticker":"550AEE52"}');
  const { args, stdinPayload } = buildReplyCommandArgs(meta, action, '/abs/agy-reply-and-wait.mjs');
  assert.equal(stdinPayload, null);
  assert.ok(args.includes('--sticker') && args.includes('550AEE52'));
  assert.ok(args.includes('--reply') && args.includes('777'));
});

test('11. draw 支持数字/别名 refMsgId，且漏填时按 prompt 或原图语境自动补齐 refMsgId', () => {
  const numRef = parseModelActionOutput(JSON.stringify({
    messages: ['马上画'],
    draw: { prompt: '合成雪景', selfRef: true, refMsgId: 987654321 },
  }));
  assert.equal(numRef.draw.refMsgId, '987654321');

  const meta = {
    turn: 't3', key: 'private:10001', token: 'tok', readThroughSeq: 20, replyMsgId: '987654399',
    recentImageMsgIds: ['987654321', '987654300'],
  };
  const omitRef = parseModelActionOutput(JSON.stringify({
    messages: ['好呀我来合成'],
    draw: { prompt: '把白龙放进刚才那张河边雪景原照里', selfRef: true },
  }));
  const { args } = buildReplyCommandArgs(meta, omitRef, '/abs/agy-reply-and-wait.mjs');
  const drawIdx = args.indexOf('--codex-draw');
  assert.ok(drawIdx >= 0);
  const drawJson = JSON.parse(args[drawIdx + 1]);
  assert.equal(drawJson.refMsgId, '987654321');

  const pureSelfie = parseModelActionOutput(JSON.stringify({
    messages: ['来啦'],
    draw: { prompt: '白龙在星空下喝奶茶的二次元插画', selfRef: true },
  }));
  const selfieArgs = buildReplyCommandArgs(meta, pureSelfie, '/abs/agy-reply-and-wait.mjs').args;
  const selfieJson = JSON.parse(selfieArgs[selfieArgs.indexOf('--codex-draw') + 1]);
  assert.equal(selfieJson.refMsgId, undefined);
});

console.log(`\nALL ${passed} UNIT TESTS PASSED!`);
