// 사무실 탭 화면: 픽셀 사무실 + 회의(분석) 재생 + 판정 카드 + 회의 콘솔 + 신호 결과 + 시세 띠
import { S, log, posOf, unit, livePnl, saveMeet } from './state.js';
import * as sfx from './sfx.js';
import { createOffice, STAFF, TEAMS, portrait } from './office.js';
import { meeting } from './analysis.js';
import { COINS, short, staffLines } from './strategy.js';
import { fmtPrice } from './chart.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = Object.fromEntries(STAFF.map((s) => [s.id, s]));
const TAGC = { LONG: 'long', SHORT: 'short', NEUTRAL: 'neu', HOLD: 'neu', RISKY: 'risky', SAFE: 'safe', APPROVE: 'ok', BULL: 'long', BEAR: 'short', OK: 'safe', WARN: 'risky' };

export function createOfficeView(root, { getSym, setSym, meetingData, history, onVerdict }) {
  root.innerHTML = `
    <div class="ofc-top">
      <div class="coin-row px-coins"></div>
      <div class="ofc-btns"><button type="button" class="pbtn ghost" id="guide-btn">📄 가이드</button><button type="button" class="pbtn go" id="meet-btn">🔍 회의 시작</button></div>
    </div>
    <div id="office-root"></div>
    <section class="vboard" id="verdict"></section>
    <section class="posbar" id="posbar" hidden></section>
    <section class="pcard console">
      <div class="pc-h"><b>◆ 회의 콘솔 ◆</b>
        <span class="ptabs"><button type="button" class="on" data-f="all">전체</button><button type="button" data-f="talk">발언</button><button type="button" data-f="log">기록</button></span></div>
      <div class="meet-bar"><span id="meet-title">회의 전</span><i><b id="meet-prog"></b></i></div>
      <div class="con-list" id="con"></div>
    </section>
    <section class="pcard results">
      <div class="pc-h"><b>◆ 내 거래 결과 ◆</b><span class="pill" id="res-n"></span></div>
      <div class="ptabs srctabs" id="srctabs" hidden><button type="button" class="on" data-rs="all">전체</button><button type="button" data-rs="rule">규칙</button><button type="button" data-rs="office">회의</button><button type="button" data-rs="manual">수동</button></div>
      <div class="stat3" id="stats"></div>
      <div class="winbar" id="winbar"></div>
      <div id="res"></div>
    </section>
    <div class="tape"><div class="tape-in" id="tape"></div></div>`;

  const office = createOffice(root.querySelector('#office-root'));
  const con = root.querySelector('#con');
  const meetBtn = root.querySelector('#meet-btn');
  let filter = 'all';
  let feed = [];          // 회의 발언 {t, id, tag, text, section}
  let running = false;
  queueMicrotask(() => { feedFromMeets(); });
  const lastMeeting = new Proxy({}, { get: (_, k) => S.meets[k], set: () => true }); // 회의 결과는 S.meets(저장·기기 연동)
  // 저장된 회의 결과로 콘솔 발언 다시 채움
  function feedFromMeets() {
    if (running) return;
    feed = [];
    Object.values(S.meets).sort((a, b) => (a.decidedAt || 0) - (b.decidedAt || 0)).forEach((m) => (m.steps || []).forEach((st, i) => feed.push({ t: (m.decidedAt || 0) - m.steps.length + i, ...st })));
    if (feed.length > 60) feed.splice(0, feed.length - 60);
  }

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
    const side = m ? m.final : null;
    const p = m && m.plan;
    const pc = (v) => (p ? `${((v / p.entry - 1) * 100) >= 0 ? '+' : ''}${((v / p.entry - 1) * 100).toFixed(2)}%` : '');
    el.innerHTML = `
      <div class="vb-top"><canvas class="pix" data-p="chief"></canvas>
        <div><b class="vb-who">캡틴 · 최종 판정</b><p class="vb-say"></p></div></div>
      <div class="vb-row v-${side || 'none'}">
        <div class="vb-side"><b>${side ? (side === 'flat' ? '관망' : side.toUpperCase()) : '대기'}</b>${m && m.conf ? `<small>확신 ${m.conf}%</small>` : ''}</div>
        <div class="vb-cell"><small>진입</small><b>${p ? fmtPrice(p.entry) : '—'}</b></div>
        <div class="vb-cell sl"><small>손절 <i>${p ? pc(p.sl) : ''}</i></small><b>${p ? fmtPrice(p.sl) : '—'}</b></div>
        <div class="vb-cell tp"><small>목표 <i>${p ? pc(p.tp) : ''}</i></small><b>${p ? fmtPrice(p.tp) : '—'}</b></div>
      </div>`;
    el.querySelector('.vb-say').textContent = m ? `${m.summary}` : `${short(getSym())} 회의 전이에요. 회의 시작을 누르면 13명이 차례로 판단해요.`;
    portrait(el.querySelector('canvas'), 'chief');
  }

  // 가이드(팀 소개)
  const GUIDE = [
    { title: '바이트데스크 사무실', body: '로봇이 아닌 13명의 픽셀 직원이 실제 바이비트 시세를 보고 회의를 해요. 회의 시작을 누르면 분석실 → 리서치룸 토론 → 스캘핑 데스크 → 리스크 위원회 → 트레이딩 룸 순서로 말하고, 마지막에 판정 도장을 찍어요.' },
    ...TEAMS.map((t) => ({ title: t.name, team: t.id })),
    { title: '판정 보드', board: true, body: '방향(LONG / SHORT / 관망)·확신도·진입·손절·목표와 한 줄 요약이 사무실 아래 판정 칸에 나와요. 퍼센트는 진입가 대비예요.' },
    { title: '모의 투자와 오토 모드', body: '위쪽 모의/실전 스위치로 바꿔요. 모의는 키 없이 실제 시세로 연습해요. 오토 모드 설정에서 진입 신호를 "사무실 회의 판정"으로 고르면 5분봉마다 회의를 열어 승인된 판정대로 진입해요. 이 앱은 투자 조언이 아니에요.' },
  ];
  let gi = 0;
  const modal = document.createElement('div');
  modal.className = 'gmodal';
  modal.hidden = true;
  root.appendChild(modal);
  function renderGuide() {
    const g = GUIDE[gi];
    const members = g.team ? STAFF.filter((s) => s.team === g.team) : [];
    modal.innerHTML = `<div class="gcard"><small class="gnum">${gi + 1} / ${GUIDE.length}</small><h3></h3>
      ${g.body ? '<p class="gbody"></p>' : ''}
      ${g.board ? '<div class="vb-row v-short mini"><div class="vb-side"><b>SHORT</b><small>확신 65%</small></div><div class="vb-cell"><small>진입</small><b>60,120</b></div><div class="vb-cell sl"><small>손절 <i>+0.55%</i></small><b>60,451</b></div><div class="vb-cell tp"><small>목표 <i>-0.55%</i></small><b>59,789</b></div></div><p class="dim small">판정 칸 예시</p>' : ''}
      ${members.map((s) => `<div class="gm"><canvas class="pix" data-p="${s.id}"></canvas><div><b>${s.name} · ${s.role}</b><p>${s.desc}</p></div></div>`).join('')}
      <div class="gbtns"><button type="button" class="pbtn ghost" data-g="skip">닫기</button><span></span>
      <button type="button" class="pbtn ghost" data-g="prev" ${gi === 0 ? 'disabled' : ''}>이전</button>
      <button type="button" class="pbtn ok" data-g="next">${gi === GUIDE.length - 1 ? '시작하기' : '다음 ▶'}</button></div></div>`;
    modal.querySelector('h3').textContent = g.title;
    if (g.body) modal.querySelector('.gbody').textContent = g.body;
    modal.querySelectorAll('canvas[data-p]').forEach((c) => portrait(c, c.dataset.p));
  }
  modal.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    if (b.dataset.g === 'prev') gi = Math.max(0, gi - 1);
    else if (b.dataset.g === 'next' && gi < GUIDE.length - 1) gi += 1;
    else { modal.hidden = true; try { localStorage.setItem('guideSeen', '1'); } catch { /* 무시 */ } return; }
    renderGuide();
  });
  root.querySelector('#guide-btn').addEventListener('click', () => { gi = 0; renderGuide(); modal.hidden = false; });
  let seen = false;
  try { seen = localStorage.getItem('guideSeen') === '1'; } catch { seen = true; }
  if (!seen) { gi = 0; renderGuide(); modal.hidden = false; }

  let resAt = 0;
  let resSrc = 'all';
  root.querySelector('#srctabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rs]');
    if (!b) return;
    resSrc = b.dataset.rs;
    root.querySelectorAll('[data-rs]').forEach((x) => x.classList.toggle('on', x === b));
    renderResults();
  });
  const SRC_LABEL = { rule: '규칙', office: '회의', manual: '수동' };
  async function renderResults() {
    resAt = Date.now();
    const box = root.querySelector('#res');
    const statsEl = root.querySelector('#stats');
    const paperMode = S.mode === 'paper';
    root.querySelector('#res-n').textContent = paperMode ? '모의' : '실전';
    let data;
    try { data = await history(); } catch { box.innerHTML = '<p class="dim small">거래 내역을 못 불러왔어요.</p>'; return; }
    const { base, stats } = data;
    const all = data.list;
    const srcs = new Set(all.map((x) => x.src));
    const tabs = root.querySelector('#srctabs');
    tabs.hidden = srcs.size < 2 && (S.settings.auto.source || 'rule') !== 'both';
    if (tabs.hidden) resSrc = 'all';
    const list = resSrc === 'all' ? all : all.filter((x) => x.src === resSrc);
    const agg = data.agg ? (data.agg[resSrc] || { n: 0, wins: 0, pnl: 0 }) : null;
    const st = stats(list, base, agg);
    const u = unit();
    const money2 = (v) => `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}`;
    statsEl.innerHTML = `<div><small>거래 횟수</small><b>${st.n}회</b></div>
      <div><small>누적 손익</small><b class="${st.pnl >= 0 ? 'up' : 'down'}">${st.n ? money2(st.pnl) : '-'}</b><em>${u}</em></div>
      <div><small>누적 수익률</small><b class="${st.ret >= 0 ? 'up' : 'down'}">${st.n ? `${st.ret >= 0 ? '+' : ''}${st.ret.toFixed(2)}%` : '-'}</b><em>${paperMode ? '시작 금액 대비' : '넣은 증거금 대비'}</em></div>`;
    const wb = root.querySelector('#winbar');
    wb.innerHTML = st.n ? `<div class="wb-text"><b>승률 ${st.rate.toFixed(0)}%</b><span><i class="up">${st.wins}승</i> <i class="down">${st.losses}패</i></span></div>
      <div class="wb-bar"><span class="wb-win"></span></div>` : '';
    if (st.n) wb.querySelector('.wb-win').style.width = `${st.rate}%`;
    // 확신도별 승률(회의 진입 기록이 있는 거래만) — 진입 기준을 정할 근거
    const withConf = list.filter((x) => x.conf);
    if (withConf.length >= 3) {
      const B = [[0, 65, '65% 미만'], [65, 75, '65~74%'], [75, 101, '75% 이상']].map(([lo, hi, label]) => {
        const g = withConf.filter((x) => x.conf >= lo && x.conf < hi);
        const w = g.filter((x) => x.pnl > 0).length;
        return g.length ? `<span>${label} <b class="${w / g.length >= 0.5 ? 'up' : 'down'}">${g.length}전 ${w}승(${Math.round((w / g.length) * 100)}%)</b></span>` : '';
      }).filter(Boolean);
      wb.insertAdjacentHTML('beforeend', `<p class="conf-rate small"><span class="dim">회의 확신도별</span> ${B.join(' · ')}</p>`);
    }
    if (!list.length && all.length) { box.innerHTML = `<p class="dim small">${SRC_LABEL[resSrc]}로 끝난 거래가 아직 없어요.</p>`; return; }
    if (!list.length) { box.innerHTML = `<p class="dim small">아직 끝난 거래가 없어요. ${paperMode ? '모의 투자로' : '실전에서'} 거래가 끝나면 여기에 쌓여요.</p>`; return; }
    const SHOW = 300;
    box.innerHTML = `<div class="res-head"><span>#</span><span>코인</span><span>손익</span><span>수익률</span></div><div class="res-scroll">` + list.slice(0, SHOW).map((r, i) => {
      const d = new Date(r.at);
      const tm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const cls = r.pnl >= 0 ? 'up' : 'down';
      return `<div class="res-row4"><b class="rn">${(agg ? st.n : list.length) - i}</b>
        <span class="rc"><b class="${r.side === 'long' ? 'up' : 'down'}">${tabs.hidden ? '' : `<i class="srcb s-${r.src}">${SRC_LABEL[r.src] || ''}</i>`}${short(r.symbol)} ${r.side === 'long' ? '롱' : '숏'}</b><small>${r.lev}배 · ${tm}${r.conf ? ` · 확신 ${r.conf}%` : ''}${r.reason ? ` · ${esc(r.reason)}` : ''}</small></span>
        <b class="${cls}">${money2(r.pnl)}</b><b class="${cls}">${r.roe >= 0 ? '+' : ''}${r.roe.toFixed(1)}%</b></div>`;
    }).join('') + `</div><p class="dim small">${st.n > Math.min(list.length, SHOW) ? `최근 ${Math.min(list.length, SHOW)}건만 보여요(합계는 전체 ${st.n}건 기준) · ` : ''}# = 전체 중 몇 번째 거래 · 손익 단위 ${u} · 수익률 = 증거금 대비 · 수수료 포함</p>`;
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

  // 보유 포지션 실시간 수익률
  function renderPosbar() {
    const el = root.querySelector('#posbar');
    const ps = S.positions;
    if (!ps.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    // 숫자 길이가 바뀌어도 줄이 바뀌지 않게: 칸 너비 고정 · 줄바꿈 없음 · 단위는 머리글로
    el.innerHTML = `<div class="pb-h">◆ 보유 포지션 ${S.mode === 'paper' ? '(모의)' : '(실전)'} ◆<span>손익 단위 USDT</span></div>` + ps.map((p) => {
      const lp = livePnl(p);
      return `<button type="button" class="pb-row" data-sym="${p.symbol}"><span class="pb-s ${p.side}">${short(p.symbol)} ${p.side === 'long' ? '롱' : '숏'} ${p.lev}배</span>
        <b class="${lp.roe >= 0 ? 'up' : 'down'}">${lp.roe >= 0 ? '+' : ''}${lp.roe.toFixed(2)}%</b>
        <span class="pb-u ${lp.upl >= 0 ? 'up' : 'down'}">${lp.upl >= 0 ? '+' : ''}${lp.upl.toFixed(2)}</span></button>`;
    }).join('');
  }
  root.querySelector('#posbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sym]');
    if (b && !running) { setSym(b.dataset.sym); render(); }
  });

  function updateLive() {
    renderPosbar();
    const sym = getSym();
    const a = S.analysis[sym];
    const t = S.tickers[sym] || {};
    const p = posOf(sym);
    office.update({
      weatherTier: a ? a.weather.tier : 'cloudy',
      board: { text: `${short(sym)} ${t.last ? fmtPrice(t.last) : '…'} ${t.pct !== undefined ? `${t.pct >= 0 ? '▲' : '▼'}${Math.abs(t.pct).toFixed(2)}%` : ''}`, up: (t.pct || 0) >= 0 },
      running: S.run && S.run.on,
      live: { text: running ? '회의 진행 중' : S.run && S.run.on ? (() => { const o = Object.keys(S.run.trades || {}).length; return `오토 ${S.run.count + o}/${S.run.maxTrades}회${o ? ` · 진행 ${o}` : ''}`; })() : '분석 대기', on: running || (S.run && S.run.on) },
      mood: a ? { tech: a.rsi < 35 ? 1 : a.rsi > 65 ? -1 : 0, bull: 1, bear: -1, scalp: a.trend === 'up' ? 1 : -1, aggr: 1, safe: a.weather.tier === 'storm' ? -1 : 0, chief: p ? (p.upl >= 0 ? 1 : -1) : 0 } : null,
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
      ['tech', L.chart], ['scalp', L.trend], ['safe', L.risk],
      ['chief', p ? `${short(sym)} ${p.side === 'long' ? '롱' : '숏'} 보유 중 · ${p.upl >= 0 ? '+' : ''}${p.upl.toFixed(2)} ${unit()}` : (S.run && S.run.on ? '오토 모드로 신호 감시 중' : '회의 시작을 누르면 판정할게요')],
      ['pm', lastMeeting[sym] ? `마지막 판정: ${lastMeeting[sym].summary}` : '오늘도 시장을 지켜보는 중이다냥…'],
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
    if (!silent) sfx.play('meetStart');
    updateLive();
    let m = null;
    try {
      m = meeting(sym, await meetingData(sym), S.settings.auto);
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
    const gap = silent ? 0 : 1500;
    for (let i = 0; i < m.steps.length; i += 1) {
      const st = m.steps[i];
      office.setFocus([st.id]);
      office.setSpeaking(st.id);
      office.say(st.id, st.text.length > 46 ? `${st.text.slice(0, 44)}…` : st.text, silent ? 3000 : 0);
      if (!silent) sfx.play('talk', st.id);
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
    office.say('chief', `최종 판정: ${m.final === 'flat' ? '관망' : m.final.toUpperCase()}`, 6000);
    if (!silent) { office.showStamp(m.final); sfx.play(m.final === 'long' ? 'long' : m.final === 'short' ? 'short' : 'flat'); }
    await saveMeet(m);
    renderVerdict(m);
    log('signal', sym, `[회의] ${short(sym)} ${m.summary} (확신도 ${m.conf}%)`);
    if (onVerdict) { try { await onVerdict(m); } catch { /* 진입 실패는 onVerdict가 알림 */ } }
    running = false;
    meetBtn.disabled = false;
    meetBtn.textContent = '🔍 회의 시작';
    updateLive();
    return m;
  }

  function render() {
    feedFromMeets();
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
      if (what === 'meets' && !running) { feedFromMeets(); renderVerdict(lastMeeting[getSym()] || null); renderConsole(); }
    },
    runMeeting,
    lastMeeting: (sym) => lastMeeting[sym],
  };
}
