/* 여럿이 하는 게임 공용 화면 — party-bingo · party-spice · party-expedition · party-marble 가 같이 쓴다.
 *
 *   Party.init({
 *     game: 'bingo',                       // POST /api/party-bingo, 저장 키 party-bingo
 *     title: '여럿이 빙고', emoji: '🔢', sub: '한 줄 소개',
 *     rules: { title, html },              // 규칙 설명 (couple-common/rules.js)
 *     maxDefault: 4, maxSeats: 8,              // maxSeats 는 자리 상한 (서버 game.maxSeats 와 맞출 것)
 *     render(st, el, P),                   // 게임 화면 그리기 (play 단계). el = #game. P = Party 핸들
 *   })
 * 서버가 주는 공통 상태: code · round · you · host · phase(lobby|play) · max · players[{name,bot,out,me,team}] · first · teams
 * 팀전: 홈에서 팀 수(개인전·2·3·4팀, cfg.teamOptions 로 좁힘), 대기실에서 방장이 사람을 눌러 팀을 옮기거나 섞는다.
 *       끝나면 서버가 붙인 st.team(이긴 팀·팀 점수)을 위에, 개인 순위를 아래에 보여준다. P.team(i) 은 그 사람 팀 번호.
 *       팀 줄 오른쪽 글자: cfg.teamScore(st, 팀, P) 가 있으면 그것, 없으면 'sum' 은 점수 · 'any' 는 cfg.teamWinLabel(기본 '승리').
 * 게임 상태는 그 뒤에 섞여 온다 (stage: setup|play|done, turn, yourTurn, winners, rank …).
 *
 * 홈(이름·인원·AI·만들기·들어가기) → 대기실(코드·사람들·AI 넣기·시작) → 게임(#game) → 끝(순위·다시 하기)
 * 폴링 1.4초(화면 숨기면 3.2초). 버튼 DOM 은 한 번만 만든다. ?name= ?code= 와 tellOpener 는 커플 게임과 같고,
 * 관전: ?watch=1&code=1234 또는 홈의 '👀 관전하기' — 자리 없이 구경만 한다 (서버 action 'watch', 토큰 없음, 읽기 전용).
 *   st.watch = true · st.you = -1 · yourTurn 은 늘 false. P.act 는 아무것도 보내지 않는다. body 에 .watching 이 붙고
 *   게임 페이지에서 '내 것'(손패·내 판·행동 버튼)인 구역은 class="my-only" 로 표시해 두면 관전 중엔 숨는다. 저장(localStorage)·
 *   탕비실 보고(tellOpener·Report)는 하지 않는다. 비밀(남의 손패·판)은 서버가 공개 전까지 안 보낸다.
 * ?bot=1&bots=N 은 AI N 명(기본 3)과 바로 시작한다. ?max=N 은 홈의 최대 인원을 N 으로 미리 고른다(탕비실 토너먼트 2명 방). 홈의 혼자 하기도 'AI 상대' 셀렉트 수만큼(없음이면 3명).
 */
(function () {
  const POLL_MS = 1400, POLL_SLOW_MS = 3200;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* 이름 뒤 조사 — 받침 보고 은/는 · 이/가. 영어·숫자·이모지로 끝나면 읽는 소리로 */
  function jo(name, a, b) {
    const s = String(name || '').replace(/[\s\u{1F300}-\u{1FAFF}☀-➿]+$/u, '');
    const ch = s[s.length - 1] || '';
    let batchim;
    if (/[가-힣]/.test(ch)) batchim = (ch.charCodeAt(0) - 0xac00) % 28 !== 0;
    else if (/[0-9]/.test(ch)) batchim = '013678'.includes(ch);      // 영·일·삼·육·칠·팔 은 받침
    else if (/[a-z]/i.test(ch)) batchim = /[lmnr]/i.test(ch) ? true : false;
    else batchim = false;
    return name + (batchim ? a : b);
  }
  const COLORS = ['#e8507f', '#2f80ed', '#27ae60', '#f2994a', '#9b51e0', '#eb5757', '#00b5ad', '#8d6e63'];
  const TEAM_NAMES = ['빨강팀', '파랑팀', '초록팀', '노랑팀'], TEAM_COLORS = ['#e5484d', '#2f6fed', '#2ea44f', '#e3a008'], TEAM_ICONS = ['🔴', '🔵', '🟢', '🟡'];

  const css = `
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;min-height:100%;font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:var(--ink,#2b2b33)}
  body{background:var(--bg,#2b3a55);padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);display:flex;justify-content:center;overflow-x:hidden}
  #app{width:100%;max-width:var(--maxw,520px);padding:14px 12px 28px;display:flex;flex-direction:column;gap:10px}
  h1{margin:2px 0 0;font-size:24px;letter-spacing:-.4px;color:#fff;text-align:center;text-shadow:0 2px 10px rgba(0,0,0,.35)}
  .sub{margin:0;text-align:center;color:#fff;opacity:.9;font-size:13px;font-weight:600;min-height:18px}
  .card{background:rgba(255,255,255,.96);border-radius:18px;padding:14px;box-shadow:0 10px 30px rgba(0,0,0,.22)}
  .card h2{margin:0 0 8px;font-size:14px;color:var(--mute,#6b7280);font-weight:800}
  button{font:inherit;font-weight:800;border:0;border-radius:13px;padding:12px 14px;cursor:pointer;touch-action:manipulation;transition:transform .06s,opacity .15s;color:var(--ink,#2b2b33);background:var(--soft,#eef2f7)}
  button:active{transform:scale(.97)} button:disabled{opacity:.4;cursor:default}
  .primary{background:var(--accent,#2f80ed);color:#fff;width:100%;font-size:16px;box-shadow:0 6px 16px rgba(0,0,0,.2)}
  .ghost{background:var(--soft,#eef2f7);color:var(--ink,#2b2b33);width:100%}
  .big-rules{background:linear-gradient(135deg,#ffd166,#f4a259);color:#5a2a10;width:100%;font-size:15px}
  input,select{font:inherit;width:100%;padding:12px;border-radius:12px;border:2px solid var(--line,#dfe4ea);background:#fff;color:var(--ink,#2b2b33);font-weight:700;text-align:center}
  input:focus,select:focus{outline:0;border-color:var(--accent,#2f80ed)}
  #code{letter-spacing:10px;font-size:24px;font-weight:900;padding-left:10px}
  .row{display:flex;gap:8px;align-items:center} .row>*{flex:1}
  .lbl{font-size:12px;font-weight:700;color:var(--mute,#6b7280);margin:8px 0 4px}
  .codebox{text-align:center;background:var(--soft,#eef2f7);border-radius:14px;padding:12px}
  .codebox .n{font-size:38px;font-weight:900;letter-spacing:8px;color:var(--accent,#2f80ed);padding-left:8px}
  .codebox .t{font-size:12px;font-weight:700;color:var(--mute,#6b7280)}
  .plist{display:flex;flex-direction:column;gap:6px;margin:8px 0}
  .pl{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;background:var(--soft,#eef2f7);font-weight:700;font-size:14px}
  .pl .dot{width:14px;height:14px;border-radius:50%;flex:none}
  .pl .tag{font-size:11px;color:var(--mute,#6b7280);font-weight:700;margin-left:auto}
  .top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .chip{display:flex;align-items:center;gap:5px;padding:5px 9px;border-radius:999px;background:rgba(255,255,255,.9);font-size:12px;font-weight:800;color:var(--ink,#2b2b33);border:2px solid transparent}
  .chip .dot{width:10px;height:10px;border-radius:50%} .chip.turn{border-color:#ffd166;box-shadow:0 0 0 3px rgba(255,209,102,.35)} .chip.out{opacity:.45;text-decoration:line-through}
  .chip.me{background:#fff8e0}
  .leave{background:none;color:#fff;opacity:.85;font-size:12px;font-weight:700;padding:6px 10px;text-decoration:underline;margin-left:auto}
  .small-rules{background:rgba(255,255,255,.9);color:#5a2a10;font-size:12px;padding:6px 10px;border-radius:999px}
  .banner{border-radius:12px;padding:10px 12px;font-weight:800;font-size:14px;background:#fff8e0;color:#7a4a00;text-align:center}
  .banner.me{background:var(--accent,#2f80ed);color:#fff}
  .dots::after{content:'…';animation:dots 1.2s steps(4,end) infinite} @keyframes dots{0%{content:''}25%{content:'.'}50%{content:'..'}75%{content:'...'}}
  .err{background:#fde8e8;color:#9b1c1c;border-radius:12px;padding:8px 12px;font-size:13px;font-weight:700;text-align:center}
  .hide{display:none!important}
  .result{text-align:center} .result .big{font-size:22px;font-weight:900;margin:6px 0}
  .rank{display:flex;flex-direction:column;gap:5px;margin:8px 0} .rank .r{display:flex;gap:8px;align-items:center;padding:7px 10px;border-radius:10px;background:var(--soft,#eef2f7);font-weight:700;font-size:14px}
  .rank .r b{min-width:30px} .rank .r .sc{margin-left:auto;font-weight:900}
  .log{font-size:12px;color:var(--mute,#6b7280);line-height:1.5;max-height:120px;overflow:auto}
  .log b{color:var(--ink,#2b2b33)}
  .tm{display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:900;padding:2px 7px;border-radius:999px;color:#fff;flex:none}
  .pl.tap{cursor:pointer} .pl.tap:active{transform:scale(.98)}
  .teamrow{display:flex;gap:6px;margin:6px 0} .teamrow button{flex:1;padding:9px 4px;font-size:13px;border:2px solid transparent}
  .teamrow button.on{border-color:var(--accent,#2f80ed);background:#fff;color:var(--accent,#2f80ed)}
  .teamhint{font-size:12px;font-weight:700;color:var(--mute,#6b7280);text-align:center;margin:2px 0 6px}
  .chip.t0{box-shadow:inset 0 -3px 0 #e5484d} .chip.t1{box-shadow:inset 0 -3px 0 #2f6fed} .chip.t2{box-shadow:inset 0 -3px 0 #2ea44f} .chip.t3{box-shadow:inset 0 -3px 0 #e3a008}
  .tres{display:flex;flex-direction:column;gap:5px;margin:6px 0 4px} .tres .r{display:flex;gap:8px;align-items:center;padding:8px 10px;border-radius:10px;color:#fff;font-weight:800;font-size:14px}
  .tres .r .sc{margin-left:auto;font-weight:900} .tres .r small{font-weight:700;opacity:.9}
  .watchbar{border-radius:12px;padding:8px 12px;font-weight:800;font-size:13px;background:#1c2430;color:#ffd166;text-align:center}
  .timebar{position:relative;overflow:hidden;border-radius:12px;padding:7px 12px;font-weight:800;font-size:13px;background:#eef1f5;color:#39424e;text-align:center}
  .timebar span{position:relative;z-index:1}
  .timebar i{position:absolute;left:0;top:0;bottom:0;background:#cfe3ff;transition:width .25s linear}
  .timebar.mine i{background:#ffe08a}
  .timebar.hot{color:#c0392b}.timebar.hot i{background:#ffc9c2}
  .watching .my-only{display:none!important}
  .toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#1c2430;color:#fff;padding:10px 14px;border-radius:12px;font-size:13px;font-weight:700;z-index:40;box-shadow:0 10px 26px rgba(0,0,0,.3);max-width:92%}
  `;

  function init(cfg) {
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const API = '/api/party-' + cfg.game, SAVE = 'party-' + cfg.game;
    const app = document.getElementById('app');
    app.innerHTML = `
      <h1>${esc(cfg.emoji || '')} ${esc(cfg.title)}</h1>
      <p class="sub" id="pt-sub">${esc(cfg.sub || '')}</p>
      <div class="top hide" id="pt-top"></div>
      <div class="watchbar hide" id="pt-watch">👀 관전 중 — 구경만 할 수 있어요</div>
      <div class="timebar hide" id="pt-time"><span id="pt-timetxt"></span><i id="pt-timefill"></i></div>
      <div class="err hide" id="pt-err"></div>
      <section class="card hide" id="pt-home">
        ${cfg.rules ? '<button type="button" class="big-rules" id="pt-rules1">📖 규칙 읽기 (처음이면 먼저!)</button><div style="height:10px"></div>' : ''}
        <h2>방 만들기</h2>
        <input id="pt-name" maxlength="8" placeholder="내 이름 (선택)" autocomplete="off">
        <div class="row"><div><div class="lbl">최대 인원</div><select id="pt-max"></select></div><div><div class="lbl">AI 상대</div><select id="pt-bots"></select></div></div>
        <div class="lbl">개인전 · 팀전</div><select id="pt-teams"></select>
        <div class="lbl">차례 시간 제한</div><select id="pt-limit"><option value="0">없음</option><option value="15">15초</option><option value="30">30초</option><option value="60">60초</option><option value="90">90초</option></select>
        <div style="height:10px"></div>
        <button type="button" class="primary" id="pt-create">새 방 만들기</button>
        <div style="height:8px"></div>
        <button type="button" class="ghost" id="pt-solo">🤖 혼자 하기 (AI 3명과 바로 시작)</button>
        <h2 style="margin-top:18px">코드로 들어가기</h2>
        <input id="code" inputmode="numeric" maxlength="4" placeholder="0000" autocomplete="off">
        <div style="height:8px"></div>
        <div class="row"><button type="button" class="ghost" id="pt-join">들어가기</button><button type="button" class="ghost" id="pt-watchbtn">👀 관전하기</button></div>
      </section>
      <section class="card hide" id="pt-lobby">
        <div class="codebox"><div class="t">방 코드 — 같이 할 사람에게 알려줘요</div><div class="n" id="pt-code"></div><div class="t" id="pt-cnt"></div></div>
        <div id="pt-teambox" class="hide"><div class="teamrow" id="pt-teamrow"></div><div class="teamhint" id="pt-teamhint"></div></div>
        <div class="plist" id="pt-plist"></div>
        <div class="row" id="pt-hostrow"><button type="button" id="pt-addbot">🤖 AI 넣기</button><button type="button" id="pt-rmbot">AI 빼기</button></div>
        <div style="height:8px"></div>
        <button type="button" class="primary" id="pt-start">시작하기</button>
        <p class="sub" id="pt-wait" style="color:var(--mute);margin-top:8px"></p>
      </section>
      <section class="hide" id="pt-game" style="display:flex;flex-direction:column;gap:10px"></section>
      <section class="card hide result" id="pt-result">
        <div class="big" id="pt-winner"></div>
        <div class="tres hide" id="pt-tres"></div>
        <div class="rank" id="pt-rank"></div>
        <div id="pt-final"></div>
        <button type="button" class="primary" id="pt-again">다시 하기</button>
        <div style="height:6px"></div>
        <button type="button" class="ghost" id="pt-home2">홈으로</button>
      </section>`;
    const $ = (id) => document.getElementById(id);
    const CAP = Math.max(2, Math.min(8, cfg.maxSeats || 8));                  // 게임이 자리를 좁힐 수 있다 (고스톱 3)
    for (let m = 2; m <= CAP; m++) $('pt-max').insertAdjacentHTML('beforeend', `<option value="${m}" ${m === Math.min(cfg.maxDefault || 4, CAP) ? 'selected' : ''}>${m}명</option>`);
    for (let b = 0; b <= CAP - 1; b++) $('pt-bots').insertAdjacentHTML('beforeend', `<option value="${b}">${b ? b + '명' : '없음'}</option>`);
    const TEAM_OPTS = cfg.teamOptions || [0, 2, 3, 4];
    const teamLabel = (n) => (n ? n + '팀 팀전' : '개인전');
    TEAM_OPTS.forEach((n) => $('pt-teams').insertAdjacentHTML('beforeend', `<option value="${n}">${teamLabel(n)}</option>`));
    if (TEAM_OPTS.length === 1) $('pt-teams').disabled = true;
    // 대기실 팀 버튼 — 한 번만 만든다
    TEAM_OPTS.forEach((n) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.n = n; b.textContent = teamLabel(n); b.onclick = () => P.act('teams', { n }); $('pt-teamrow').appendChild(b); });
    if (TEAM_OPTS.some((n) => n)) { const b = document.createElement('button'); b.type = 'button'; b.id = 'pt-shuffle'; b.textContent = '🔀 섞기'; b.onclick = () => P.act('shuffleteams'); $('pt-teamrow').appendChild(b); }
    const teamTag = (t) => (t === null || t === undefined ? '' : `<span class="tm" style="background:${TEAM_COLORS[t]}">${TEAM_ICONS[t]} ${TEAM_NAMES[t]}</span>`);
    // 혼자 하기는 AI 가 최소 한 명 — 셀렉트 '없음'이면 3명으로 친다. 버튼 글자에 몇 명과 시작하는지 보여준다
    const soloBots = () => Math.min(CAP - 1, Math.max(1, +$('pt-bots').value || 3));
    const paintSolo = () => { $('pt-solo').textContent = '🤖 혼자 하기 (AI ' + soloBots() + '명과 바로 시작)'; };
    $('pt-bots').addEventListener('change', paintSolo); paintSolo();

    let S = { code: null, token: null, you: null, name: '', watch: false };
    let st = null, timer = null, busy = false, toldCode = null, toastT = null;
    const UID = window.Report ? Report.uid : null;        // 탕비실이 넘긴 메신저 계정 id (전적용, report.js)
    const gameEl = $('pt-game');
    const P = {
      esc, jo, COLORS, color: (i) => COLORS[i % COLORS.length],
      get st() { return st; }, get S() { return S; }, $,
      name: (i) => (st && st.players[i] ? st.players[i].name || ('플레이어' + (i + 1)) : '?'),
      team: (i) => (st && st.teams && st.players[i] ? st.players[i].team : null),
      TEAM_NAMES, TEAM_COLORS, TEAM_ICONS, teamTag,
      me: () => (st && st.players[S.you] ? st.players[S.you].name : S.name) || '나',
      get watch() { return !!S.watch; },
      act: (action, extra) => { if (S.watch) { toast('관전 중이에요 — 구경만 할 수 있어요'); return; } return act(async () => adopt(await api(action, extra))); },
      toast, err,
    };
    const rules = cfg.rules && window.Rules ? Rules.mount({ title: cfg.rules.title || '규칙', html: cfg.rules.html, buttons: [$('pt-rules1')], autoKey: SAVE }) : null;

    async function api(action, extra) {
      const body = S.watch ? { action: 'watch', code: S.code } : { action, code: S.code, token: S.token, ...(extra || {}) };
      let res;
      try { res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
      catch (e) { throw new Error('인터넷이 끊긴 것 같아요'); }
      let data = {};
      try { data = await res.json(); } catch (e) {}
      if (!res.ok) { if (res.status === 404 && !data.error) throw new Error('서버를 찾지 못했어요. 넷리파이에 올린 주소로 열어주세요'); throw new Error(data.error || '요청이 실패했어요 (' + res.status + ')'); }
      return data;
    }
    function adopt(data) {
      if (data.left) { forget(); render(); return; }
      if (S.watch) { S.you = -1; st = data; st.you = -1; st.watch = true; st.yourTurn = false; render(); return; }   // 관전 — 저장·보고 없음
      if (data.token) S.token = data.token;
      if (data.code) S.code = data.code;
      if (typeof data.you === 'number') S.you = data.you;
      st = data; tellOpener(); if (window.Report) Report.party(SAVE, S, st); save(); render();
    }
    function tellOpener() {
      if (!S.code || toldCode === S.code || !window.opener) return;
      toldCode = S.code;
      try { window.opener.postMessage({ type: 'couple-room', game: SAVE, code: S.code, you: S.you, name: S.name, bot: !!(st && st.bot && st.players.length === 2) }, '*'); } catch (e) {}
    }
    const save = () => { try { localStorage.setItem(SAVE, JSON.stringify({ code: S.code, token: S.token, name: S.name })); } catch (e) {} };
    const setUrl = (code) => { try { const u = new URL(location.href); if (code) { u.searchParams.set('watch', '1'); u.searchParams.set('code', code); } else { u.searchParams.delete('watch'); u.searchParams.delete('code'); } history.replaceState(null, '', u.pathname + u.search); } catch (e) {} };
    /* 관전 시작 — 참가 중인 저장(localStorage)은 건드리지 않는다. 주소에 ?watch=1&code= 를 남겨 새로고침해도 이어 본다 */
    async function startWatch(code) {
      const prev = S;
      S = { code, token: null, you: -1, name: S.name, watch: true };
      try { const d = await api('watch'); setUrl(code); adopt(d); }
      catch (e) { S = prev; throw e; }
    }
    function forget() { if (S.watch) { setUrl(null); S = { code: null, token: null, you: null, name: S.name, watch: false }; st = null; stopPoll(); return; } try { localStorage.removeItem(SAVE); } catch (e) {} S = { code: null, token: null, you: null, name: S.name }; st = null; stopPoll(); }
    function err(msg) { const e = $('pt-err'); e.textContent = msg; e.classList.remove('hide'); clearTimeout(err.t); err.t = setTimeout(() => e.classList.add('hide'), 3500); }
    function toast(msg) { let t = document.querySelector('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); } t.textContent = msg; clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 2500); }
    async function act(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { err(e.message || String(e)); } finally { busy = false; } }

    function stopPoll() { clearTimeout(timer); timer = null; }
    function poll() {
      stopPoll();
      if (!S.code) return;
      timer = setTimeout(async () => {
        const tok = S.token, cd = S.code, w = S.watch;
        try { const d = await api('state'); if (S.token === tok && S.code === cd && S.watch === w) adopt(d); } catch (e) {}
        poll();
      }, document.visibilityState === 'visible' ? POLL_MS : POLL_SLOW_MS);
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.code) act(async () => adopt(await api('state'))); });

    /* 차례 시간 제한 — 서버가 준 남은 시간(timeLeft)을 받은 순간부터 화면에서 줄인다. 0 이 되면 서버가 대신 둔다 */
    let tEnd = 0, tTick = null, lastAuto = 0;
    function paintTime() {
      const bar = $('pt-time');
      const on = !!(st && st.limit && st.phase === 'play' && st.stage !== 'done' && Number.isInteger(st.turn) && tEnd);
      bar.classList.toggle('hide', !on);
      if (!on) { clearInterval(tTick); tTick = null; return; }
      const left = Math.max(0, tEnd - Date.now()), sec = Math.ceil(left / 1000);
      const mine = st.turn === S.you;
      $('pt-timetxt').textContent = '⏱ ' + (mine ? '내 차례' : P.name(st.turn) + ' 차례') + ' · ' + (left ? sec + '초' : '시간 초과 — AI가 대신 둬요');
      $('pt-timefill').style.width = Math.min(100, left / (st.limit * 10)) + '%';
      bar.classList.toggle('hot', left <= 5000); bar.classList.toggle('mine', mine);
      if (!tTick) tTick = setInterval(paintTime, 250);
    }
    function syncTime() {
      tEnd = st && typeof st.timeLeft === 'number' ? Date.now() + st.timeLeft : 0;
      if (st && st.auto && st.auto.at !== lastAuto) {
        if (lastAuto !== -1 && Date.now() - st.auto.at < 8000) toast('⏰ 시간 초과 — ' + jo(P.name(st.auto.seat), '은', '는') + ' AI가 대신 뒀어요');
        lastAuto = st.auto.at;
      }
      paintTime();
    }
    function show(id) {
      ['pt-home', 'pt-lobby', 'pt-game', 'pt-result'].forEach((s) => $(s).classList.toggle('hide', s !== id));
      $('pt-top').classList.toggle('hide', id === 'pt-home');
    }
    function renderTop() {
      const top = $('pt-top');
      top.innerHTML = st.players.map((p, i) => `<span class="chip${p.me ? ' me' : ''}${st.turn === i && st.stage === 'play' ? ' turn' : ''}${p.out ? ' out' : ''}${st.teams ? ' t' + p.team : ''}"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>${esc(p.name || '플레이어' + (i + 1))}${i === st.host ? ' 👑' : ''}</span>`).join('')
        + (cfg.rules ? '<button type="button" class="small-rules" id="pt-rules2">📖</button>' : '') + '<button type="button" class="leave" id="pt-leave">' + (S.watch ? '관전 그만하기' : st.phase === 'lobby' ? '나가기' : '기권하고 나가기') + '</button>';
      if (cfg.rules && rules) $('pt-rules2').onclick = rules.open;
      $('pt-leave').onclick = leave;
    }
    function render() {
      $('pt-err').classList.add('hide');
      document.body.classList.toggle('watching', !!S.watch);
      $('pt-watch').classList.toggle('hide', !(S.watch && st));
      syncTime();
      if (!st) { show('pt-home'); $('pt-sub').textContent = cfg.sub || ''; return; }
      renderTop();
      if (st.phase === 'lobby') {
        show('pt-lobby');
        $('pt-sub').textContent = '방 ' + st.code + ' · 사람을 모으는 중';
        $('pt-code').textContent = st.code;
        $('pt-cnt').textContent = st.players.length + ' / ' + st.max + '명' + (st.players.length < 2 ? ' · 두 명은 있어야 시작해요' : '') + (st.limit ? ' · ⏱ 차례마다 ' + st.limit + '초' : '');
        const host = st.host === S.you;
        const canTeam = TEAM_OPTS.length > 1 || TEAM_OPTS[0] > 0;
        $('pt-teambox').classList.toggle('hide', !(canTeam && (host || st.teams)));
        $('pt-teamrow').classList.toggle('hide', !host);
        [...$('pt-teamrow').querySelectorAll('button[data-n]')].forEach((b) => b.classList.toggle('on', +b.dataset.n === (st.teams || 0)));
        if ($('pt-shuffle')) $('pt-shuffle').classList.toggle('hide', !st.teams);
        $('pt-teamhint').textContent = st.teams ? (host ? '사람을 누르면 다른 팀으로 옮겨요 · 차례는 팀을 번갈아 돌아요' : st.teams + '팀 팀전 — 팀은 방장이 정해요') : (host ? '팀전으로 하려면 팀 수를 골라요' : '');
        // 팀전이면 팀끼리 모아서 보여준다
        const seats = st.players.map((_, i) => i);
        if (st.teams) seats.sort((a, b) => st.players[a].team - st.players[b].team || a - b);
        $('pt-plist').innerHTML = seats.map((i) => { const p = st.players[i]; return `<div class="pl${host && st.teams ? ' tap' : ''}" data-i="${i}">${st.teams ? teamTag(p.team) : ''}<span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>${esc(p.name || '플레이어' + (i + 1))}${p.bot && !/🤖/.test(p.name) ? ' 🤖' : ''}<span class="tag">${i === st.host ? '방장' : p.me ? '나' : ''}</span></div>`; }).join('');
        if (host && st.teams) $('pt-plist').querySelectorAll('.pl').forEach((el) => { el.onclick = () => { const i = +el.dataset.i; P.act('setteam', { seat: i, team: (st.players[i].team + 1) % st.teams }); }; });
        $('pt-hostrow').classList.toggle('hide', !host); $('pt-start').classList.toggle('hide', !host);
        $('pt-start').disabled = st.players.length < 2;
        $('pt-wait').textContent = host ? '' : S.watch ? '아직 사람을 모으는 중이에요 — ' + jo(P.name(st.host), '이', '가') + ' 시작하면 바로 보여요' : jo(P.name(st.host), '이', '가') + ' 시작하면 바로 열려요 (이 화면을 켜두세요)';
        poll(); return;
      }
      if (st.stage === 'done') {
        show('pt-result');
        const w = (st.winners || []).map((i) => P.name(i));
        $('pt-sub').textContent = '방 ' + st.code + ' · ' + st.round + '판 끝';
        if (st.teams && st.team) {
          const tw = st.team.winners, myTeam = st.players[S.you] && st.players[S.you].team;
          const tn = tw.map((k) => TEAM_ICONS[k] + ' ' + TEAM_NAMES[k]);
          const aliveTeams = st.team.scores.filter((v) => v !== null).length;
          $('pt-winner').textContent = tw.length > 1 && tw.length === aliveTeams ? '🤝 비겼어요'
            : (tw.includes(myTeam) ? '🎉 ' : '') + (tn.length > 1 ? tn.join(' · ') + ' 공동 우승' : tn[0] + ' 우승') + (tw.includes(myTeam) ? ' — 우리 팀!' : '');
          $('pt-tres').innerHTML = st.team.rank.map((r) => `<div class="r" style="background:${TEAM_COLORS[r.i]}"><b>${r.rank}등</b>${TEAM_ICONS[r.i]} ${TEAM_NAMES[r.i]} <small>${st.team.members[r.i].map((i) => esc(P.name(i))).join(' · ')}</small><span class="sc">${esc(cfg.teamScore ? cfg.teamScore(st, r.i, P) : st.team.mode === 'any' ? (r.s ? (cfg.teamWinLabel || '승리') : '') : r.s)}</span></div>`).join('');
          $('pt-tres').classList.remove('hide');
        } else {
          $('pt-winner').textContent = (st.winners && st.winners.includes(S.you) ? '🎉 ' : '') + (w.length > 1 ? w.join(' · ') + ' 공동 우승' : w[0] + ' 우승');
          $('pt-tres').classList.add('hide');
        }
        $('pt-rank').innerHTML = (st.rank || []).map((r) => `<div class="r"><b>${r.rank}등</b><span class="dot" style="width:10px;height:10px;border-radius:50%;background:${COLORS[r.i % COLORS.length]}"></span>${esc(P.name(r.i))}${r.i === S.you ? ' (나)' : ''}${st.teams ? ' ' + teamTag(st.players[r.i].team) : ''}<span class="sc">${r.s}${esc(cfg.scoreUnit || '')}</span></div>`).join('');
        $('pt-final').innerHTML = cfg.final ? cfg.final(st, P) : '';
        $('pt-again').classList.toggle('hide', !!(S.watch || (st.players[S.you] && st.players[S.you].out)));
        $('pt-home2').textContent = S.watch ? '관전 그만하기' : '홈으로';
        poll(); return;
      }
      show('pt-game');
      $('pt-sub').textContent = '방 ' + st.code + ' · ' + st.round + '판';
      try { cfg.render(st, gameEl, P); } catch (e) { err('화면 오류: ' + (e.message || e)); console.error(e); }
      poll();
    }

    /* 버튼 */
    const nameNow = () => { S.name = $('pt-name').value.trim(); return S.name; };
    $('pt-limit').addEventListener('change', () => { try { localStorage.setItem('party:limit', $('pt-limit').value); } catch (e) {} });
    $('pt-create').onclick = () => act(async () => { nameNow(); adopt(await api('create', { name: S.name, uid: UID, max: +$('pt-max').value, limit: +$('pt-limit').value, bots: +$('pt-bots').value, teams: +$('pt-teams').value, ...(cfg.options ? cfg.options() : {}) })); });
    $('pt-solo').onclick = () => act(async () => { nameNow(); const bots = soloBots(); adopt(await api('create', { name: S.name, uid: UID, max: Math.max(bots + 1, +$('pt-max').value), bot: true, bots, limit: +$('pt-limit').value, teams: +$('pt-teams').value, ...(cfg.options ? cfg.options() : {}) })); });
    $('pt-join').onclick = () => act(async () => {
      const c = $('code').value.trim(); if (!/^\d{4}$/.test(c)) throw new Error('네 자리 숫자를 넣어주세요'); nameNow(); S.code = c;
      let d;
      try { d = await api('join', { code: c, name: S.name, uid: UID }); }
      catch (e) {                                                   // 이미 시작했거나 자리가 찼으면 관전을 권한다
        S.code = null;
        if (/이미 시작|다 찼/.test(e.message || '') && confirm(e.message + '. 대신 관전할까요?')) { await startWatch(c); return; }
        throw e;
      }
      adopt(d);
    });
    $('pt-watchbtn').onclick = () => act(async () => { const c = $('code').value.trim(); if (!/^\d{4}$/.test(c)) throw new Error('관전할 방의 네 자리 코드를 넣어주세요'); nameNow(); await startWatch(c); });
    ['pt-name', 'code'].forEach((id) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(id === 'code' ? 'pt-join' : 'pt-create').click(); }));
    $('pt-addbot').onclick = () => P.act('addbot'); $('pt-rmbot').onclick = () => P.act('removebot'); $('pt-start').onclick = () => P.act('start');
    $('pt-again').onclick = () => P.act('restart', { round: st.round });
    $('pt-home2').onclick = () => { forget(); render(); };
    function leave() {
      if (!st) return;
      if (S.watch) { forget(); render(); return; }
      if (st.phase === 'lobby') { if (st.host === S.you) { if (!confirm('방장이 나가면 이 방은 그대로 남아요(12시간 뒤 사라짐). 나갈까요?')) return; forget(); render(); return; } act(async () => adopt(await api('leave'))); return; }
      if (st.stage === 'done' || (st.players[S.you] && st.players[S.you].out)) { forget(); render(); return; }
      if (!confirm('기권하고 나갈까요? 남은 사람들끼리 계속 해요')) return;
      act(async () => { try { await api('resign'); } catch (e) {} forget(); render(); });
    }

    /* 시작 */
    (async function boot() {
      show('pt-home');
      const q = new URLSearchParams(location.search);
      const urlWatch = q.get('watch') === '1';
      const urlCode = q.get('code'), urlName = (q.get('name') || '').trim().slice(0, 8), urlBot = q.get('bot') === '1';
      const urlBots = Math.max(1, Math.min(CAP - 1, parseInt(q.get('bots'), 10) || 3));          // ?bot=1&bots=N — 탕비실에서 AI 수를 골라 옴 (기본 3)
      const urlMax = parseInt(q.get('max'), 10);                                                  // ?max=N — 탕비실 토너먼트가 2명 방으로 열 때 (최대 인원 프리필)
      if (urlMax >= 2 && urlMax <= CAP) $('pt-max').value = String(urlMax);
      const urlLimit = parseInt(q.get('limit'), 10);                                              // ?limit=N — 차례 시간 제한(초) 프리필
      if ([15, 30, 60, 90].includes(urlLimit)) $('pt-limit').value = String(urlLimit);
      else { try { const lv = localStorage.getItem('party:limit'); if (lv && [15, 30, 60, 90].includes(+lv)) $('pt-limit').value = lv; } catch (e) {} }
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(SAVE) || 'null'); } catch (e) {}
      if (saved && saved.name) { S.name = saved.name; $('pt-name').value = saved.name; }
      if (urlName && !$('pt-name').value) { S.name = urlName; $('pt-name').value = urlName; }
      if (saved && saved.code && saved.token && (!urlCode || urlCode === saved.code) && !urlBot) {
        S.code = saved.code; S.token = saved.token;
        try { adopt(await api('state')); return; } catch (e) { forget(); }
      }
      if (urlWatch && urlCode && /^\d{4}$/.test(urlCode)) {             // 관전 링크 — 내가 그 방 참가자면 위에서 이미 참가자로 돌아갔다
        $('code').value = urlCode;
        try { await startWatch(urlCode); return; } catch (e) { setUrl(null); render(); err(e.message || String(e)); return; }
      }
      if (urlBot) { history.replaceState(null, '', location.pathname); $('pt-bots').value = String(urlBots); paintSolo(); render(); $('pt-solo').click(); return; }
      if (urlCode && /^\d{4}$/.test(urlCode)) { $('code').value = urlCode; $('pt-sub').textContent = '초대받은 방 ' + urlCode + ' · 이름을 넣고 들어가요'; }
      render();
    })();
    window.__party = P;                      // 테스트·디버그용 핸들 (P.st 로 지금 상태)
    return P;
  }
  window.Party = { init, esc, jo, COLORS, TEAM_NAMES, TEAM_COLORS, TEAM_ICONS };
})();
