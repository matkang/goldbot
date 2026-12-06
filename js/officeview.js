// 사무실 탭 화면: 픽셀 사무실 + 회의(분석) 재생 + 판정 카드 + 회의 콘솔 + 신호 결과 + 시세 띠
import { S, log, posOf, unit, livePnl, saveMeet } from './state.js';
import * as sfx from './sfx.js';
import * as store from './store.js';
import { createOffice, STAFF, TEAMS, portrait } from './office.js';
import { meeting, newsTone, NEWS_W, NEWS_HRS } from './analysis.js';
import { COINS, SYM_GROUPS, short, staffLines } from './strategy.js';
import { fmtPrice } from './chart.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = Object.fromEntries(STAFF.map((s) => [s.id, s]));
const TAGC = { LONG: 'long', SHORT: 'short', NEUTRAL: 'neu', HOLD: 'neu', RISKY: 'risky', SAFE: 'safe', APPROVE: 'ok', BULL: 'long', BEAR: 'short', OK: 'safe', WARN: 'risky' };

// 종목 고르기 상자(펼치면 목록) — 종목이 많아서 버튼 대신. mark(sym) = 이름 뒤에 붙일 말(포지션 등)
export function symSelect(cls, cur, mark = () => '') {
  const opt = (c) => `<option value="${c}"${c === cur ? ' selected' : ''}>${short(c)}${mark(c)}</option>`;
  return `<select class="sym-sel ${cls}" aria-label="종목 고르기">${SYM_GROUPS.map(([g, list]) => `<optgroup label="${g}">${list.map(opt).join('')}</optgroup>`).join('')}</select>`;
}

export function createOfficeView(root, { getSym, setSym, meetingData, history, onVerdict, newsFor = null }) {
  root.innerHTML = `
    <div class="ofc-top">
      <div class="sym-pick px-coins"></div>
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
  root.querySelector('.px-coins').addEventListener('change', (e) => {
    if (!e.target.matches('select') || running) { renderCoins(true); return; }
    setSym(e.target.value);
    render();
  });
  meetBtn.addEventListener('click', () => runMeeting());

  function renderCoins(force = false) {
    const box = root.querySelector('.px-coins');
    const html = symSelect('ofc-sel', getSym(), (c) => (posOf(c) ? ' • 포지션' : ''));
    if (force || box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; } // 같으면 그대로(펼친 목록이 닫히지 않게)
    box.querySelector('select').disabled = !!running;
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
        <div><b class="vb-who">Captain · 최종 판정</b><p class="vb-say"></p></div></div>
      <div class="vb-row v-${side || 'none'}">
        <div class="vb-side"><b>${side ? (side === 'flat' ? '관망' : side.toUpperCase()) : '대기'}</b>${m && m.conf ? `<small>확신 ${m.conf}%</small>` : ''}</div>
        <div class="vb-cell"><small>진입</small><b>${p ? fmtPrice(p.entry) : '—'}</b></div>
        <div class="vb-cell sl"><small>손절 <i>${p ? pc(p.sl) : ''}</i></small><b>${p ? fmtPrice(p.sl) : '—'}</b></div>
        <div class="vb-cell tp"><small>목표 <i>${p ? pc(p.tp) : ''}</i></small><b>${p ? fmtPrice(p.tp) : '—'}</b></div>
      </div>`;
    el.querySelector('.vb-say').textContent = m ? `${m.summary}` : `${short(getSym())} 회의 전이에요. 회의 시작을 누르면 13명이 차례로 판단해요.`;
    portrait(el.querySelector('canvas'), 'chief');
    if (m) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pbtn ghost vb-ev'; b.id = 'ev-btn';
      b.textContent = '📊 분석 근거 보기 — 차트·뉴스·토론';
      b.onclick = () => openEvidence(m);
      el.appendChild(b);
    }
  }

  // ── 분석 근거: 토론 결론(맨 위) + 회의가 본 숫자(차트) + 최근 뉴스(프로 '뉴스 반영'을 켰을 때만 판정에도 씀). 판정은 보고서 점수 합계(노란 줄)만 쓰고 나머지는 참고용
  const evm = document.createElement('div');
  evm.className = 'evmodal'; // 가이드 창(.gmodal)과 이름을 따로 — 먼저 붙어서 가이드 창 찾기를 헷갈리게 하지 않게
  evm.hidden = true;
  root.appendChild(evm);
  evm.addEventListener('click', (e) => { if (e.target === evm || e.target.closest('[data-evx]')) evm.hidden = true; });
  const fp = (v) => (Number.isFinite(v) ? fmtPrice(v) : '-');
  const sg = (v, d = 2) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}%` : '-');
  const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60e3)); return m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`; };
  const TR = { up: '오름', down: '내림' };
  function evRows(ev) {
    const rows = [];
    const row = (a, b, key = false) => rows.push(`<div class="ev-row${key ? ' key' : ''}"><p>${a}</p><p class="ev-to">→ ${b}</p></div>`);
    const sc = ev.score;
    if (sc) {
      const n1 = (v) => `${v > 0 ? '+' : ''}${(Math.round(v * 10) / 10).toFixed(1)}`;
      row(`보고서 점수 합계 ${n1(sc.total)}`, sc.total >= 1.5 ? '+1.5 넘음 → 롱 쪽' : sc.total <= -1.5 ? '-1.5 아래 → 숏 쪽' : '±1.5 안 → 관망', true);
      row(`기술 ${n1(sc.tech)}×1.2 · 시장 체력 ${n1(sc.fund)}×0.8 · 이슈 ${n1(sc.iss)}×0.6 · 심리 ${n1(sc.sent)}×0.6 · 토론 ${n1(sc.debate)}×0.5${sc.news != null ? ` · 뉴스 ${n1(sc.news)}×${NEWS_W}` : ''}`, sc.rule ? `진입 규칙 ${sc.rule === 'long' ? '롱' : '숏'} 신호 ${sc.rule === 'long' ? '+' : '-'}1.5 더함` : '진입 규칙 신호 없음', true);
      if (sc.worries) row(`위원회 걱정 ${sc.worries}개`, sc.pass ? '확신도가 충분해 통과' : '걱정 2개 이상 + 확신도 75% 미만이면 관망으로', true);
    }
    row(`1시간·15분 추세 ${TR[ev.h1] || '애매'} · ${TR[ev.m15] || '애매'}`, ev.h1 && ev.h1 === ev.m15 ? `같은 방향(${TR[ev.h1]})` : '엇갈림');
    row(`5m RSI14 ${ev.rsi5.v.toFixed(1)} · ${esc(ev.rsi5.label)}`, esc(ev.rsi5.note));
    row(`1H 박스 ${fp(ev.box1h.lo)} ~ ${fp(ev.box1h.hi)} (폭 ${ev.box1h.w.toFixed(2)}%)`, esc(ev.box1h.note));
    row(`볼린저(20,2σ) 상단 ${fp(ev.bb5.up)} · 하단 ${fp(ev.bb5.lo)} · 중심 ${fp(ev.bb5.mid)}`, esc(ev.bb5.note));
    row(`EMA 20/50/200 ${ev.ema5.order === 'up' ? '정배열' : ev.ema5.order === 'down' ? '역배열' : '섞임'} (${fp(ev.ema5.e20)} / ${fp(ev.ema5.e50)} / ${fp(ev.ema5.e200)})`, esc(ev.ema5.note));
    row(`15분 모멘텀 ${sg(ev.mom15.pct)}`, esc(ev.mom15.note));
    row(`거래량 20봉 평균 대비 ${Number.isFinite(ev.vol20.x) ? ev.vol20.x.toFixed(1) : '-'}배`, esc(ev.vol20.note));
    if (ev.day24) row(`24h 고가 ${fp(ev.day24.hi)} · 저가 ${fp(ev.day24.lo)}`, `당일 범위 ${ev.day24.w.toFixed(1)}% 중 아래에서 ${Math.round(ev.day24.pos)}% 위치`);
    row(`15분봉 20선 대비 ${sg(ev.dev15)} · 20일선 대비 ${sg(ev.dev20d)}`, ev.dev20d === null ? '20일선은 데이터가 모자라요' : ev.dev20d >= 0 ? '20일선 위 — 큰 흐름 위' : '20일선 아래 — 큰 흐름 아래');
    return rows.join('');
  }
  async function openEvidence(m) {
    const bull = (m.steps || []).find((x) => x.id === 'bull');
    const bear = (m.steps || []).find((x) => x.id === 'bear');
    const nw = m.ev && m.ev.news; // 프로 '뉴스 반영'을 켜고 한 회의만 있음
    evm.innerHTML = `<div class="gcard evcard"><div class="ev-h"><h3>분석 근거 · ${esc(short(m.sym))}</h3><button type="button" class="ev-x" data-evx="1" aria-label="닫기">×</button></div>
      <p class="dim small">${new Date(m.decidedAt || m.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 회의 · 판정 ${m.final === 'flat' ? '관망' : esc(m.final.toUpperCase())}${m.conf ? ` · 확신 ${m.conf}%` : ''}</p>
      <h4 class="ev-sec">■ 토론 결론</h4>
      <div class="ev-debate"><div><b class="up">매수 근거</b><p></p></div><div><b class="down">매도 근거</b><p></p></div></div>
      <h4 class="ev-sec">■ 차트 근거 <small>바이비트 공개 시세 · 회의 때 계산</small></h4>
      ${m.ev ? evRows(m.ev) : '<p class="dim">이 회의는 예전 버전이라 근거 숫자가 없어요 — 회의를 한 번 더 하면 나와요.</p>'}
      ${newsFor ? `<h4 class="ev-sec">■ 뉴스 근거 <small>${nw && !nw.miss ? `구글 뉴스 · 판정에 반영(뉴스 점수 ${nw.score > 0 ? '+' : ''}${nw.score}×${NEWS_W})` : nw ? '구글 뉴스 · 이번엔 못 받아 판정에서 뺌' : '구글 뉴스 · 참고용(판정엔 안 씀)'}</small></h4>
      ${nw && !nw.miss ? `<p class="dim small ev-nsum">회의 때 최근 ${NEWS_HRS}시간 뉴스 ${nw.n}개 중 좋은 뉴스 ${nw.up}개 · 나쁜 뉴스 ${nw.down}개(▲ 좋은 · ▼ 나쁜 — 아래 목록은 지금 다시 받은 거예요)</p>` : ''}
      <div class="ev-news" id="ev-news"><p class="dim">뉴스 불러오는 중…</p></div>` : ''}
      <p class="dim small">판정은 분석실 보고서 4개 점수에 토론·진입 규칙 신호${nw && !nw.miss ? '·뉴스 점수' : ''}를 더한 합계로 정해요(노란 줄). 나머지 숫자${nw && !nw.miss ? '' : newsFor ? '와 뉴스' : ''}는 참고용이에요.${nw || !newsFor ? '' : " 프로 모드에서 '뉴스 반영'을 켜면 뉴스도 판정에 들어가요."}</p></div>`;
    const dp = evm.querySelectorAll('.ev-debate p');
    dp[0].textContent = bull ? bull.text : '-';
    dp[1].textContent = bear ? bear.text : '-';
    evm.hidden = false;
    const box = evm.querySelector('#ev-news');
    if (!box) return; // 뉴스는 서버가 있어야 받음(1단계엔 없음)
    let items = null;
    try { items = newsFor ? await newsFor(m.sym) : null; } catch { items = null; }
    if (!box.isConnected) return;
    if (!items) { box.innerHTML = '<p class="dim">뉴스를 못 받았어요 — 잠시 뒤 다시 열어 보세요.</p>'; return; }
    if (!items.length) { box.innerHTML = '<p class="dim">최근 이틀 동안 뉴스가 없어요.</p>'; return; }
    box.innerHTML = '';
    items.slice(0, 8).forEach((n) => {
      const d = document.createElement('div');
      d.className = 'ev-nw';
      d.innerHTML = '<span class="ev-src"></span><div><p class="ev-t"></p><small class="dim"><span></span> · <a target="_blank" rel="noopener noreferrer">원문 ↗</a></small></div>';
      d.querySelector('.ev-src').textContent = n.src || '뉴스';
      d.querySelector('.ev-t').textContent = n.title;
      if (nw && !nw.miss) { // 판정에 뉴스를 쓴 회의면 제목마다 좋은(▲)·나쁜(▼) 뉴스 표시
        const tone = newsTone(n.title);
        if (tone) { const i = document.createElement('b'); i.className = `ev-tone ${tone > 0 ? 'up' : 'down'}`; i.textContent = tone > 0 ? '▲ ' : '▼ '; d.querySelector('.ev-t').prepend(i); }
      }
      d.querySelector('small span').textContent = n.at ? ago(n.at) : '';
      const a = d.querySelector('a');
      if (/^https:\/\//.test(n.link)) a.href = n.link; else a.remove();
      box.appendChild(d);
    });
  }

  // 가이드(팀 소개)
  const GUIDE = [
    { title: 'Gold Desk 사무실', body: '픽셀 직원 13명이 실제 바이비트 시세를 보고 회의를 해요. 종목을 고르고 회의 시작을 누르면 분석실 → 리서치룸 토론 → 스캘핑 데스크 → 리스크 위원회 → 트레이딩 룸 → 대표실 순서로 말하고, 마지막에 판정 도장을 찍어요. 화면을 옆으로 밀면 트레이딩 화면으로 넘어가요.' },
    ...TEAMS.map((t) => ({ title: t.name, team: t.id })),
    { title: '판정 보드', board: true, body: '방향(LONG / SHORT / 관망)·확신도·진입·손절·목표와 한 줄 요약이 사무실 아래 판정 칸에 나와요. 퍼센트는 진입가 대비예요. 확신도가 높을수록 직원들 의견이 한쪽으로 모였다는 뜻이에요. 판정대로 진입하거나 패스할 수 있어요.' },
    { title: '모의 투자와 오토 모드', body: '위쪽 모의/실전 스위치로 바꿔요. 모의는 키 없이 실제 시세로 연습해요. 오토 모드에서 진입 신호를 "회의 판정"으로 고르면 판단하는 봉이 닫힐 때마다 회의를 열고, 확신도 65% 이상인 판정이 나오면 진입해요(같은 방향이 몇 번 연속 나와야 할지는 설정에서 바꿀 수 있어요). 아래 "내 거래 결과"에서 확신도별 승률도 볼 수 있어요.' },
    { title: '시장 쉬는 시간', body: '종목마다 기준 시장이 닫히면 바이비트 가격이 거의 멈춰요 — 금·은·원유: 주말 + 평일 아침 1시간 · 환율: 주말만 · S&P500·나스닥100: 미국 증시 시간(한국 밤 11시 반~새벽 6시쯤)에만 열림. 닫힌 종목은 오토가 새 진입·추가 매수를 쉬고, 열린 포지션 익절·손절은 계속 봐요.' },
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
    else { modal.hidden = true; store.lsSet('guideSeen', true); return; }
    renderGuide();
  });
  root.querySelector('#guide-btn').addEventListener('click', () => { gi = 0; renderGuide(); modal.hidden = false; });
  const seen = !!store.lsGet('guideSeen', false);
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
    box.innerHTML = `<div class="res-head"><span>#</span><span>종목</span><span>손익</span><span>수익률</span></div><div class="res-scroll">` + list.slice(0, SHOW).map((r, i) => {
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
      live: { text: running ? '회의 진행 중' : S.run && S.run.on ? (() => { const o = Object.values(S.run.trades || {}).filter((t) => !t.adopted).length; return `오토 ${S.run.count + o}/${S.run.maxTrades}회${o ? ` · 진행 ${o}` : ''}`; })() : '분석 대기', on: running || (S.run && S.run.on) },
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
