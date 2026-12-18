#!/usr/bin/env node
/* 관전(watch) + 차례 시간 제한(limit) 테스트 — 여럿이 게임 전부.
 *   node tools/watch-limit-smoke.js
 * ① 관전: 자리 없이 읽기만 — 아무것도 쓰지 않고, 손패·판 같은 비밀이 안 나간다.
 * ② 시간 제한: 사람이 아무것도 안 눌러도 차례가 저절로 넘어가 끝까지 간다(동시에 누르는 단계는 제한 없음).
 */
const path = require('path');
let failures = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? ' ok ' : 'FAIL'}  ${n}${x ? '  — ' + x : ''}`); if (!ok) failures++; };
function memStore() { const m = new Map(); return { m, async get(k) { const v = m.get(k); return v === undefined ? null : JSON.parse(v); }, async set(k, v) { m.set(k, JSON.stringify(v)); } }; }
const lib = (f) => import(path.join(__dirname, '..', 'netlify/lib', f));
const snap = (store) => JSON.stringify([...store.m.entries()].sort());

const GAMES = [
  ['party-bingo', {}], ['party-wordbingo', {}], ['party-spice', {}], ['party-expedition', {}], ['party-marble', {}],
  ['party-gomoku', { teams: 2 }], ['party-balance', { count: 5 }], ['party-gostop', {}], ['party-seotda', { count: 5 }], ['party-holdem', { count: 5 }], ['party-blackjack', { count: 5 }],
];
/* 관전 화면에 나가면 안 되는 것 — 참가자(seat)가 받은 자기 비밀 */
function secretsOf(game, v) {
  if (v.stage === 'done') return [];
  if (game === 'party-bingo' || game === 'party-wordbingo') return v.board ? [JSON.stringify(v.board)] : [];
  if (game === 'party-expedition' || game === 'party-gostop') return v.hand && v.hand.length > 1 ? [JSON.stringify(v.hand)] : [];   // 카드 id 가 하나뿐이라 글자로 찾는다
  if (game === 'party-seotda' || game === 'party-holdem') return v.mine && !v.result ? [JSON.stringify(v.mine)] : [];
  if (game === 'party-balance') return [];
  return [];
}

(async () => {
  const K = await lib('party-kit.mjs');
  try {
    check('kit: LIMITS 는 0·15·30·60·90', JSON.stringify(K.LIMITS) === '[0,15,30,60,90]');
    for (const [game, opts] of GAMES) {
      const core = await lib(game + '-core.mjs');
      const store = memStore(); let now = 5_000_000; const toks = []; let code = null;
      const as = async (i, b, dt = 0) => { now += dt; const r = await core.handle({ ...b, token: toks[i], code }, store, now); if (r.body.token) toks[i] = r.body.token; if (r.body.code) code = r.body.code; return r; };
      const watch = () => core.handle({ action: 'watch', code }, store, now);
      const humanMove = async (i) => {
        const rm = await store.get('room:' + code); const active = rm.players.map((_, k) => k).filter((k) => !(rm.out && rm.out[k]));
        const docs = []; for (let k = 0; k < rm.players.length; k++) { const d = await store.get(`room:${code}:p${k}`); docs.push(d && d.round === rm.round ? d : { round: rm.round }); }
        const mv = core.botMove({ room: rm, idx: i, active, body: {}, me: docs[i], docs, n: rm.players.length, now }, Math.random);
        return mv ? as(i, { action: mv.act, ...(mv.body || {}) }) : null;
      };
      let r = await as(0, { action: 'create', name: '사람1', max: 4, limit: 15, ...opts });
      check(`${game}: 방에 시간 제한 15초가 실린다`, r.status === 200 && r.body.limit === 15, JSON.stringify(r.body.error || ''));
      await as(1, { action: 'join', name: '사람2' });
      let w = await watch();
      check(`${game}: 대기실 관전 — 자리 없이(you -1) 읽힌다`, w.status === 200 && w.body.watch === true && w.body.you === -1 && w.body.players.length === 2 && !w.body.token);
      r = await as(0, { action: 'start' });
      if (r.status !== 200) { check(`${game}: 시작`, false, r.body.error); continue; }
      const deny = await core.handle({ action: 'start', code }, store, now);
      check(`${game}: 관전자는 토큰이 없어 아무 행동도 못 한다`, deny.status === 403);

      let steps = 0, autos = 0, leaks = 0, writes = 0, bad = 0, sawLeft = false, simul = 0, lastAuto = 0;
      while (r.body.stage !== 'done' && steps++ < 3000) {
        // 참가자 둘이 받은 화면 → 관전 화면에 그 비밀이 들어 있으면 안 된다
        const v0 = (await as(0, { action: 'state' })).body, v1 = (await as(1, { action: 'state' })).body;
        const before = snap(store);
        w = await watch();
        if (snap(store) !== before) writes++;
        if (w.status !== 200 || w.body.you !== -1 || w.body.yourTurn) bad++;
        if (Array.isArray(w.body.hand) && w.body.hand.length) leaks++;            // 손패 칸은 늘 비어 있어야 한다
        if (w.body.mine || (/bingo/.test(game) && w.body.board && w.body.stage !== 'done') || (w.body.options && w.body.options.length)) leaks++;
        const wj = JSON.stringify(w.body);
        for (const s of [...secretsOf(game, v0), ...secretsOf(game, v1)]) if (wj.includes(s)) leaks++;
        if (typeof v0.timeLeft === 'number') { sawLeft = true; if (v0.timeLeft > 15000) bad++; if (!Number.isInteger(v0.turn)) bad++; }
        if (v0.stage === 'done') { r = { body: v0 }; break; }
        if (Number.isInteger(v0.turn)) {
          // 차례제 단계 — 아무도 안 누르고 시간만 흘린다
          r = await as(steps % 2, { action: 'state' }, 16_000);
          if (r.body.auto && r.body.auto.at !== lastAuto) { autos++; lastAuto = r.body.auto.at; }
        } else {
          // 동시에 누르는 단계(준비·고르기·다음 판) — 시간 제한이 없으니 사람이 눌러야 한다
          simul++;
          for (const h of [0, 1]) {
            const v = h ? v1 : v0;
            if (v.step === 'result') await as(h, { action: 'next', hand: v.hand });
            else if (v.reveal) await as(h, { action: 'next', qi: v.qi });           // 이심전심 — 공개 뒤 '다음 질문'
            else await humanMove(h);
          }
          r = await as(0, { action: 'state' }, 1000);
        }
      }
      check(`${game}: 아무도 안 눌러도 시간 초과로 끝까지 간다`, r.body.stage === 'done', `걸음 ${steps} · 자동 ${autos} · 동시 단계 ${simul}`);
      check(`${game}: 관전은 아무것도 쓰지 않는다 · 늘 you -1`, writes === 0 && bad === 0, `쓰기 ${writes} · 이상 ${bad}`);
      check(`${game}: 관전 화면에 남의 손패·판이 안 나간다`, leaks === 0, String(leaks));
      if (game !== 'party-balance') check(`${game}: 차례제 단계에 남은 시간(timeLeft)이 실리고 자동으로 둔 기록(auto)이 남는다`, sawLeft && autos > 0, `auto ${autos}`);
      else check(`${game}: 동시에 고르는 게임은 시간 제한이 안 걸린다`, !sawLeft && autos === 0);
      w = await watch();
      check(`${game}: 끝난 뒤에도 관전 화면이 열린다(결과 공개)`, w.status === 200 && w.body.stage === 'done' && Array.isArray(w.body.winners));
    }

    /* 시간 제한 세부 — 빙고로 */
    {
      const B = await lib('party-bingo-core.mjs');
      const store = memStore(); let now = 9_000_000; const toks = []; let code = null;
      const as = async (i, b, dt = 0) => { now += dt; const r = await B.handle({ ...b, token: toks[i], code }, store, now); if (r.body.token) toks[i] = r.body.token; if (r.body.code) code = r.body.code; return r; };
      const board = [...Array(25)].map((_, i) => i + 1);
      let r = await as(0, { action: 'create', name: '가', limit: 7 });
      check('limit: 목록에 없는 값은 0(없음)', r.body.limit === 0);
      // 제한 없는 방 — 한참 지나도 아무도 대신 두지 않는다
      await as(1, { action: 'join', name: '나' }); await as(0, { action: 'start' });
      await as(0, { action: 'ready', board }); await as(1, { action: 'ready', board });
      r = await as(0, { action: 'state' }, 600_000);
      check('limit 0: 제한 없는 방은 예전 그대로 (자동으로 안 둔다 · timeLeft 없음)', r.body.called.length === 0 && r.body.timeLeft === undefined && !r.body.auto);

      toks.length = 0; code = null;
      r = await as(0, { action: 'create', name: '가', limit: 30 });
      await as(1, { action: 'join', name: '나' }); await as(0, { action: 'start' });
      r = await as(0, { action: 'state' }, 120_000);
      check('limit: 준비 단계(동시에 누름)는 시간 제한이 없다', r.body.stage === 'setup' && r.body.timeLeft === undefined && !r.body.auto);
      await as(0, { action: 'ready', board }); r = await as(1, { action: 'ready', board });
      const turn = r.body.turn;
      check('limit: 차례가 시작되면 남은 시간이 30초 안쪽', r.body.timeLeft > 29_000 && r.body.timeLeft <= 30_000, String(r.body.timeLeft));
      r = await as(0, { action: 'state' }, 29_000);
      check('limit: 30초가 되기 전엔 안 둔다', r.body.called.length === 0 && r.body.timeLeft <= 1000);
      r = await as(1 - turn, { action: 'state' }, 2_000);
      check('limit: 30초가 지나면 그 사람 대신 둔다 (다른 사람의 폴링으로도)', r.body.called.length === 1 && r.body.auto && r.body.auto.seat === turn && r.body.turn === 1 - turn, JSON.stringify(r.body.auto));
      check('limit: 대신 둔 뒤 다음 사람은 다시 30초', r.body.timeLeft > 29_000);
      const t2 = r.body.turn, n = r.body.board.find((x) => !r.body.called.includes(x));
      r = await as(t2, { action: 'call', n }, 10_000);
      check('limit: 제때 직접 두면 그대로', r.status === 200 && r.body.called.length === 2 && r.body.auto.seat === turn);
      // 두 사람이 같은 순간에 폴링해도 같은 수가 나온다 (seeded)
      const forkA = memStore(), forkB = memStore();
      for (const [k, v] of store.m) { forkA.m.set(k, v); forkB.m.set(k, v); }
      const ra = await B.handle({ action: 'state', token: toks[0], code }, forkA, now + 31_000);
      const rb = await B.handle({ action: 'state', token: toks[1], code }, forkB, now + 31_050);
      check('limit: 둘이 동시에 시간 초과를 처리해도 같은 수', ra.body.called.length === 3 && JSON.stringify(ra.body.called) === JSON.stringify(rb.body.called));
    }
    /* 섯다·홀덤 — 시간 초과는 체크, 안 되면 다이 / 블랙잭은 스탠드 */
    {
      const S = await lib('party-seotda-core.mjs'), H = await lib('party-holdem-core.mjs'), BJ = await lib('party-blackjack-core.mjs');
      for (const [nm, core, okLog] of [['섯다', S, ['check', 'fold']], ['홀덤', H, ['check', 'fold']], ['블랙잭', BJ, ['stand']]]) {
        const store = memStore(); let now = 3_000_000; const toks = []; let code = null;
        const as = async (i, b, dt = 0) => { now += dt; const r = await core.handle({ ...b, token: toks[i], code }, store, now); if (r.body.token) toks[i] = r.body.token; if (r.body.code) code = r.body.code; return r; };
        await as(0, { action: 'create', name: '가', limit: 15, count: 5 }); await as(1, { action: 'join', name: '나' }); await as(2, { action: 'join', name: '다' });
        let r = await as(0, { action: 'start' }), seen = new Set(), n = 0;
        while (n++ < 40 && r.body.stage !== 'done') {
          if (r.body.step === 'result') break;
          if (!Number.isInteger(r.body.turn)) break;
          r = await as(0, { action: 'state' }, 16_000);
          for (const l of r.body.log || []) if (l.t) seen.add(l.t);
        }
        const acts = [...seen].filter((t) => !['ante', 'blind', 'sb', 'bb', 'deal', 'win', 'street', 'bj', 'bust', 'result', 'redeal'].includes(t));
        check(`${nm}: 시간 초과는 ${okLog.join(' 아니면 ')}만 (돈을 더 걸지 않는다)`, acts.length > 0 && acts.every((t) => okLog.includes(t)), acts.join(','));
      }
    }
    /* ---------- 2인용 (room-kit): 오목 · 숫자야구 · 이심전심 ---------- */
    for (const [game, extra] of [['gomoku', { pick: 'coin' }], ['baseball', { pick: 'coin' }], ['balance', {}]]) {
      const core = await lib(game + '-core.mjs');
      const store = memStore(); let now = 7_000_000; const toks = []; let code = null;
      const as = async (i, b, dt = 0) => { now += dt; const r = await core.handle({ ...b, token: toks[i], code }, store, now); if (r.body.token) toks[i] = r.body.token; if (r.body.code) code = r.body.code; return r; };
      const watch = () => core.handle({ action: 'watch', code }, store, now);
      const humanMove = async (i) => {
        const rm = await store.get('room:' + code); const docs = [];
        for (let k = 0; k < 2; k++) { const d = await store.get(`room:${code}:p${k}`); docs.push(d && d.round === rm.round ? d : { round: rm.round }); }
        const mv = core.botMove({ room: rm, idx: i, body: {}, me: docs[i], other: docs[1 - i], docs, joined: true, now }, Math.random);
        return mv ? as(i, { action: mv.act, ...(mv.body || {}) }) : null;
      };
      let r = await as(0, { action: 'create', name: '가', limit: 15, ...extra });
      check(`${game}: 방에 시간 제한 15초`, r.body.limit === 15);
      let w = await watch();
      check(`${game}: 대기 중 관전`, w.status === 200 && w.body.watch === true && w.body.phase === 'wait' && !w.body.token);
      await as(1, { action: 'join', name: '나' });
      const deny = await core.handle({ action: 'state', code }, store, now);
      check(`${game}: 토큰 없이는 관전(watch)만 된다`, deny.status === 403);
      let steps = 0, autos = 0, leaks = 0, writes = 0, simul = 0, lastAuto = 0, sawLeft = false;
      r = await as(0, { action: 'state' });
      while (r.body.phase !== 'done' && steps++ < 600) {
        const v0 = (await as(0, { action: 'state' })).body, v1 = (await as(1, { action: 'state' })).body;
        const before = snap(store);
        w = await watch();
        if (snap(store) !== before) writes++;
        const wb = w.body;
        if (w.status !== 200 || !wb.watch || wb.yourTurn) leaks++;
        if (wb.phase !== 'done' && (wb.mySecret || wb.theirSecret)) leaks++;                                   // 숫자야구 숫자
        if (wb.phase === 'play' && wb.mine !== undefined && wb.mine !== null && !wb.reveal) leaks++;           // 이심전심 — 공개 전 답
        if (wb.pick && wb.pick.mineNow) leaks++;                                                             // 선 정하기 — 이번에 낸 손
        if (wb.forbidden && wb.forbidden.length) leaks++;
        if (typeof v0.timeLeft === 'number') sawLeft = true;
        if (v0.phase === 'done') { r = { body: v0 }; break; }
        if (v0.phase === 'play' && Number.isInteger(v0.turn)) {
          r = await as(steps % 2, { action: 'state' }, 16_000);
          if (r.body.auto && r.body.auto.at !== lastAuto) { autos++; lastAuto = r.body.auto.at; }
        } else {
          simul++;
          for (const h of [0, 1]) { const v = h ? v1 : v0; if (v.reveal) await as(h, { action: 'next', qi: v.qi }); else await humanMove(h); }
          r = await as(0, { action: 'state' }, 1000);
        }
      }
      check(`${game}: 끝까지 간다`, r.body.phase === 'done', `걸음 ${steps} · 자동 ${autos} · 동시 단계 ${simul}`);
      check(`${game}: 관전은 쓰지 않고 비밀도 안 나간다`, writes === 0 && leaks === 0, `쓰기 ${writes} · 노출 ${leaks}`);
      if (game === 'balance') check(`${game}: 동시에 고르는 게임은 시간 제한이 안 걸린다`, !sawLeft && autos === 0);
      else check(`${game}: 차례를 넘기면 대신 둔다 (timeLeft · auto)`, sawLeft && autos > 0, `auto ${autos}`);
      w = await watch();
      check(`${game}: 끝난 뒤 관전 화면`, w.status === 200 && w.body.phase === 'done');
    }
    {
      const Bg = await lib('bingo-core.mjs'); const store = memStore();
      const r = await Bg.handle({ action: 'create', name: '가' }, store, 1000);
      const w = await Bg.handle({ action: 'watch', code: r.body.code }, store, 1000);
      check('room-kit: 관전을 준비하지 않은 2인용 게임은 watch 거절 (판이 새지 않게)', w.status === 400, w.body.error);
    }
    {
      const G = await lib('gomoku-core.mjs');
      const store = memStore(); let now = 100_000; const toks = []; let code = null;
      const as = async (i, b, dt = 0) => { now += dt; const r = await G.handle({ ...b, token: toks[i], code }, store, now); if (r.body.token) toks[i] = r.body.token; if (r.body.code) code = r.body.code; return r; };
      await as(0, { action: 'create', name: '가', pick: 'coin' }); await as(1, { action: 'join', name: '나' });
      const r = await as(0, { action: 'state' }, 900_000);
      check('오목 limit 0: 제한 없는 방은 예전 그대로', r.body.moves.length === 0 && r.body.timeLeft === undefined && !r.body.auto && r.body.limit === 0);
    }
  } catch (e) { console.error(e); failures++; }
  console.log(failures ? `\n실패 ${failures}` : '\n전부 통과');
  process.exit(failures ? 1 : 0);
})();
