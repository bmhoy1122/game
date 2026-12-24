/* 여럿이 하는 방 (2~8명) — party-bingo · party-spice · party-expedition · party-marble 가 같이 쓴다.
 * 2인용 room-kit 와 생각은 같지만 자리가 여덟까지라 따로 만들었다 (room-kit 는 손대지 않는다).
 *
 * 흐름: 방 만들기(방장, 최대 인원 정함) → 코드로 들어오기 / 방장이 AI 추가 → 방장이 '시작' → 게임 → 끝 → 다시 하기
 *
 * 저장 구조 (Blobs 에 트랜잭션이 없어서 room-kit 와 같은 원칙)
 *   room:<code>        공용 문서. 만들기 · 들어오기 · 시작 · 차례제 행동 · 다시 하기 · 기권
 *   room:<code>:p<i>   i 번 사람 문서. 그 사람만 쓴다 (빙고 판·준비 같은 '동시에 하는' 것)
 * 공용 문서를 쓰는 행동은 차례제이거나 멱등이어야 한다. 들어오기는 lobby 단계에서만 일어나고
 * 둘이 같은 순간에 들어오면 한 명이 묻힐 수 있는데(드묾), 그 사람은 '자리 확인' 실패로 다시 들어오면 된다.
 *
 * 게임이 주는 것: { setup(room), view(ctx), actions, finished(ctx), bot(ctx, rnd), options?(body), quick?: [act…] }
 *   setup 은 시작·다시 하기 때. room.first(선공 자리)는 kit 가 seeded 로 정해둔다.
 *   quick 에 든 행동(빙고 '준비' 등)은 봇 여러 명이 한 요청에 다 해도 된다. 그 외는 한 요청에 봇 하나만 (차례가 넘어가며 줄줄이 두지 않게).
 *
 * 관전(action 'watch', 토큰 없음): idx = -1, me = 빈 문서로 view 만 부른다. view 는 idx 가 -1 이어도 죽지 않고 비밀을 안 내보내야 한다.
 * 차례 시간 제한 (room.limit 초, 0 = 없음 — 방 만들 때 방장이 고른다, LIMITS):
 *   차례제 단계(view 의 turn 이 자리 번호)에서 그 사람이 limit 초 안에 안 두면 kit 가 대신 둔다 — game.timeout(ctx, rnd) 가 있으면 그것
 *   (포커류: 체크 아니면 다이, 블랙잭: 스탠드), 없으면 game.bot(ctx, rnd). 누군가의 요청(폴링 포함)을 처리할 때 확인한다.
 *   여럿이 같은 순간에 확인해도 같은 수가 되도록 rnd 는 seeded(코드:판:기준 시각). 동시에 하는 단계(준비·이심전심 고르기, turn 이 null)는 제한 없음.
 *   기준 시각 = 공용 문서 lastAt 과 자리 문서 at 중 가장 늦은 것 (행동이 저장될 때마다 kit 가 찍는다). view 에 limit · left(남은 ms) · auto(마지막 대리 수).
 * ctx: { room, idx, now, body, me, docs, n(자리 수), active(기권·탈락 아닌 자리들), touchRoom, touchMe }
 * 차례는 kit.turnSeat(room, k) — 활성 자리 중 선공부터 k 번째. 중간에 누가 빠져도 남은 사람끼리 돈다.
 *
 * 팀전 (room.teams = 0 개인전 | 2·3·4 팀) — 방장이 대기실에서 정한다. players[i].team = 0..teams-1.
 *   · 차례는 팀을 번갈아 돈다 (빨강1 → 파랑1 → 빨강2 → 파랑2 …). 인원이 적은 팀은 같은 사람이 더 자주 둔다 —
 *     팀마다 차례 수가 같아야 공평해서다.
 *   · 결과: game.teamMode 'sum'(기본) = 팀원 점수(rank 의 s) 합이 큰 팀, 'any' = 팀원 중 누구든 이긴 사람이 있는 팀.
 *     kit 가 view 에 team = { winners:[팀], scores:[팀별], rank } 를 붙인다. 자리별 winners·rank 는 그대로 둔다.
 *   · 게임이 "한 명 남으면 끝"을 볼 땐 oneSideLeft(room, seats) — 팀전이면 "한 팀만 남으면 끝".
 *   · game.teamOptions = 고를 수 있는 팀 수 (기본 [0,2,3,4]). 0 이 없으면 팀전만 되는 게임(팀 오목).
 *   · game.maxSeats = 자리 상한 (기본 8). 고스톱은 3.
 */
import { seeded, shuffle, ROOM_TTL } from './room-kit.mjs';
export { seeded, shuffle, ROOM_TTL };

export const BOT_NAME = '🤖 AI';
export const BOT_DELAY = 900;
export const MIN_SEATS = 2, MAX_SEATS = 8;
export const LIMITS = [0, 15, 30, 60, 90];       // 차례 시간 제한(초). 0 = 없음
const LIMIT_GRACE = 700;                          // 폴링·전송 지연 여유
const AUTO_NEXT = 1500;                           // 시간 초과로 대신 둔 뒤 같은 사람 차례가 이어지면(마블 굴리기→사기) 이만큼만 기다린다
const code4 = () => String(Math.floor(1000 + Math.random() * 9000));
const cleanName = (n) => String(n || '').trim().slice(0, 8);
const cleanUid = (u) => (typeof u === 'string' && /^[\w-]{1,48}$/.test(u) ? u : null);   // 탕비실 계정 id (전적용, 비밀 아님)
const roomKey = (c) => `room:${c}`;
const playerKey = (c, i) => `room:${c}:p${i}`;
const alive = (room, now) => room && now - room.created < ROOM_TTL;
export const roundRng = (room) => seeded(`${room.code}:${room.round}`);

export const activeSeats = (room) => room.players.map((_, i) => i).filter((i) => !(room.out && room.out[i]));
/* 활성 자리 중 선공(room.first)부터 k 번째 — 선공이 빠졌으면 그 다음 자리부터 */
export function turnSeat(room, k) {
  const act = activeSeats(room);
  if (!act.length) return null;
  if (room.teams) { const o = teamOrder(room, act); return o[k % o.length]; }
  let start = act.indexOf(room.first);
  if (start < 0) start = act.findIndex((i) => i > room.first); if (start < 0) start = 0;
  return act[(start + k) % act.length];
}
/* ---- 팀 ---- */
export const TEAM_NAMES = ['빨강팀', '파랑팀', '초록팀', '노랑팀'];
export const TEAM_COLORS = ['#e5484d', '#2f6fed', '#2ea44f', '#e3a008'];
export const teamOf = (room, i) => (room.teams && room.players[i] ? room.players[i].team : null);
const teamOptions = (game) => game.teamOptions || [0, 2, 3, 4];
/* 지금 사람이 가장 적은 팀 (같으면 앞 팀) */
function smallestTeam(room) {
  const cnt = Array(room.teams).fill(0);
  room.players.forEach((p) => { if (p && Number.isInteger(p.team) && p.team < room.teams) cnt[p.team]++; });
  return cnt.indexOf(Math.min(...cnt));
}
function setTeams(room, n) {
  room.teams = n;
  room.players.forEach((p, i) => { if (n) p.team = i % n; else delete p.team; });
}
/* seats 가 한 명뿐이거나(개인전) 다 같은 팀이면(팀전) — 더 겨룰 상대가 없다 */
export function oneSideLeft(room, seats) {
  if (seats.length <= 1) return true;
  if (!room.teams) return false;
  return new Set(seats.map((i) => teamOf(room, i))).size <= 1;
}
/* 팀전 차례 순서 — 선공의 팀부터, 팀마다 한 명씩 번갈아. 한 바퀴 = 팀 수 × 가장 큰 팀 인원 */
function teamOrder(room, act) {
  const teams = [...Array(room.teams)].map((_, t) => act.filter((i) => teamOf(room, i) === t)).filter((m) => m.length);
  if (!teams.length) return act;
  // 선공이 기권해도 선공의 팀부터 — 그 팀의 다음 자리 사람이 이어받는다 (안 그러면 팀 번갈기가 한 번 어긋난다)
  const firstTeam = teamOf(room, room.first);
  let ft = teams.findIndex((m) => teamOf(room, m[0]) === firstTeam);
  if (ft < 0) ft = 0;
  const rot = [...teams.slice(ft), ...teams.slice(0, ft)];
  const lead = rot[0];
  let li = lead.findIndex((i) => i >= room.first);
  if (li < 0) li = 0;
  rot[0] = [...lead.slice(li), ...lead.slice(0, li)];
  const width = Math.max(...rot.map((m) => m.length)), order = [];
  for (let r = 0; r < width; r++) for (const m of rot) order.push(m[r % m.length]);
  return order;
}
function teamResult(room, gv, mode) {
  const T = room.teams, members = [...Array(T)].map((_, t) => room.players.map((_, i) => i).filter((i) => teamOf(room, i) === t));
  const alive = members.map((m) => m.some((i) => !(room.out && room.out[i])));
  let scores;
  if (mode === 'any') scores = members.map((m, t) => (alive[t] ? (m.some((i) => (gv.winners || []).includes(i)) ? 1 : 0) : null));
  else {
    const byI = {}; (gv.rank || []).forEach((r) => { byI[r.i] = r.s; });
    scores = members.map((m, t) => (alive[t] ? m.reduce((a, i) => a + (typeof byI[i] === 'number' ? byI[i] : 0), 0) : null));
  }
  const rank = ranking(scores);
  const best = rank.length ? rank[0].s : null;
  return { winners: rank.filter((r) => r.s === best).map((r) => r.i), scores, rank, members, mode };
}

export const botSeats = (room) => room.players.map((p, i) => (p && p.bot ? i : -1)).filter((i) => i >= 0);
const isBot = (room, i) => !!(room.players[i] && room.players[i].bot);

export async function handleParty(game, body, store, now = Date.now()) {
  const act = body && body.action;
  const bad = (error, status = 400) => ({ status, body: { error } });

  async function load(room, idx) {
    const raw = await Promise.all(room.players.map((_, i) => store.get(playerKey(room.code, i))));
    const docs = raw.map((d) => (d && d.round === room.round ? d : { round: room.round }));
    return {
      room, idx, now, body: body || {}, me: docs[idx] || { round: room.round }, docs, n: room.players.length, active: activeSeats(room),
      touchRoom: false, touchMe: false,
    };
  }
  function view(ctx) {
    const { room, idx } = ctx;
    const base = {
      code: room.code, round: room.round, created: room.created, you: idx, watch: idx < 0, host: room.host, phase: room.phase, max: room.max, limit: room.limit || 0,
      bot: room.players.some((p) => p.bot),
      players: room.players.map((p, i) => ({ name: p.name, bot: !!p.bot, out: !!(room.out && room.out[i]), me: i === idx, team: room.teams ? p.team : null, uid: p.uid || null })),
      first: room.phase === 'play' ? room.first : null,
      teams: room.teams || 0, teamOptions: teamOptions(game),
    };
    if (room.phase === 'lobby') return base;
    const gv = game.view(ctx);
    base.auto = room.auto || null;
    if (room.limit && gv.stage !== 'done' && Number.isInteger(gv.turn)) base.timeLeft = Math.max(0, turnBase(room, ctx.docs) + waitMs(room, gv.turn) - now);
    if (room.teams && gv.stage === 'done') gv.team = teamResult(room, gv, game.teamMode || 'sum');
    return { ...base, ...gv };
  }
  const ok = (ctx, extra) => ({ status: 200, body: { ...(extra || {}), ...view(ctx) } });

  function begin(room) {
    room.phase = 'play';
    room.out = room.players.map(() => false);
    delete room.auto;
    room.first = activeSeats(room)[Math.floor(roundRng(room)() * room.players.length)];
    room.lastAt = now;
    game.setup(room);
  }
  /* 차례 시간 제한 — 기준 시각과 기다릴 시간 */
  const turnBase = (room, docs) => Math.max(room.lastAt || 0, ...docs.map((d) => (d && d.at) || 0));
  const waitMs = (room, seat) => (room.auto && room.auto.seat === seat && room.auto.at === room.lastAt ? AUTO_NEXT : room.limit * 1000);
  async function timeUp(room) {
    if (!room.limit || room.phase !== 'play') return;
    const c0 = await load(room, -1);
    if (game.finished(c0)) return;
    const turn = game.view(c0).turn;
    if (!Number.isInteger(turn) || !room.players[turn] || isBot(room, turn) || (room.out && room.out[turn])) return;
    const base = turnBase(room, c0.docs);
    if (now - base < waitMs(room, turn) + LIMIT_GRACE) return;
    const c = await load(room, turn);
    const rnd = seeded(`${room.code}:${room.round}:t:${base}`);
    const mv = (game.timeout || game.bot || (() => null))(c, rnd);
    if (!mv || !game.actions[mv.act]) return;
    c.body = mv.body || {};
    if (game.actions[mv.act](c)) return;
    room.lastAt = now; room.auto = { seat: turn, at: now, n: ((room.auto && room.auto.n) || 0) + 1 };
    if (c.touchMe) { c.me.at = now; await store.set(playerKey(room.code, turn), c.me); }
    await store.set(roomKey(room.code), room);
  }
  async function botTurn(room) {
    if (room.phase !== 'play' || !game.bot || !botSeats(room).length) return;
    if (now - (room.lastAt || 0) < BOT_DELAY) return;
    let touched = false;
    for (const b of botSeats(room)) {
      if (room.out && room.out[b]) continue;
      const c = await load(room, b);
      if (game.finished(c)) break;
      const mv = game.bot(c);
      if (!mv || !game.actions[mv.act]) continue;
      c.body = mv.body || {};
      if (game.actions[mv.act](c)) continue;                 // 규칙에 걸리면 이 봇은 이번엔 쉰다
      touched = true;
      if (c.touchMe) await store.set(playerKey(room.code, b), c.me);
      if (!(game.quick || []).includes(mv.act)) break;        // 차례를 넘기는 행동은 한 요청에 하나만
    }
    if (touched) { room.lastAt = now; await store.set(roomKey(room.code), room); }
  }

  if (act === 'create') {
    let code = null;
    for (let i = 0; i < 12 && !code; i++) { const c = code4(); if (!alive(await store.get(roomKey(c)), now)) code = c; }
    if (!code) return bad('방을 만들지 못했어요. 잠시 뒤 다시 해주세요', 503);
    const seatCap = Math.min(MAX_SEATS, game.maxSeats || MAX_SEATS);        // 게임이 자리를 더 좁힐 수 있다 (고스톱 3)
    let max = Number(body.max); if (!Number.isInteger(max)) max = Math.min(4, seatCap);
    max = Math.max(MIN_SEATS, Math.min(seatCap, max));
    const token = crypto.randomUUID();
    const room = { code, created: now, round: 1, max, phase: 'lobby', host: 0, players: [{ token, name: cleanName(body.name), uid: cleanUid(body.uid) }], out: [], lastAt: now };
    room.opts = game.options ? game.options(body || {}) : {};
    room.limit = LIMITS.includes(Number(body.limit)) ? Number(body.limit) : 0;
    const tn = Number(body.teams), opts = teamOptions(game);
    room.teams = opts.includes(tn) ? tn : opts.includes(0) ? 0 : opts[0];
    if (room.teams) room.players[0].team = 0;
    let bots = Math.max(0, Math.min(seatCap - 1, Number(body.bots) || 0));
    if (body.bot) { bots = Math.max(1, bots); if (max < bots + 1) { max = bots + 1; room.max = max; } }   // 혼자 하기 — AI 수만큼 자리를 늘린다
    for (let i = 0; i < bots && room.players.length < max; i++) {
      room.players.push({ token: null, name: BOT_NAME + (i ? ' ' + (i + 1) : ''), bot: true });
      if (room.teams) room.players[room.players.length - 1].team = smallestTeam(room);
    }
    // 바로 시작하는데 사람이 팀 수보다 적으면 빈 팀이 생긴다 — 팀전만 되는 게임이 아니면 개인전으로
    if (body.bot && room.teams && room.players.length < room.teams) setTeams(room, opts.includes(0) ? 0 : room.teams);
    if (body.bot && room.players.length >= MIN_SEATS) begin(room);          // 탕비실·홈 '혼자 하기' — AI 들과 바로 시작
    await store.set(roomKey(code), room);
    return ok(await load(room, 0), { token });
  }

  if (act === 'join') {
    const code = String(body.code || '').trim();
    const room = await store.get(roomKey(code));
    if (!alive(room, now)) return bad('그런 방이 없어요. 코드를 다시 확인해주세요', 404);
    const back = room.players.findIndex((p) => p && body.token && p.token === body.token);
    if (back >= 0) return ok(await load(room, back), { token: body.token });
    if (room.phase !== 'lobby') return bad('이미 시작한 방이에요', 409);
    if (room.players.length >= room.max) return bad(`자리가 다 찼어요 (${room.max}명)`, 409);
    const token = crypto.randomUUID();
    room.players.push({ token, name: cleanName(body.name), uid: cleanUid(body.uid) });
    if (room.teams) room.players[room.players.length - 1].team = smallestTeam(room);
    await store.set(roomKey(code), room);
    return ok(await load(room, room.players.length - 1), { token });
  }

  const code = String((body && body.code) || '').trim();
  const room = await store.get(roomKey(code));
  if (act === 'watch') {
    // 관전 — 자리 없이(idx -1) 읽기만 한다. 아무것도 쓰지 않고 봇도 움직이지 않는다(봇은 참가자의 폴링이 움직인다).
    // 각 게임의 view 는 idx 가 -1 이면 '누구의 비밀도 아닌' 공개 정보만 내보낸다 — 손패·판은 끝나서 공개될 때까지 안 나간다.
    if (!alive(room, now)) return bad('그런 방이 없어요. 코드를 다시 확인해주세요', 404);
    return ok(await load(room, -1));
  }
  if (!alive(room, now)) return bad('방이 사라졌어요. 다시 만들어주세요', 404);
  const idx = room.players.findIndex((p) => p && body.token && p.token === body.token);
  if (idx < 0) return bad('이 방의 참가자가 아니에요', 403);
  await timeUp(room);
  await botTurn(room);
  const ctx = await load(room, idx);

  if (act === 'state') return ok(ctx);

  if (act === 'start') {
    if (idx !== room.host) return bad('방장만 시작할 수 있어요', 403);
    if (room.phase !== 'lobby') return bad('이미 시작했어요', 409);
    if (room.players.length < MIN_SEATS) return bad('두 명은 있어야 시작해요. 코드를 알려주거나 AI 를 넣어요', 409);
    if (room.teams) {
      const empty = [...Array(room.teams)].findIndex((_, t) => !room.players.some((p) => p.team === t));
      if (empty >= 0) return bad(`${TEAM_NAMES[empty]}에 아무도 없어요. 사람을 옮기거나 AI 를 넣어요`, 409);
    }
    begin(room);
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }
  if (act === 'addbot') {
    if (idx !== room.host) return bad('방장만 AI 를 넣을 수 있어요', 403);
    if (room.phase !== 'lobby') return bad('시작한 뒤엔 못 넣어요', 409);
    if (room.players.length >= room.max) return bad('자리가 다 찼어요', 409);
    const k = botSeats(room).length;
    room.players.push({ token: null, name: BOT_NAME + (k ? ' ' + (k + 1) : ''), bot: true });
    if (room.teams) room.players[room.players.length - 1].team = smallestTeam(room);
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }
  if (act === 'removebot') {
    if (idx !== room.host) return bad('방장만 뺄 수 있어요', 403);
    if (room.phase !== 'lobby') return bad('시작한 뒤엔 못 빼요', 409);
    const last = botSeats(room).pop();
    if (last === undefined) return bad('AI 가 없어요', 409);
    room.players.splice(last, 1);
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }
  if (act === 'teams' || act === 'setteam' || act === 'shuffleteams') {
    if (idx !== room.host) return bad('팀은 방장이 정해요', 403);
    if (room.phase !== 'lobby') return bad('시작한 뒤엔 팀을 못 바꿔요', 409);
    if (act === 'teams') {
      const n = Number(body.n);
      if (!teamOptions(game).includes(n)) return bad('그렇게는 팀을 못 나눠요', 400);
      setTeams(room, n);
    } else if (act === 'setteam') {
      const seat = Number(body.seat), t = Number(body.team);
      if (!room.teams) return bad('개인전이에요', 409);
      if (!room.players[seat] || !Number.isInteger(t) || t < 0 || t >= room.teams) return bad('그런 자리나 팀은 없어요', 400);
      room.players[seat].team = t;
    } else {
      if (!room.teams) return bad('개인전이에요', 409);
      const seats = shuffle(room.players.map((_, i) => i), Math.random);   // 대기실은 방장 혼자 쓰니 seeded 가 아니어도 된다
      seats.forEach((i, k) => { room.players[i].team = k % room.teams; });
    }
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }
  if (act === 'leave') {
    if (room.phase !== 'lobby') return bad('게임 중엔 기권으로 나가요', 409);
    if (idx === room.host) return bad('방장은 나갈 수 없어요 (방은 12시간 뒤 사라져요)', 409);
    room.players.splice(idx, 1);
    await store.set(roomKey(code), room);
    return { status: 200, body: { left: true } };
  }
  if (act === 'resign') {
    if (room.phase !== 'play') return bad('게임 중이 아니에요', 409);
    if (room.out[idx]) return bad('이미 나갔어요', 409);
    room.out[idx] = true;
    if (game.onOut) game.onOut(room, idx);
    room.lastAt = now;
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }
  if (act === 'restart') {
    if (room.phase !== 'play') return bad('아직 시작 전이에요', 409);
    if (Number(body.round) !== room.round) return ok(ctx);           // 남이 먼저 눌렀으면 지금 상태
    if (!game.finished(ctx)) return bad('아직 끝나지 않았어요');
    room.round++;
    begin(room);
    await store.set(roomKey(code), room);
    return ok(await load(room, idx));
  }

  if (room.phase !== 'play') return bad('아직 시작 전이에요', 409);
  if (room.out[idx]) return bad('기권한 뒤엔 할 수 없어요', 409);
  const fn = game.actions[act];
  if (!fn) return bad('알 수 없는 요청이에요');
  const err = fn(ctx);
  if (err) return bad(err.error, err.status || 400);
  if (botSeats(room).length) { room.lastAt = now; ctx.touchRoom = true; }
  if (room.limit) { if (ctx.touchRoom) room.lastAt = now; if (ctx.touchMe) ctx.me.at = now; }     // 시간 제한의 기준 시각
  if (ctx.touchMe) await store.set(playerKey(code, idx), ctx.me);
  if (ctx.touchRoom) await store.set(roomKey(code), room);
  return ok(ctx);
}

/* 끝났을 때 순위 — scores[i](null 이면 빠진 사람) 큰 순. 같은 점수는 같은 등수 */
export function ranking(scores) {
  const rows = scores.map((s, i) => ({ i, s })).filter((r) => r.s !== null && r.s !== undefined).sort((a, b) => b.s - a.s);
  let rank = 0, prev = null;
  rows.forEach((r, k) => { if (r.s !== prev) { rank = k + 1; prev = r.s; } r.rank = rank; });
  return rows;
}
