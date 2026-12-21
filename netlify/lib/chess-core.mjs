/* 체스 — 표준 규칙 한 판. 선공이 백.
 *
 * 다 들어 있다: 캐슬링 · 앙파상 · 승급(퀸·룩·비숍·나이트 고르기) · 체크 · 체크메이트 · 스테일메이트,
 * 무승부(같은 모양 세 번 · 50수 · 기물 부족). 시계와 무승부 제안은 없다.
 *
 * 판은 64칸 배열. 칸 번호 = 행×8 + 열, 0번이 a8(왼쪽 위), 63번이 h1. 백은 대문자(PNBRQK), 흑은 소문자, 빈 칸은 '.'.
 * 수는 공용 문서 room.moves 에 [from, to] 또는 [from, to, 'q'|'r'|'b'|'n'] 로 쌓는다 (차례제라 한 명만 쓴다).
 * 판·차례·캐슬링 권리는 저장하지 않고 수 목록을 처음부터 다시 둬서 만든다 — 오목과 같은 방식.
 * room.san 은 화면에 보여줄 기보(e4, Nf3, O-O …)로, 둘 때 같이 쌓는다. 규칙 판정에는 안 쓴다.
 * 기권은 아무 때나 누를 수 있어서 자기 문서에 쓴다. 선공은 미니게임(first-pick)으로 정한다.
 * 비밀이 없는 게임이라 응답에 숨길 것이 없다.
 */
import { handleRoom } from './room-kit.mjs';
import { pickKind, firstOf, pickView, pickThrow, pickBot } from './first-pick.mjs';

export const START = 'rnbqkbnrpppppppp' + '.'.repeat(32) + 'PPPPPPPPRNBQKBNR';
const isW = (p) => p >= 'A' && p <= 'Z';
const colorOf = (p) => (p === '.' ? null : isW(p) ? 'w' : 'b');
const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i % 8] + (8 - (i >> 3));
export const sqOf = (s) => (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]);

export function initState() {
  return { b: START.split(''), turn: 'w', castle: { K: true, Q: true, k: true, q: true }, ep: -1, half: 0 };
}
/* 테스트용 — FEN 앞 네 칸(+ 50수 카운터)을 읽는다 */
export function fromFen(fen) {
  const [rows, turn, cs, ep, half] = fen.trim().split(/\s+/);
  const b = [];
  for (const ch of rows) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') for (let i = 0; i < Number(ch); i++) b.push('.');
    else b.push(ch);
  }
  return {
    b, turn: turn || 'w',
    castle: { K: /K/.test(cs || ''), Q: /Q/.test(cs || ''), k: /k/.test(cs || ''), q: /q/.test(cs || '') },
    ep: ep && ep !== '-' ? sqOf(ep) : -1, half: Number(half) || 0,
  };
}

const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const ALL8 = DIAG.concat(ORTH);
const inB = (r, c) => r >= 0 && c >= 0 && r < 8 && c < 8;

/* sq 칸을 by 색이 공격하고 있나 */
export function attacked(b, sq, by) {
  const r = sq >> 3, c = sq & 7, w = by === 'w';
  const pr = r + (w ? 1 : -1), P = w ? 'P' : 'p';
  if (pr >= 0 && pr < 8) {
    if (c > 0 && b[pr * 8 + c - 1] === P) return true;
    if (c < 7 && b[pr * 8 + c + 1] === P) return true;
  }
  const N = w ? 'N' : 'n', K = w ? 'K' : 'k';
  for (const [dr, dc] of KN) if (inB(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === N) return true;
  for (const [dr, dc] of ALL8) if (inB(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === K) return true;
  const Q = w ? 'Q' : 'q', B = w ? 'B' : 'b', R = w ? 'R' : 'r';
  for (let d = 0; d < 8; d++) {
    const [dr, dc] = ALL8[d], slider = d < 4 ? B : R;
    let rr = r + dr, cc = c + dc;
    while (inB(rr, cc)) {
      const p = b[rr * 8 + cc];
      if (p !== '.') { if (p === slider || p === Q) return true; break; }
      rr += dr; cc += dc;
    }
  }
  return false;
}
const kingSq = (b, color) => b.indexOf(color === 'w' ? 'K' : 'k');
export const inCheck = (s) => { const k = kingSq(s.b, s.turn); return k >= 0 && attacked(s.b, k, s.turn === 'w' ? 'b' : 'w'); };

/* 규칙상 움직일 수 있는 모양 전부 (자기 왕이 체크에 남는지는 아직 안 본다). 수 = { from, to, promo? } */
function pseudo(s, capturesOnly = false) {
  const { b, turn } = s, out = [], w = turn === 'w', opp = w ? 'b' : 'w';
  const push = (from, to, promo) => out.push(promo ? { from, to, promo } : { from, to });
  for (let from = 0; from < 64; from++) {
    const p = b[from];
    if (p === '.' || isW(p) !== w) continue;
    const r = from >> 3, c = from & 7, t = p.toLowerCase();
    if (t === 'p') {
      const dir = w ? -1 : 1, startRow = w ? 6 : 1, lastRow = w ? 0 : 7, nr = r + dir;
      if (nr < 0 || nr > 7) continue;
      const add = (to) => { if (nr === lastRow) for (const pr of 'qrbn') push(from, to, pr); else push(from, to); };
      if (!capturesOnly || nr === lastRow) {
        if (b[nr * 8 + c] === '.') {
          add(nr * 8 + c);
          if (!capturesOnly && r === startRow && b[(r + 2 * dir) * 8 + c] === '.') push(from, (r + 2 * dir) * 8 + c);
        }
      }
      for (const dc of [-1, 1]) {
        const nc = c + dc;
        if (nc < 0 || nc > 7) continue;
        const to = nr * 8 + nc;
        if (colorOf(b[to]) === opp) add(to);
        else if (to === s.ep) push(from, to);
      }
      continue;
    }
    if (t === 'n' || t === 'k') {
      for (const [dr, dc] of t === 'n' ? KN : ALL8) {
        const rr = r + dr, cc = c + dc;
        if (!inB(rr, cc)) continue;
        const q = b[rr * 8 + cc];
        if (q === '.' ? !capturesOnly : colorOf(q) === opp) push(from, rr * 8 + cc);
      }
      if (t === 'k' && !capturesOnly) {
        const home = w ? 60 : 4;
        if (from === home && !attacked(b, home, opp)) {
          const R = w ? 'R' : 'r';
          if (s.castle[w ? 'K' : 'k'] && b[home + 1] === '.' && b[home + 2] === '.' && b[home + 3] === R &&
            !attacked(b, home + 1, opp) && !attacked(b, home + 2, opp)) push(home, home + 2);
          if (s.castle[w ? 'Q' : 'q'] && b[home - 1] === '.' && b[home - 2] === '.' && b[home - 3] === '.' && b[home - 4] === R &&
            !attacked(b, home - 1, opp) && !attacked(b, home - 2, opp)) push(home, home - 2);
        }
      }
      continue;
    }
    const dirs = t === 'b' ? DIAG : t === 'r' ? ORTH : ALL8;
    for (const [dr, dc] of dirs) {
      let rr = r + dr, cc = c + dc;
      while (inB(rr, cc)) {
        const q = b[rr * 8 + cc];
        if (q === '.') { if (!capturesOnly) push(from, rr * 8 + cc); }
        else { if (colorOf(q) === opp) push(from, rr * 8 + cc); break; }
        rr += dr; cc += dc;
      }
    }
  }
  return out;
}

/* 수를 둔 새 상태 (원래 상태는 그대로 둔다) */
export function apply(s, m) {
  const b = s.b.slice(), p = b[m.from], w = s.turn === 'w', t = p.toLowerCase();
  const castle = { ...s.castle };
  let ep = -1, half = s.half + 1;
  if (b[m.to] !== '.' || t === 'p') half = 0;
  if (t === 'p' && m.to === s.ep) b[(m.from >> 3) * 8 + (m.to & 7)] = '.';      // 앙파상 — 옆에 있던 폰을 걷는다
  if (t === 'p' && Math.abs(m.to - m.from) === 16) ep = (m.from + m.to) >> 1;
  b[m.to] = m.promo ? (w ? m.promo.toUpperCase() : m.promo) : p;
  b[m.from] = '.';
  if (t === 'k') {
    if (m.to - m.from === 2) { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = '.'; }
    if (m.to - m.from === -2) { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = '.'; }
    if (w) { castle.K = castle.Q = false; } else { castle.k = castle.q = false; }
  }
  for (const sq of [m.from, m.to]) {            // 룩이 움직였거나 잡혔으면 그쪽 캐슬링은 끝
    if (sq === 63) castle.K = false; else if (sq === 56) castle.Q = false;
    else if (sq === 7) castle.k = false; else if (sq === 0) castle.q = false;
  }
  return { b, turn: w ? 'b' : 'w', castle, ep, half };
}

export function legalMoves(s, capturesOnly = false) {
  const me = s.turn, opp = me === 'w' ? 'b' : 'w';
  return pseudo(s, capturesOnly).filter((m) => { const n = apply(s, m); return !attacked(n.b, kingSq(n.b, me), opp); });
}

/* 테스트용 — 깊이 d 까지 둘 수 있는 수순의 개수 */
export function perft(s, d) {
  if (d === 0) return 1;
  let n = 0;
  for (const m of legalMoves(s)) n += perft(apply(s, m), d - 1);
  return n;
}

/* 어떻게 둬도 체크메이트를 만들 수 없는 기물만 남았나 (왕만 · 왕+나이트 · 왕+비숍 · 같은 색 칸 비숍들) */
export function insufficient(b) {
  const rest = [];
  for (let i = 0; i < 64; i++) { const p = b[i].toLowerCase(); if (p !== '.' && p !== 'k') rest.push([p, i]); }
  if (!rest.length) return true;
  if (rest.length === 1) return rest[0][0] === 'n' || rest[0][0] === 'b';
  if (rest.every(([p]) => p === 'b')) {
    const shade = (i) => ((i >> 3) + (i & 7)) % 2;
    return rest.every(([, i]) => shade(i) === shade(rest[0][1]));
  }
  return false;
}
const posKey = (s) => s.b.join('') + s.turn + (s.castle.K ? 'K' : '') + (s.castle.Q ? 'Q' : '') + (s.castle.k ? 'k' : '') + (s.castle.q ? 'q' : '') + s.ep;

/* 기보 표기 (e4, Nxf3, O-O, exd8=Q+ …). legal = 두기 전 상태의 둘 수 있는 수 */
export function sanOf(s, m, legal) {
  const p = s.b[m.from], t = p.toLowerCase();
  let out;
  if (t === 'k' && Math.abs(m.to - m.from) === 2) out = m.to > m.from ? 'O-O' : 'O-O-O';
  else {
    const cap = s.b[m.to] !== '.' || (t === 'p' && m.to === s.ep);
    if (t === 'p') out = (cap ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
    else {
      const twins = legal.filter((o) => o.to === m.to && o.from !== m.from && s.b[o.from] === p);
      let dis = '';
      if (twins.length) {
        if (twins.every((o) => (o.from & 7) !== (m.from & 7))) dis = FILES[m.from & 7];
        else if (twins.every((o) => (o.from >> 3) !== (m.from >> 3))) dis = String(8 - (m.from >> 3));
        else dis = sqName(m.from);
      }
      out = t.toUpperCase() + dis + (cap ? 'x' : '') + sqName(m.to);
    }
  }
  const n = apply(s, m);
  if (inCheck(n)) out += legalMoves(n).length ? '+' : '#';
  return out;
}

function setup(room) {
  room.moves = [];
  room.san = [];
}
const toMove = (a) => (a[2] ? { from: a[0], to: a[1], promo: a[2] } : { from: a[0], to: a[1] });

/* 수 목록을 다시 둬서 지금 상태를 만든다 */
export function replay(moves) {
  let s = initState();
  const seen = {};
  let key = posKey(s);
  seen[key] = 1;
  for (const a of moves) {
    s = apply(s, toMove(a));
    key = posKey(s);
    seen[key] = (seen[key] || 0) + 1;
  }
  return { s, rep: seen[key] };
}

export function status(ctx) {
  const { room, docs, joined } = ctx;
  if (!joined) return { phase: 'wait', first: null };
  const first = firstOf(ctx);
  if (first === null) return { phase: 'pick', first };
  const { s, rep } = replay(room.moves);
  const legal = legalMoves(s);
  const check = inCheck(s);
  const seat = (color) => (color === 'w' ? first : 1 - first);
  const turn = seat(s.turn);
  let winner = null, reason = null;
  if (!legal.length) {
    if (check) { winner = 1 - turn; reason = 'mate'; } else { winner = 'draw'; reason = 'stalemate'; }
  } else if (insufficient(s.b)) { winner = 'draw'; reason = 'material'; }
  else if (rep >= 3) { winner = 'draw'; reason = 'repeat'; }
  else if (s.half >= 100) { winner = 'draw'; reason = 'fifty'; }
  if (winner === null) {
    const quit = [0, 1].filter((i) => docs[i].resigned);
    if (quit.length) { winner = 1 - quit[0]; reason = 'resign'; }
  }
  return { phase: winner === null ? 'play' : 'done', first, s, legal, check, turn, winner, reason };
}

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function view(ctx) {
  const { room, idx } = ctx;
  const st = status(ctx);
  const base = { phase: st.phase, pick: pickView(ctx), first: st.first, moves: room.moves, san: room.san || [] };
  if (!st.s) return { ...base, myColor: null, board: START, turn: null, yourTurn: false, legal: [], check: null, winner: null, reason: null, taken: { w: '', b: '' }, lead: 0 };
  const myColor = st.first === idx ? 'white' : 'black';
  const yourTurn = st.phase === 'play' && st.turn === idx;
  // 내 차례면 둘 수 있는 수를 같이 보낸다 [from, to, 승급이면 1]
  const legal = [];
  if (yourTurn) for (const m of st.legal) { if (!m.promo) legal.push([m.from, m.to]); else if (m.promo === 'q') legal.push([m.from, m.to, 1]); }
  // 잡힌 기물 — 처음 개수에서 모자란 만큼 (승급으로 늘어난 건 0 으로 친다). taken.w = 잡힌 백 기물
  const count = {};
  for (const p of st.s.b) if (p !== '.') count[p] = (count[p] || 0) + 1;
  const taken = { w: '', b: '' };
  let lead = 0;
  for (const [t, n] of [['q', 1], ['r', 2], ['b', 2], ['n', 2], ['p', 8]]) {
    taken.w += t.toUpperCase().repeat(Math.max(0, n - (count[t.toUpperCase()] || 0)));
    taken.b += t.repeat(Math.max(0, n - (count[t] || 0)));
  }
  for (const p in count) lead += (isW(p) ? 1 : -1) * VAL[p.toLowerCase()] * count[p];
  return {
    ...base, myColor,
    board: st.s.b.join(''),
    turn: st.turn, yourTurn, legal,
    check: st.check ? kingSq(st.s.b, st.s.turn) : null,
    winner: st.winner, reason: st.reason,
    taken, lead,                                 // lead > 0 이면 백이 기물 점수로 앞선다
  };
}

const actions = {
  throw: pickThrow,
  move(ctx) {
    const { from, to } = ctx.body;
    const ok = (v) => Number.isInteger(v) && v >= 0 && v < 64;
    if (!ok(from) || !ok(to)) return { error: '판 밖이에요', status: 400 };
    const st = status(ctx);
    if (st.phase !== 'play') return { error: '지금은 둘 수 없어요', status: 409 };
    if (st.turn !== ctx.idx) return { error: '상대 차례예요', status: 409 };
    const cands = st.legal.filter((m) => m.from === from && m.to === to);
    if (!cands.length) {
      const p = st.s.b[from];
      if (p === '.' || colorOf(p) !== st.s.turn) return { error: '내 말이 아니에요', status: 409 };
      return { error: st.check ? '체크예요 — 왕을 지키는 수만 둘 수 있어요' : '그 말은 거기로 못 가요', status: 409 };
    }
    const promo = 'qrbn'.includes(ctx.body.promo) && String(ctx.body.promo).length === 1 ? ctx.body.promo : 'q';
    const m = cands.find((x) => !x.promo || x.promo === promo);
    if (!ctx.room.san) ctx.room.san = [];
    ctx.room.san.push(sanOf(st.s, m, st.legal));
    ctx.room.moves.push(m.promo ? [m.from, m.to, m.promo] : [m.from, m.to]);
    ctx.touchRoom = true;
    return null;
  },
  resign(ctx) {
    if (status(ctx).phase !== 'play') return { error: '게임 중이 아니에요', status: 409 };
    ctx.me.resigned = true;
    ctx.touchMe = true;
    return null;
  },
};

/* ---- 혼자 하기 봇 (적당한 난이도) ----
 * 두 수 앞(내 수 → 상대 응수)까지 보고, 그 뒤로는 잡는 수만 조금 더 따라가서(조용해질 때까지) 기물 점수로 평가한다.
 * 그래서 공짜로 주는 말은 잡고, 한 수 메이트는 놓치지 않지만, 긴 수읽기는 못 한다 — 사람이 이길 만하다.
 * 급하지 않을 땐 가끔(12%) 두 번째로 좋은 수를 둔다. */
const CP = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
function evaluate(s) {                          // 백 기준 점수
  let sc = 0, queens = 0;
  for (let i = 0; i < 64; i++) if (s.b[i] === 'q' || s.b[i] === 'Q') queens++;
  for (let i = 0; i < 64; i++) {
    const p = s.b[i];
    if (p === '.') continue;
    const w = isW(p), t = p.toLowerCase(), r = i >> 3, c = i & 7;
    const adv = w ? 6 - r : r - 1;                               // 폰이 나아간 칸 수
    const center = 3.5 - Math.max(Math.abs(r - 3.5), Math.abs(c - 3.5));   // 0(가장자리) ~ 3(한가운데)
    let v = CP[t];
    if (t === 'p') v += adv * 6 + (c >= 2 && c <= 5 ? adv * 3 : 0) + (adv >= 4 ? adv * 8 : 0);
    else if (t === 'n') v += center * 12;
    else if (t === 'b') v += center * 7;
    else if (t === 'q') v += center * 2;
    else if (t === 'r') v += (w ? r === 1 : r === 6) ? 15 : 0;
    else if (t === 'k') v += queens ? ((w ? r === 7 : r === 0) ? (c <= 2 || c >= 6 ? 30 : 0) : -30) : center * 10;
    sc += w ? v : -v;
  }
  return sc;
}
const sideSign = (s) => (s.turn === 'w' ? 1 : -1);
function quiesce(s, alpha, beta, depth) {
  const stand = evaluate(s) * sideSign(s);
  if (depth === 0) return stand;
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  const caps = legalMoves(s, true).sort((a, b) => CP[s.b[b.to].toLowerCase()] - CP[s.b[a.to].toLowerCase()] || 0);
  for (const m of caps) {
    const v = -quiesce(apply(s, m), -beta, -alpha, depth - 1);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}
function search(s, depth, alpha, beta) {
  const moves = legalMoves(s);
  if (!moves.length) return inCheck(s) ? -100000 - depth : 0;
  if (depth === 0) return quiesce(s, alpha, beta, 3);
  moves.sort((a, b) => (s.b[b.to] !== '.') - (s.b[a.to] !== '.'));
  for (const m of moves) {
    const v = -search(apply(s, m), depth - 1, -beta, -alpha);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}
export function bestMove(s, rnd = Math.random, legal = null) {
  const moves = (legal || legalMoves(s)).filter((m) => !m.promo || m.promo === 'q');
  if (!moves.length) return null;
  const scored = moves.map((m) => [-search(apply(s, m), 1, -1e9, 1e9) + rnd() * 14, m]).sort((a, b) => b[0] - a[0]);
  const second = scored[1] && scored[0][0] - scored[1][0] < 60 && scored[0][0] < 50000 && rnd() < 0.12;
  return scored[second ? 1 : 0][1];
}
export function botMove(ctx, rnd = Math.random) {
  const st = status(ctx);
  if (st.phase === 'pick') return pickBot(ctx, rnd);
  if (st.phase !== 'play' || st.turn !== ctx.idx) return null;
  const m = bestMove(st.s, rnd, st.legal);
  return m ? { act: 'move', body: { from: m.from, to: m.to, promo: m.promo || undefined } } : null;
}

export const chess = {
  setup, view, actions, bot: botMove,
  options: (body) => ({ pick: pickKind(body.pick) }),
  finished: (ctx) => status(ctx).phase === 'done',
};

export const handle = (body, store, now) => handleRoom(chess, body, store, now);
