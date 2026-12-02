// 사무실 탭 화면: 픽셀 사무실 + 회의(분석) 재생 + 판정 카드 + 회의 콘솔 + 신호 결과 + 시세 띠
import { S, log, posOf, unit } from './state.js';
import { createOffice, STAFF } from './office.js';
import { meeting } from './analysis.js';
import { COINS, short, staffLines } from './strategy.js';
import { fmtPrice } from './chart.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = Object.fromEntries(STAFF.map((s) => [s.id, s]));
const TAGC = { LONG: 'long', SHORT: 'short', NEUTRAL: 'neu', HOLD: 'neu', RISKY: 'risky', SAFE: 'safe', APPROVE: 'ok' };

export function createOfficeView(root, { getSym, setSym, tfBars, history }) {
  root.innerHTML = `
    <div class="ofc-top">
      <div class="coin-row px-coins"></div>
      <button type="button" class="pbtn go" id="meet-btn">🔍 회의 시작</button>
    </div>
    <div id="office-root"></div>
    <section class="pcard verdict" id="verdict" hidden></section>
    <section class="pcard console">
      <div class="pc-h"><b>◆ 회의 콘솔 ◆</b>
        <span class="ptabs"><button type="button" class="on" data-f="all">전체</button><button type="button" data-f="talk">발언</button><button type="button" data-f="log">기록</button></span></div>
      <div class="meet-bar"><span id="meet-title">회의 전</span><i><b id="meet-prog"></b></i></div>
      <div class="con-list" id="con"></div>
    </section>
    <section class="pcard results">
      <div class="pc-h"><b>◆ 내 거래 결과 ◆</b><span class="pill" id="res-n"></span></div>
      <div class="stat4" id="stats"></div>
      <div id="res"></div>
    </section>
    <div class="tape"><div class="tape-in" id="tape"></div></div>`;

  const office = createOffice(root.querySelector('#office-root'));
  const con = root.querySelector('#con');
  const meetBtn = root.querySelector('#meet-btn');
  let filter = 'all';
  let feed = [];          // 회의 발언 {t, id, tag, text, section}
  let running = false;
  const lastMeeting = {};

  root.querySelector('.ptabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    filter = b.dataset.f;
    root.querySelectorAll('.ptabs button').forEach((x) => x.classList.toggle('on', x === b));
    renderConsole();
  });
  root.querySelector('.px-coins').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sym]');
    if (!b || running) return;
    setSym(b.dataset.sym);
    render();
  });
  meetBtn.addEventListener('click', () => runMeeting());

  function renderCoins() {
    root.querySelector('.px-coins').innerHTML = COINS.map((c) => `<button type="button" class="pchip ${c === getSym() ? 'on' : ''}" data-sym="${c}">${short(c)}${posOf(c) ? '•' : ''}</button>`).join('');
  }

  function renderConsole() {
    const items = [];
    if (filter !== 'log') feed.forEach((f) => items.push(f));
    if (filter !== 'talk') S.logs.slice(0, 20).forEach((l) => items.push({ t: l.t, log: true, kind: l.kind, text: l.text }));
    items.sort((a, b) => a.t - b.t);
    con.innerHTML = '';
    if (!items.length) { con.innerHTML = '<p class="dim small">회의 시작을 누르면 직원들이 차례로 의견을 말해요.</p>'; return; }
    items.slice(-40).forEach((f) => {
      const d = document.createElement('div');
      if (f.section) {
        const s = document.createElement('div');
        s.className = 'con-sec';
        s.textContent = `── ${f.section} ──`;
        con.appendChild(s);
      }
      if (f.log) {
        d.className = `con-row lg k-${f.kind}`;
        d.innerHTML = '<small></small><span></span>';
        d.querySelector('small').textContent = new Date(f.t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
        d.querySelector('span').textContent = f.text;
      } else {
        const s = byId[f.id];
        d.className = 'con-row';
        d.innerHTML = `<span class="ctag t-${TAGC[f.tag] || 'neu'}"></span><b class="cwho"></b><p></p>`;
        d.querySelector('.ctag').textContent = f.tag;
        d.querySelector('.cwho').textContent = `${s.name} · ${s.role}`;
        d.querySelector('.cwho').style.color = s.hair || '#f0a54a';
        d.querySelector('p').textContent = f.text;
      }
      con.appendChild(d);
    });
    con.scrollTop = con.scrollHeight;
  }

  function renderVerdict(m) {
    const el = root.querySelector('#verdict');
    if (!m) { el.hidden = true; return; }
    el.hidden = false;
    const p = m.plan;
    el.className = `pcard verdict v-${m.final}`;
    el.innerHTML = `<div class="v-head"><span class="v-side">${m.final === 'flat' ? '관망' : m.final.toUpperCase()}</span>
      <span class="v-sum"></span><small class="dim"></small></div>
      <div class="v-grid"><div><small>진입</small>${p ? fmtPrice(p.entry) : '—'}</div><div class="sl"><small>손절</small>${p ? fmtPrice(p.sl) : '—'}</div><div class="tp"><small>목표</small>${p ? fmtPrice(p.tp) : '—'}</div></div>`;
    el.querySelector('.v-sum').textContent = `${short(m.sym)} · ${m.summary}`;
    el.querySelector('small.dim').textContent = `확신도 ${m.conf}% · ${new Date(m.at + 300000).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })} 기준`;
  }

  let resAt = 0;
  async function renderResults() {
    resAt = Date.now();
    const box = root.querySelector('#res');
    const statsEl = root.querySelector('#stats');
    const paperMode = S.mode === 'paper';
    root.querySelector('#res-n').textContent = paperMode ? '모의' : '실전';
    let data;
    try { data = await history(); } catch { box.innerHTML = '<p class="dim small">거래 내역을 못 불러왔어요.</p>'; return; }
    const { list, base, stats } = data;
    const st = stats(list, base);
    const u = unit();
    statsEl.innerHTML = `<div><small>거래 횟수</small><b>${st.n}회</b></div>
      <div><small>승률</small><b>${st.n ? `${st.rate.toFixed(0)}%` : '-'}</b><em>${st.wins}승 ${st.losses}패</em></div>
      <div><small>누적 손익</small><b class="${st.pnl >= 0 ? 'up' : 'down'}">${st.pnl >= 0 ? '+' : ''}${st.pnl.toFixed(2)}</b><em>${u}</em></div>
      <div><small>수익률</small><b class="${st.ret >= 0 ? 'up' : 'down'}">${st.ret >= 0 ? '+' : ''}${st.ret.toFixed(2)}%</b><em>${paperMode ? '시작 금액 대비' : '기록 시작 대비'}</em></div>`;
    if (!list.length) { box.innerHTML = `<p class="dim small">아직 끝난 거래가 없어요. ${paperMode ? '모의 투자로' : '실전에서'} 거래가 끝나면 여기에 쌓여요.</p>`; return; }
    box.innerHTML = list.slice(0, 15).map((r) => {
      const d = new Date(r.at);
      const tm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return `<div class="res-row"><span class="dim">${tm}</span><b class="${r.side === 'long' ? 'up' : 'down'}">${short(r.symbol)} ${r.side === 'long' ? '롱' : '숏'} ${r.lev}배${r.reason ? ` <i class="dim">${esc(r.reason)}</i>` : ''}</b><span class="${r.pnl >= 0 ? 'up' : 'down'}">${r.roe >= 0 ? '+' : ''}${r.roe.toFixed(1)}% · ${r.pnl >= 0 ? '+' : ''}${r.pnl.toFixed(2)}</span></div>`;
    }).join('') + `<p class="dim small">% = 증거금 대비 · 금액 단위 ${u} · 수수료 포함</p>`;
  }

  function renderTape() {
    const items = COINS.map((c) => {
      const t = S.tickers[c] || {};
      if (!t.last) return '';
      return `<span><b>${short(c)}</b> ${fmtPrice(t.last)} <i class="${(t.pct || 0) >= 0 ? 'up' : 'down'}">${(t.pct || 0) >= 0 ? '+' : ''}${(t.pct || 0).toFixed(2)}%</i></span>`;
    }).join('');
    const el = root.querySelector('#tape');
    if (el.dataset.v !== items) { el.dataset.v = items; el.innerHTML = items + items; }
  }

  function updateLive() {
    const sym = getSym();
    const a = S.analysis[sym];
    const t = S.tickers[sym] || {};
    const p = posOf(sym);
    office.update({
      weatherTier: a ? a.weather.tier : 'cloudy',
      board: { text: `${short(sym)} ${t.last ? fmtPrice(t.last) : '…'} ${t.pct !== undefined ? `${t.pct >= 0 ? '▲' : '▼'}${Math.abs(t.pct).toFixed(2)}%` : ''}`, up: (t.pct || 0) >= 0 },
      running: S.run && S.run.on,
      live: { text: running ? '회의 진행 중' : S.run && S.run.on ? `오토 ${S.run.count}/${S.run.maxTrades}회` : '분석 대기', on: running || (S.run && S.run.on) },
      mood: a ? { chart: a.rsi < 35 ? 1 : a.rsi > 65 ? -1 : 0, trend: a.trend === 'up' ? 1 : -1, volume: 0, aggr: 1, safe: a.weather.tier === 'storm' ? -1 : 0, chief: p ? (p.upl >= 0 ? 1 : -1) : 0 } : null,
    });
    renderTape();
  }

  // 회의 없을 때 가끔 한마디
  let idleIdx = 0;
  setInterval(() => {
    if (running || root.closest('[hidden]')) return;
    const sym = getSym();
    const L = staffLines(sym, S.analysis[sym]);
    const p = posOf(sym);
    const pool = [
      ['chart', L.chart], ['trend', L.trend], ['safe', L.risk],
      ['chief', p ? `${short(sym)} ${p.side === 'long' ? '롱' : '숏'} 보유 중 · ${p.upl >= 0 ? '+' : ''}${p.upl.toFixed(2)} ${unit()}` : (S.run && S.run.on ? '오토 모드로 신호 감시 중' : '회의 시작을 누르면 판정할게요')],
      ['boss', lastMeeting[sym] ? `마지막 판정: ${lastMeeting[sym].summary}` : '오늘도 시장을 지켜보는 중이다냥…'],
    ];
    if (L.signal) pool.unshift(['chief', L.signal]);
    const [id, text] = pool[idleIdx % pool.length];
    idleIdx += 1;
    if (text) office.say(id, text, 4500);
  }, 5000);

  async function runMeeting(silent = false) {
    if (running) return lastMeeting[getSym()];
    const sym = getSym();
    running = true;
    meetBtn.disabled = true;
    meetBtn.textContent = '회의 중…';
    updateLive();
    let m = null;
    try {
      const [b15, b60] = await Promise.all([tfBars(sym, '15'), tfBars(sym, '60')]);
      m = meeting(sym, { b5: S.bars[sym], b15, b60 }, S.settings.auto);
    } catch { m = null; }
    if (!m) {
      office.say('chief', '데이터가 아직 부족해요. 잠시 뒤 다시!', 4000);
      running = false; meetBtn.disabled = false; meetBtn.textContent = '🔍 회의 시작';
      return null;
    }
    const title = root.querySelector('#meet-title');
    const prog = root.querySelector('#meet-prog');
    title.textContent = `${short(sym)} 회의 0/${m.steps.length}`;
    office.clearBubbles();
    const ids = m.steps.map((s) => s.id);
    office.setFocus(ids);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const gap = silent ? 0 : 1700;
    for (let i = 0; i < m.steps.length; i += 1) {
      const st = m.steps[i];
      office.setFocus([st.id]);
      office.setSpeaking(st.id);
      office.say(st.id, st.text.length > 46 ? `${st.text.slice(0, 44)}…` : st.text, silent ? 3000 : 0);
      feed.push({ t: Date.now() + i, ...st });
      if (feed.length > 60) feed.splice(0, feed.length - 60);
      title.textContent = `${short(sym)} 회의 ${i + 1}/${m.steps.length}`;
      prog.style.width = `${((i + 1) / m.steps.length) * 100}%`;
      renderConsole();
      await wait(gap);
      if (!silent) office.clearBubbles();
    }
    office.setSpeaking(null);
    office.setFocus(null);
    office.say('boss', `최종 판정: ${m.final === 'flat' ? '관망' : m.final.toUpperCase()}`, 6000);
    if (!silent) office.showStamp(m.final);
    lastMeeting[sym] = m;
    renderVerdict(m);
    log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
    running = false;
    meetBtn.disabled = false;
    meetBtn.textContent = '🔍 회의 시작';
    updateLive();
    return m;
  }

  function render() {
    renderCoins();
    renderVerdict(lastMeeting[getSym()] || null);
    renderConsole();
    renderResults();
    updateLive();
  }

  return {
    render,
    update(what) {
      if (what === 'ticker' || what === 'account' || what === 'run') updateLive();
      if (what === 'bars') updateLive();
      if (what === 'log') { renderConsole(); if (S.logs[0] && ['close', 'sl', 'err'].includes(S.logs[0].kind)) renderResults(); }
      if (what === 'account') { renderCoins(); if (Date.now() - resAt > 30000) renderResults(); }
      if (what === 'mode') { renderCoins(); renderResults(); updateLive(); }
    },
    runMeeting,
    lastMeeting: (sym) => lastMeeting[sym],
  };
}
