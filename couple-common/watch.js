/* 관전 + 차례 시간 제한 — 2인용 게임 페이지가 같이 쓴다 (서버 쪽은 netlify/lib/room-kit.mjs).
 *   Watch.mount({ start(code), limit })   홈에 '👀 관전하기' 버튼(과 limit 이 true 면 '차례 시간 제한' 고르기)을 붙인다
 *   Watch.on                              지금 관전 중인지 — 페이지가 켜고 끈다
 *   Watch.body(body)                      api 요청 본문 — 관전 중이면 { action:'watch', code } 로 바꾼다 (토큰 없이 읽기만)
 *   Watch.limit()                         방 만들 때 보낼 시간 제한(초, 0 = 없음)
 *   Watch.sync(st, nameOf)                받은 상태로 관전 띠 · 남은 시간 띠 · '시간 초과' 알림을 맞춘다
 *   Watch.msg(html|null)                  관전 중 '기다리는 중' 같은 안내 카드
 * 관전 화면은 0번 자리(방 만든 사람)에서 본 모습이고 비밀은 서버가 빼고 보낸다. 관전 중엔 이 폰에 아무것도 저장하지 않는다.
 * 링크: ?watch=1&code=1234 (관전) · ?limit=30 (시간 제한 미리 고르기) */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LIMITS = [15, 30, 60, 90], KEY = 'couple:limit';
  const CSS = `
  .wt-bar{border-radius:12px;padding:8px 12px;margin:0 0 10px;font-weight:800;font-size:13px;background:#1c2430;color:#ffd166;text-align:center}
  .wt-time{position:relative;overflow:hidden;border-radius:12px;padding:7px 12px;margin:0 0 10px;font-weight:800;font-size:13px;background:#eef1f5;color:#39424e;text-align:center}
  .wt-time span{position:relative;z-index:1}
  .wt-time i{position:absolute;left:0;top:0;bottom:0;background:#cfe3ff;transition:width .25s linear}
  .wt-time.mine i{background:#ffe08a}
  .wt-time.hot{color:#c0392b}.wt-time.hot i{background:#ffc9c2}
  #wt-msg{text-align:center;font-weight:700;line-height:1.7}
  #wt-limit{width:100%;font:inherit;font-weight:700;padding:11px 12px;border-radius:12px;border:2px solid rgba(0,0,0,.12);background:#fff;color:#333}
  .wt-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#1c2430;color:#fff;padding:10px 16px;border-radius:999px;font-weight:700;font-size:13px;z-index:50;max-width:90vw;text-align:center}
  .wt-hide{display:none!important}`;
  let end = 0, tick = null, lastAuto = 0, cur = null, names = null, toastT = null;
  const W = {
    on: false, esc,
    mount(cfg) {
      document.head.insertAdjacentHTML('beforeend', '<style>' + CSS + '</style>');
      $('err').insertAdjacentHTML('afterend', '<div id="wt-bar" class="wt-bar wt-hide">👀 관전 중 — 구경만 할 수 있어요</div><div id="wt-time" class="wt-time wt-hide"><span></span><i></i></div><section id="wt-msg" class="card wt-hide"></section>');
      $('b-join').insertAdjacentHTML('afterend', '<div style="height:8px"></div><button class="ghost" id="b-watch" type="button">👀 관전하기</button>');
      $('b-watch').onclick = () => {
        const c = $('code').value.trim();
        if (!/^\d{4}$/.test(c)) { W.toast('관전할 방의 네 자리 코드를 넣어주세요'); $('code').focus(); return; }
        cfg.start(c);
      };
      if (cfg.limit) {
        $('b-create').insertAdjacentHTML('beforebegin', '<h2 style="margin:16px 0 8px">차례 시간 제한</h2><select id="wt-limit"><option value="0">없음</option>'
          + LIMITS.map((n) => '<option value="' + n + '">' + n + '초 (넘기면 AI가 대신 둬요)</option>').join('') + '</select><div style="height:12px"></div>');
        const q = parseInt(new URLSearchParams(location.search).get('limit'), 10);
        let v = 0;
        if (LIMITS.includes(q)) v = q; else { try { const s = +localStorage.getItem(KEY); if (LIMITS.includes(s)) v = s; } catch (e) {} }
        $('wt-limit').value = String(v);
        $('wt-limit').addEventListener('change', () => { try { localStorage.setItem(KEY, $('wt-limit').value); } catch (e) {} });
      }
    },
    limit() { const e = $('wt-limit'); return e ? +e.value || 0 : 0; },
    body(b) { return W.on ? { action: 'watch', code: b.code } : b; },
    msg(html) { const m = $('wt-msg'); if (!m) return; m.classList.toggle('wt-hide', !html); if (html) m.innerHTML = html; },
    toast(text) {
      let t = document.querySelector('.wt-toast');
      if (!t) { t = document.createElement('div'); t.className = 'wt-toast'; document.body.appendChild(t); }
      t.textContent = text; clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 2800);
    },
    paint() {
      const bar = $('wt-time'); if (!bar) return;
      const on = !!(cur && cur.limit && cur.phase === 'play' && Number.isInteger(cur.turn) && end);
      bar.classList.toggle('wt-hide', !on);
      if (!on) { clearInterval(tick); tick = null; return; }
      const left = Math.max(0, end - Date.now()), mine = !W.on && cur.turn === cur.you;
      bar.firstChild.textContent = '⏱ ' + (mine ? '내 차례' : names(cur.turn) + ' 차례') + ' · ' + (left ? Math.ceil(left / 1000) + '초' : '시간 초과 — AI가 대신 둬요');
      bar.lastChild.style.width = Math.min(100, left / (cur.limit * 10)) + '%';
      bar.classList.toggle('hot', left <= 5000); bar.classList.toggle('mine', mine);
      if (!tick) tick = setInterval(W.paint, 250);
    },
    sync(st, nameOf) {
      cur = st; names = nameOf || ((i) => '플레이어' + (i + 1));
      const bar = $('wt-bar'); if (!bar) return;
      bar.classList.toggle('wt-hide', !(W.on && st));
      if (!(W.on && st)) W.msg(null);
      const lv = $('b-leave'); if (lv) lv.textContent = W.on ? '관전 그만하기' : '방 나가기';
      end = st && typeof st.timeLeft === 'number' ? Date.now() + st.timeLeft : 0;
      if (st && st.auto && st.auto.at !== lastAuto) {
        if (Date.now() - st.auto.at < 8000) W.toast('⏰ 시간 초과 — ' + names(st.auto.seat) + ' 대신 AI가 뒀어요');
        lastAuto = st.auto.at;
      }
      W.paint();
    },
  };
  window.Watch = W;
})();
