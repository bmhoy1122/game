#!/usr/bin/env node
/* 체스 규칙 테스트.
 *   node tools/chess-smoke.js
 * netlify/lib/chess-core.mjs 를 그대로 불러서 메모리 저장소를 끼운다.
 * 수 생성은 perft(깊이별 수순 개수)를 알려진 값과 맞춰 본다 — 캐슬링·앙파상·승급·핀이 하나라도 틀리면 숫자가 어긋난다.
 */
const path = require('path');
let failures = 0;
const check = (n, ok, x = '') => { console.log(`${ok ? ' ok ' : 'FAIL'}  ${n}${x ? '  — ' + x : ''}`); if (!ok) failures++; };
const jitter = () => new Promise((r) => setTimeout(r, Math.random() * 4));
function memStore(slow = true) {
  const m = new Map();
  return {
    async get(k) { if (slow) await jitter(); const v = m.get(k); return v === undefined ? null : JSON.parse(v); },
    async set(k, v) { if (slow) await jitter(); m.set(k, JSON.stringify(v)); },
  };
}

(async () => {
  const C = await import(path.join(__dirname, '..', 'netlify/lib/chess-core.mjs'));
  const { BOT_DELAY } = await import(path.join(__dirname, '..', 'netlify/lib/room-kit.mjs'));
  const { initState, fromFen, perft, legalMoves, apply, sqOf, sanOf, insufficient, inCheck, bestMove } = C;
  const mv = (s, a, b, promo) => apply(s, { from: sqOf(a), to: sqOf(b), promo });

  try {
    // 수 생성 — perft
    const p = (fen, d) => perft(fen ? fromFen(fen) : initState(), d);
    check('처음 판: 20 / 400 / 8902 / 197281', p(null, 1) === 20 && p(null, 2) === 400 && p(null, 3) === 8902 && p(null, 4) === 197281);
    const kiwi = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -';
    check('캐슬링·핀이 섞인 판 (Kiwipete): 48 / 2039 / 97862', p(kiwi, 1) === 48 && p(kiwi, 2) === 2039 && p(kiwi, 3) === 97862);
    const ep = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -';
    check('앙파상·핀 끝내기 판: 14 / 191 / 2812 / 43238', p(ep, 1) === 14 && p(ep, 2) === 191 && p(ep, 3) === 2812 && p(ep, 4) === 43238);
    const promo = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
    check('승급이 많은 판: 6 / 264 / 9467', p(promo, 1) === 6 && p(promo, 2) === 264 && p(promo, 3) === 9467);
    const p5 = 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8';
    check('승급 + 체크 판: 44 / 1486 / 62379', p(p5, 1) === 44 && p(p5, 2) === 1486 && p(p5, 3) === 62379);

    // 낱개 규칙
    let s = initState();
    for (const [a, b] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) s = mv(s, a, b);
    check('바보 메이트: 체크인데 둘 수가 없다', inCheck(s) && legalMoves(s).length === 0);
    const stale = fromFen('7k/5Q2/6K1/8/8/8/8/8 b - -');
    check('스테일메이트: 체크가 아닌데 둘 수가 없다', !inCheck(stale) && legalMoves(stale).length === 0);
    check('기물 부족: 왕만 / 왕+나이트 / 같은 색 칸 비숍', insufficient(fromFen('8/8/4k3/8/8/3K4/8/8 w - -').b) &&
      insufficient(fromFen('8/8/4k3/8/8/3KN3/8/8 w - -').b) && insufficient(fromFen('8/8/4kb2/8/8/3KB3/8/8 w - -').b));
    check('기물 부족 아님: 폰 하나 / 룩 하나 / 다른 색 칸 비숍', !insufficient(fromFen('8/8/4k3/8/8/3KP3/8/8 w - -').b) &&
      !insufficient(fromFen('8/8/4k3/8/8/3KR3/8/8 w - -').b) && !insufficient(fromFen('8/8/4k1b1/8/8/3KB3/8/8 w - -').b));
    const cs = fromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -');
    const after = mv(cs, 'e1', 'g1');
    check('캐슬링하면 룩도 같이 옮겨지고 권리가 사라진다', after.b[sqOf('f1')] === 'R' && after.b[sqOf('h1')] === '.' && !after.castle.K && !after.castle.Q && after.castle.k);
    check('체크를 지나가는 캐슬링은 못 한다', !legalMoves(fromFen('r3k2r/8/8/8/8/5r2/8/R3K2R w KQkq -')).some((m) => m.from === sqOf('e1') && m.to === sqOf('g1')));
    const e = mv(fromFen('4k3/8/8/8/3p4/8/4P3/4K3 w - -'), 'e2', 'e4');
    const e2 = mv(e, 'd4', 'e3');
    check('앙파상: 지나간 폰을 잡는다', e.ep === sqOf('e3') && e2.b[sqOf('e4')] === '.' && e2.b[sqOf('e3')] === 'p');
    const pr = fromFen('4k3/P7/8/8/8/8/8/4K3 w - -');
    check('승급: 네 가지로 고를 수 있다', legalMoves(pr).filter((m) => m.from === sqOf('a7')).length === 4 && mv(pr, 'a7', 'a8', 'n').b[sqOf('a8')] === 'N');
    const tw = fromFen('4k3/8/8/8/8/8/1K6/R6R w - -');
    const sn = (st, a, b, pp) => sanOf(st, { from: sqOf(a), to: sqOf(b), promo: pp }, legalMoves(st));
    check('기보: 같은 곳에 갈 수 있는 말이 둘이면 출발 줄을 적는다', sn(tw, 'h1', 'd1') === 'Rhd1' && sn(initState(), 'g1', 'f3') === 'Nf3' && sn(pr, 'a7', 'a8', 'q') === 'a8=Q+' && sn(cs, 'e1', 'c1') === 'O-O-O');

    // 봇
    const mate1 = fromFen('6k1/5ppp/8/8/8/8/8/R5K1 w - -');
    const bm = bestMove(mate1, () => 0);
    check('봇: 한 수 메이트를 둔다', bm && bm.from === sqOf('a1') && bm.to === sqOf('a8'), JSON.stringify(bm));
    const free = fromFen('4k3/8/8/3q4/4P3/8/8/4K3 w - -');
    const bf = bestMove(free, () => 0);
    check('봇: 공짜 퀸은 잡는다', bf && bf.to === sqOf('d5'), JSON.stringify(bf));

    // 방 흐름 — 랜덤으로 선 정하기를 건너뛴다
    const store = memStore();
    const call = (b) => C.handle(b, store);
    const a = (await call({ action: 'create', name: '민호', pick: 'coin', uid: 'u-minho' })).body;
    const b = (await call({ action: 'join', code: a.code, name: '지유' })).body;
    const code = a.code, tk = [a.token, b.token];
    check('들어오면 바로 둔다 (랜덤 선)', b.phase === 'play' && b.board.length === 64);
    const first = b.first, second = 1 - first;
    const go = (i, f, t, extra) => call({ action: 'move', code, token: tk[i], from: sqOf(f), to: sqOf(t), ...(extra || {}) });
    const sA = (await call({ action: 'state', code, token: tk[first] })).body;
    check('선공이 백, 둘 수 있는 수 20개를 받는다', sA.myColor === 'white' && sA.yourTurn && sA.legal.length === 20);
    const sB = (await call({ action: 'state', code, token: tk[second] })).body;
    check('차례가 아닌 쪽엔 둘 수 있는 수를 안 보낸다', sB.myColor === 'black' && !sB.yourTurn && sB.legal.length === 0);
    check('후공은 먼저 못 둔다', (await go(second, 'e7', 'e5')).status === 409);
    check('판 밖은 거절', (await call({ action: 'move', code, token: tk[first], from: 64, to: 0 })).status === 400);
    check('규칙에 없는 수는 거절', (await go(first, 'e2', 'e5')).status === 409);
    check('상대 말은 못 움직인다', (await go(first, 'e7', 'e5')).status === 409);
    let r = (await go(first, 'f2', 'f3')).body;
    check('두면 수와 기보가 기록되고 차례가 넘어간다', r.moves.length === 1 && r.san[0] === 'f3' && r.turn === second);
    check('같은 사람이 연달아 못 둔다', (await go(first, 'g2', 'g4')).status === 409);
    await go(second, 'e7', 'e5'); await go(first, 'g2', 'g4');
    r = (await go(second, 'd8', 'h4')).body;
    check('체크메이트면 끝나고 둔 사람이 이긴다', r.phase === 'done' && r.winner === second && r.reason === 'mate' && r.san[3] === 'Qh4#', JSON.stringify([r.phase, r.winner, r.san]));
    check('끝난 뒤엔 못 둔다', (await go(first, 'a2', 'a3')).status === 409);
    const lv = (await call({ action: 'state', code, token: tk[first] })).body;
    check('진 사람도 같은 결과를 보고, 체크당한 왕 자리를 받는다', lv.winner === second && lv.check === sqOf('e1'));
    const re = (await call({ action: 'restart', code, token: tk[0], round: 1 })).body;
    check('다시 하면 판이 처음으로', re.round === 2 && re.moves.length === 0 && re.san.length === 0 && re.board === C.START);

    // 같은 모양 세 번 → 무승부, 잡힌 기물
    const s2 = memStore(false);
    const c2 = (bb) => C.handle(bb, s2);
    const x = (await c2({ action: 'create', pick: 'coin' })).body, y = (await c2({ action: 'join', code: x.code })).body;
    const t2 = [x.token, y.token], f2 = y.first, w2 = 1 - f2;
    const g2 = (i, f, t, extra) => c2({ action: 'move', code: x.code, token: t2[i], from: sqOf(f), to: sqOf(t), ...(extra || {}) });
    let last;
    for (let k = 0; k < 2; k++) {
      await g2(f2, 'g1', 'f3'); await g2(w2, 'g8', 'f6'); await g2(f2, 'f3', 'g1'); last = (await g2(w2, 'f6', 'g8')).body;
    }
    check('같은 모양이 세 번 나오면 비긴다', last.phase === 'done' && last.winner === 'draw' && last.reason === 'repeat', JSON.stringify([last.phase, last.reason]));

    const s3 = memStore(false);
    const c3 = (bb) => C.handle(bb, s3);
    const u = (await c3({ action: 'create', pick: 'coin' })).body, v = (await c3({ action: 'join', code: u.code })).body;
    const t3 = [u.token, v.token], f3 = v.first, w3 = 1 - f3;
    const g3 = (i, f, t, extra) => c3({ action: 'move', code: u.code, token: t3[i], from: sqOf(f), to: sqOf(t), ...(extra || {}) });
    await g3(f3, 'e2', 'e4'); await g3(w3, 'd7', 'd5');
    const cap = (await g3(f3, 'e4', 'd5')).body;
    check('잡으면 잡힌 기물과 점수 차가 실린다', cap.taken.b === 'p' && cap.taken.w === '' && cap.lead === 1 && cap.san[2] === 'exd5');
    // 기권 — 자기 문서에 써서 상대 수와 동시에 눌러도 안 묻힌다
    const s5 = memStore();
    const c5 = (bb) => C.handle(bb, s5);
    const m = (await c5({ action: 'create', pick: 'coin' })).body, n = (await c5({ action: 'join', code: m.code })).body;
    const t5 = [m.token, n.token], f5 = n.first, w5 = 1 - f5;
    await Promise.all([
      c5({ action: 'move', code: m.code, token: t5[f5], from: sqOf('e2'), to: sqOf('e4') }),
      c5({ action: 'resign', code: m.code, token: t5[w5] }),
    ]);
    const aft = (await c5({ action: 'state', code: m.code, token: t5[f5] })).body;
    check('수를 두는 순간 상대가 기권해도 둘 다 남는다', aft.moves.length === 1 && aft.phase === 'done' && aft.winner === f5 && aft.reason === 'resign');

    // 혼자 하기 — 사람 자리도 봇 두뇌로 두면서 끝까지 (또는 120수까지)
    {
      const st = memStore(false);
      let now = 1_000_000, tok = null, rc = null;
      const h = async (bb, dt = 0) => { now += dt; const res = await C.handle({ ...bb, token: tok, code: rc }, st, now); if (res.body.token) tok = res.body.token; if (res.body.code) rc = res.body.code; return res; };
      let g = await h({ action: 'create', name: '나', pick: 'coin', bot: true });
      check('봇 방은 바로 상대가 있고 바로 시작한다', g.status === 200 && g.body.bot === true && g.body.opponent.joined);
      const j = await C.handle({ action: 'join', code: rc, name: '남' }, st, now);
      check('봇 방엔 남이 못 들어온다', j.status === 409);
      g = await h({ action: 'state' });
      const t0 = Date.now();
      let botMoved = 0, illegal = 0;
      for (let i = 0; i < 240 && g.body.phase === 'play'; i++) {
        if (g.body.yourTurn) {
          const pick = g.body.legal[Math.floor(Math.random() * g.body.legal.length)];
          const res = await h({ action: 'move', from: pick[0], to: pick[1] });
          if (res.status !== 200) illegal++; else g = res;
        } else {
          const before = g.body.moves.length;
          g = await h({ action: 'state' }, BOT_DELAY + 500);
          if (g.body.moves.length === before + 1) botMoved++;
        }
      }
      const ms = Date.now() - t0;
      check('봇이 폴링마다 한 수씩 응수하고, 받은 수 목록은 전부 서버가 받아준다', botMoved >= 5 && illegal === 0, `봇 ${botMoved}수, 거절 ${illegal}`);
      check('아무렇게나 두는 사람은 봇이 이긴다 (또는 아직 두는 중)', g.body.phase === 'play' || g.body.winner === 1 || g.body.winner === 'draw', `phase=${g.body.phase} winner=${g.body.winner} reason=${g.body.reason} 수=${g.body.moves.length}`);
      check('봇 한 수가 충분히 빠르다 (평균 400ms 아래)', ms / Math.max(1, botMoved) < 400, Math.round(ms / Math.max(1, botMoved)) + 'ms');
    }
  } catch (e) {
    failures++;
    console.log('FAIL  런타임 예외:', e.message);
    console.log(e.stack.split('\n').slice(1, 4).join('\n'));
  }
  console.log(failures ? `\n${failures}개 실패` : '\n전부 통과');
  process.exit(failures ? 1 : 0);
})();
