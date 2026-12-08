import { S, on, emit, loadSaved, saveSettings, saveRun, log, posOf, unit, modeName, livePnl, srcOf, saveMeet } from './state.js';
// 끝난 거래의 회의 확신도: 그 종목에서 닫힌 때 이전(3일 안) 가장 최근 '확신도 있는' 진입 기록
function confOf(sym, at) {
  let best = null;
  for (const t of S.tags) if (t.sym === sym && t.conf && t.at <= at && t.at >= at - 3 * 86400e3 && (!best || t.at > best.at)) best = t;
  return best ? best.conf : null;
}
import * as store from './store.js';
import * as bybit from './bybit.js';
import * as engine from './engine.js';
import * as paper from './paper.js';
import * as sync from './sync.js';
import * as bt from './backtest.js';
import * as cw from './closewatch.js';
import * as cloud from './cloud.js';
import * as kv from './keyvault.js';
import * as sfx from './sfx.js';
import * as act from './actions.js';
import { COINS, short, tick, marketClosed, nextOpen, CLOSED_TXT, analyze, staffLines, WEATHER, merge, tpPrice, fixedSlPrice, RULES, LIMITS, MANUAL, tpPrice as tpAt, fixedSlPrice as slAt, entryNo } from './strategy.js';
import { createChart, fmtPrice, LINES } from './chart.js';
import { createOfficeView } from './officeview.js';
import { meeting, NEWS_W, NEWS_HRS } from './analysis.js';
import { renderGuide } from './guide.js';

const VERSION = '1.4.3';
// % 고르는 버튼: 5% + 10%~100% 10단위 전부(익절·손절·비중·추가 진입·닫기)
const PCTS = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v, d = 2) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-');
const signed = (v, d = 2) => { if (!Number.isFinite(v)) return '-'; const r = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v; return `${r >= 0 ? '+' : ''}${money(r, d)}`; };

const ui = {
  sym: store.lsGet('sym', 'XAUUSDT'),
  side: 'long',
  lev: store.lsGet('lev', 20),
  pct: Math.min(50, Math.max(10, Math.round(store.lsGet('pct', 10) / 10) * 10)), // 10% 단위
  tp: store.lsGet('tp', 10),
  sl: store.lsGet('sl', 0),
  passed: store.lsGet('passed', {}), // 패스한 회의 판정: 종목 → 판정 시각(decidedAt)
  mode: 'office', // 앱을 열면 항상 사무실부터
  busy: false,
  drag: false, // 슬라이더를 끄는 중이면 화면을 다시 그리지 않음(끊기지 않게)
};
let chart = null;
let officeView = null;
const tfCache = {};
// 주문 칸 기본값(배율·비중·익절)과 차트 지표 표시는 기기 연동으로 같이 씀
function savePrefs() { store.set('prefs', { lev: ui.lev, pct: ui.pct, tp: ui.tp, sl: ui.sl, ind: ui.ind, passed: ui.passed }).catch(() => {}); }
// 이 기기 이름표(실전 오토를 어느 기기가 돌리는지 구분)
const DEVICE_ID = (() => { let id = store.lsGet('deviceId', null); if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); store.lsSet('deviceId', id); } return id; })();
const DEVICE_NAME = (() => { const u = navigator.userAgent || ''; if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return '아이패드'; if (/iPhone/.test(u)) return '아이폰'; if (/Android/.test(u)) return '안드로이드'; return '컴퓨터'; })();
// 오토가 맡은 종목: 왜 아직 안 들어갔는지(가장 최근 판단 기록) 보여줌
function autoWhy(sym) {
  const l = (S.logs || []).find((x) => x.sym === sym && Date.now() - x.t < 10 * 60e3 && /건너뜀|안 함|안 넣음|기다/.test(x.text));
  const why = l ? `<b>오토가 지금 안 들어가는 이유</b><br>${esc(l.text.replace(/^\[[^\]]+\]\s*/, ''))} (${Math.max(0, Math.round((Date.now() - l.t) / 60e3))}분 전)` : '오토 모드가 이 종목을 맡고 있어요 — 조건이 맞으면 알아서 들어가요';
  return `<p class="dim small center autowhy">${why}</p>`;
}
if (!COINS.includes(ui.sym)) ui.sym = COINS[0];
const isPassed = (sym, m) => !!(m && ui.passed && ui.passed[sym] === m.decidedAt);
ui.tf = store.lsGet('tf', '5');
ui.ind = store.lsGet('ind', { ma20: true, bb: true, vol: true });
let pub = null;
let priv = null;

// ── 포지션 닫힘 알림 ──────────────────────────────────────────
const REASON_GUESS = (o, exit) => {
  const near = (a) => a && Math.abs(exit / a - 1) < 0.003;
  if (near(o.tp)) return '익절';
  if (near(o.sl)) return '손절';
  if (near(o.liq)) return '청산';
  return '';
};
// 실전 진입·종료를 이 기기가 텔레그램으로 보낼지: 서버가 실전 키를 맡고 있지 않다는 걸 '확인했을 때'만.
// 서버 상태를 아직 못 받았거나(앱 막 켰을 때) 꺼져 있던 동안의 일(오래된 변화)은 보내지 않음 — 서버가 15초마다 직접 봄
function relayLive(whileAway) {
  if (S.mode !== 'live' || !cloud.enabled() || whileAway || !cloud.info.at) return false;
  const v = cloud.liveSrv();
  return !(v && v.on);
}
async function onPosClosed(list, whileAway) {
  let hist = [];
  const find = async () => { try { hist = await S.client.closedPnl(30); } catch { hist = []; } };
  await find();
  // 이 포지션이 열린 뒤의 종료 기록만(실전은 createdTime이 예전 값일 수 있어 이 기기가 처음 본 때도 같이 봄)
  // 크기가 마지막으로 바뀐 뒤의 기록만(szAt) — 오래 꺼져 있던 기기가 어제 기록을 지금 일처럼 알리지 않게
  const pick = (x) => hist.find((h) => h.symbol === x.sym && h.at >= Math.max(x.o.openedAt || 0, (x.o.szAt || x.o.seenAt || 0) - 60e3, S.mode === 'live' ? Date.now() - 3 * 86400e3 : 0) - 5000);
  for (let i = 0; i < 3 && list.some((x) => x.full && !pick(x)); i += 1) { await new Promise((r) => setTimeout(r, 4000)); await find(); } // 실전 기록은 몇 초 늦게 올 수 있음
  let sum = 0; let liq = false;
  const lines = list.map((x) => {
    const h = pick(x);
    if (h) { sum += h.pnl; if (h.reason === '청산') liq = true; }
    const side = x.o.side === 'long' ? '롱' : '숏';
    const reason = (h && h.reason) || (h ? REASON_GUESS(x.o, h.exit) : '') || (cw.isSelf(x.sym) ? '직접 닫음' : '');
    const pnl = h ? ` · 손익 ${signed(h.pnl)} ${unit()}${Number.isFinite(h.roe) ? ` (${signed(h.roe, 1)}%)` : ''}` : '';
    return `${short(x.sym)} ${side} ${x.full ? '포지션이 닫혔어요' : '일부가 닫혔어요'}${reason ? ` · ${reason}` : ''}${pnl}`;
  });
  lines.forEach((l) => log('close', null, `[알림] ${l}`));
  // 실전은 서버가 모르니 이 기기가 텔레그램으로 보내 달라고 부탁(여러 기기가 보내도 서버가 한 번만) + 끝난 거래를 서버 기록에
  if (relayLive(whileAway)) {
    if (hist.length && S.client && S.client.env === 'live') cloud.command([{ op: 'trades', mode: 'live', items: hist.map((x) => ({ ...x, roe: roeOf(x), src: srcOf(x) })) }]).catch(() => {});
    list.forEach((x, i) => {
      const h = pick(x);
      const icon = h && h.reason === '청산' ? '💥' : h ? (h.pnl >= 0 ? '🟢' : '🔴') : '🔔';
      cloud.command([{ op: 'tgEvent', kind: 'close', key: `close|${x.sym}|${h ? h.at : x.o.openedAt}|${x.full ? 'f' : x.o.size}`, text: `${icon} [실전] ${lines[i]}` }]).catch(() => {});
    });
  }
  if (S.mode === 'live' && cloud.enabled() && cloud.liveSrv() && cloud.liveSrv().on) cloud.command([{ op: 'liveNow' }]).catch(() => {}); // 서버가 바로 살펴 텔레그램(숫자는 서버가 실전 계좌에서)
  sfx.play(liq ? 'liq' : sum >= 0 ? 'win' : 'loss');
  const title = whileAway ? '앱이 꺼져 있는 동안 포지션이 닫혔어요' : '포지션이 닫혔어요';
  // '오토 모드를 켰어요'처럼 아래쪽 알림으로(직접 닫은 건 짧게, 나머진 6초)
  if (list.every((x) => cw.isSelf(x.sym))) { toast(lines.join(' / ')); return; }
  toast(`🔔 ${whileAway ? '앱이 꺼져 있는 동안 ' : ''}${lines.join(' / ')}`, false, 6000);
  notify(title, lines.join('\n'));
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { /* 무시 */ }
}
// 진입 알림 — 닫힘 알림과 같은 아래쪽 알림
async function onPosOpened(list, whileAway) {
  await new Promise((r) => setTimeout(r, 800)); // 어느 쪽(규칙/회의/수동) 진입인지 기록이 남을 시간
  const SRC = { rule: '규칙', office: '회의', manual: '수동' };
  const lines = list.map((x) => {
    const p = S.positions.find((q) => q.symbol === x.sym) || x.n;
    const src = x.add ? srcOf({ symbol: x.sym, at: Date.now() + 5000, from: (x.o && (x.o.szAt || x.o.seenAt)) || 0 }) : srcOf({ symbol: x.sym, openedAt: x.n.openedAt, seenAt: x.n.seenAt, at: Date.now() });
    const side = x.n.side === 'long' ? '롱' : '숏';
    return `${short(x.sym)} ${side} ${x.add ? '추가 진입' : '진입'} · ${p.lev}배 · 증거금 ${money(p.im || (p.size * p.avg) / p.lev)} ${unit()} · ${SRC[src] || '수동'}`;
  });
  lines.forEach((l) => log('open', null, `[알림] ${l}`));
  if (relayLive(whileAway)) {
    list.forEach((x, i) => cloud.command([{ op: 'tgEvent', kind: 'open', key: `open|${x.sym}|${x.n.seenAt || x.n.openedAt}|${x.n.size}`, text: `${x.add ? '➕' : '🔔'} [실전] ${lines[i]}` }]).catch(() => {}));
  }
  if (S.mode === 'live' && cloud.enabled() && cloud.liveSrv() && cloud.liveSrv().on) cloud.command([{ op: 'liveNow' }]).catch(() => {});
  const title = `${whileAway ? '앱이 꺼져 있는 동안 ' : ''}포지션 진입`;
  toast(`🔔 ${whileAway ? '앱이 꺼져 있는 동안 ' : ''}${lines.join(' / ')}`, false, 6000);
  sfx.play('open');
  notify(title, lines.join('\n'));
  try { navigator.vibrate && navigator.vibrate(150); } catch { /* 무시 */ }
}
// 손실 브레이크가 새로 걸리면 화면 알림(아래쪽 알림 + 휴대폰 알림 + 진동) — 서버가 건 것도(동기화로 받음) 한 번만
function brakeAlert() {
  const r = S.run;
  if (!r || !r.on || !(r.pauseUntil > Date.now())) return;
  const k = `brakeSeen:${r.env || 'paper'}`;
  if (Number(store.lsGet(k, 0)) === r.pauseUntil) return;
  store.lsSet(k, r.pauseUntil);
  const until = new Date(r.pauseUntil + 9 * 3600e3).toISOString().slice(11, 16);
  const line = `${r.env === 'live' ? '[실전] ' : ''}연달아 손실이 나서 한국 시간 ${until}까지 새 진입을 쉬어요. 열린 포지션 관리는 계속해요 — 오토 카드에서 바로 풀 수 있어요`;
  // 브레이크는 거래가 끝난 순간 걸려서 '포지션이 닫혔어요' 알림과 겹침 → 화면 알림은 그 뒤에 한 번 더
  toast(`⏸ 손실 브레이크 — ${line}`, true, 8000);
  setTimeout(() => toast(`⏸ 손실 브레이크 — ${line}`, true, 8000), 7000);
  notify('⏸ 손실 브레이크', line);
  sfx.play('loss');
  try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch { /* 무시 */ }
}
function showCloseAlert(title, lines) {
  const el = $('#closealert');
  const prev = el.hidden ? [] : [...el.querySelectorAll('.ca-lines p')].map((p) => p.textContent);
  el.innerHTML = `<div class="sheet-card"><h3></h3><div class="ca-lines sheet-lines"></div><button type="button" class="btn primary big" data-ca="1">확인</button></div>`;
  $('h3', el).textContent = `🔔 ${title}`;
  const box = $('.ca-lines', el);
  [...lines, ...prev].slice(0, 12).forEach((l) => { const p = document.createElement('p'); p.textContent = l; box.appendChild(p); });
  el.hidden = false;
  el.onclick = (e) => { if (e.target.closest('[data-ca]') || e.target === el) { el.hidden = true; el.onclick = null; } };
}
function notify(title, body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (swReg && swReg.showNotification) swReg.showNotification(title, { body, icon: './icons/icon-192.png', tag: `close-${Date.now()}` });
    else new Notification(title, { body });
  } catch { /* 지원 안 함 */ }
}
async function askNotify() {
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요 — 아이폰은 홈 화면에 추가한 앱에서만 돼요', true); return; }
  const r = await Notification.requestPermission();
  if (r === 'granted') { toast('알림을 켰어요'); notify('Gold Desk 알림 테스트', '포지션이 닫히면 이렇게 알려드려요'); } else toast('알림이 허용되지 않았어요 — 설정 앱에서 바꿀 수 있어요', true);
  RENDER.settings();
}

// ── 공통 UI ───────────────────────────────────────────────────
// 아래쪽 알림: 몇 초 뒤 저절로 사라지고, 한 번 터치해도 바로 사라짐
function toast(msg, bad = false, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => { t.hidden = true; }, ms);
  if (!t.onclick) t.onclick = () => { clearTimeout(toast.h); t.hidden = true; };
}

// 서버에 로그인 안 한 기기의 실전 오토 경고(서버 오토와 겹칠 수 있음)
const DUP_WARN = '⚠ 실전 오토는 이 기기가 돌려요. 다른 기기에서도 Gold Desk 실전 오토를 켜 두면 같은 바이비트 계좌를 오토 두 개가 같이 매매해요 — 실전 오토는 한 기기에서만 켜세요. 바이트데스크와 같은 계좌라면 서브 계정을 따로 쓰는 걸 추천해요.';
function confirmSheet(title, lines, okText = '확인', danger = false) {
  return new Promise((resolve) => {
    const s = $('#sheet');
    s.innerHTML = `<div class="sheet-card"><h3></h3><div class="sheet-lines"></div>
      <div class="row2"><button type="button" class="btn ghost" data-r="0">취소</button>
      <button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-r="1"></button></div></div>`;
    $('h3', s).textContent = title;
    $('[data-r="1"]', s).textContent = okText;
    const box = $('.sheet-lines', s);
    lines.forEach((l) => { const p = document.createElement('p'); p.textContent = l; if (l.startsWith('⚠')) p.className = 'warn'; box.appendChild(p); });
    s.hidden = false;
    s.onclick = (e) => {
      const r = e.target.closest('[data-r]');
      if (!r && e.target !== s) return;
      s.hidden = true;
      s.onclick = null;
      resolve(r ? r.dataset.r === '1' : false);
    };
  });
}

// ── 첫 화면 · Google 로그인 ──────────────────────────────────
const G_LOGO = '<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const AGREE_TXT = '금·은·원유·환율·지수 선물은 원금을 잃을 수 있고, 이 앱은 투자 조언이 아니며, 매매 결과는 내 책임이라는 걸 알아요';
const agreed = () => !!store.lsGet('agreed', false);
const agreeBox = (id) => `<label class="w-agree"><input type="checkbox" id="${id}" ${agreed() ? 'checked' : ''}><span>${AGREE_TXT}</span></label>`;
function needAgree(box) {
  if (agreed()) return false;
  toast('먼저 안내를 읽고 체크해 주세요', true);
  const a = box && box.querySelector('.w-agree');
  if (a) { a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake'); }
  return true;
}
async function startGoogle(btn) {
  if (needAgree(btn && btn.closest('.card, .gcard'))) return;
  store.lsSet('welcomed', true);
  if (btn) { btn.disabled = true; btn.querySelector('span').textContent = 'Google로 가는 중…'; }
  try { await cloud.googleStart(); } catch (e) { toast(e.message, true); if (btn) btn.disabled = false; }
}
// 바이비트 키 만료일 한 줄(7일 안 남으면 빨갛게)
function keyExpLine(ms) {
  const t = Number(ms) || Date.parse(ms);
  if (!t) return '';
  const left = Math.ceil((t - Date.now()) / 86400e3);
  const d = new Date(t).toLocaleDateString('ko-KR');
  return left <= 7
    ? `<p class="warn small">⏰ 키 만료 ${esc(d)}(${left <= 0 ? '만료됨' : `${left}일 남음`}) — 바이비트에서 새 키를 만들어 다시 연결${cloud.enabled() ? '하고 서버에도 다시 맡기' : '하'}세요</p>`
    : `<p class="dim small">키 만료 ${esc(d)}(${left}일 남음)</p>`;
}
// 키 금고 비밀번호 이름: 이메일 계정 = 서버 로그인 비밀번호 · Google 계정 = 내가 정하는 잠금 비밀번호
const lockName = () => (cloud.viaGoogle() ? '키 잠금 비밀번호' : '서버 로그인 비밀번호');
const lockHint = () => (cloud.viaGoogle() ? '<p class="dim small">Google 계정은 서버 비밀번호가 없어서 <b>잠금 비밀번호를 직접 정해요</b>(8자 이상). 다른 기기에서 키를 받을 때 이 비밀번호를 넣어요. 잊으면 키를 다시 넣으면 돼요.</p>' : '');

// 처음 연 사람: 앱 소개 + 위험 안내 동의 + Google로 시작 / 로그인 없이 / 예전 이메일 계정
function welcome() {
  if (cloud.enabled() || store.lsGet('welcomed', false)) return;
  const w = document.createElement('div');
  w.id = 'welcome';
  w.className = 'gmodal';
  w.setAttribute('role', 'dialog');
  w.setAttribute('aria-modal', 'true');
  w.innerHTML = `<div class="gcard wcard">
    <img class="w-logo" src="icons/icon-192.png" alt="" width="72" height="72">
    <h2>Gold Desk</h2>
    <p class="w-sub">픽셀 직원 13명이 바이비트 시세를 보고 회의해서 금·은·원유·환율·지수 선물 매매를 도와줘요</p>
    <ul class="w-feat">
      <li><i>🏢</i><span><b>사무실 회의</b> — 롱·숏·관망 판정과 확신도</span></li>
      <li><i>🧪</i><span><b>모의 투자</b> — 키 없이 실제 시세로 연습</span></li>
      <li><i>🤖</i><span><b>오토 모드</b> — 정한 규칙대로 알아서 매매(로그인하면 앱을 꺼도 서버가 24시간)</span></li>
      <li><i>🌙</i><span><b>시장 쉬는 시간</b> — 주말·매일 1시간은 오토가 새 진입을 쉬어요</span></li>
    </ul>
    ${agreeBox('w-agree')}
    ${cloud.googleReady() ? `<button type="button" class="btn gbtn big" data-w="google">${G_LOGO}<span>Google로 시작하기</span></button>` : ''}
    ${cloud.OFF ? '' : `<button type="button" class="btn ${cloud.googleReady() ? 'ghost' : 'primary'} big" data-w="email">✉ 이메일로 시작하기(24시간 서버)</button>`}
    <button type="button" class="btn ${cloud.OFF ? 'primary' : 'ghost'} big" data-w="local">${cloud.OFF ? '시작하기' : '로그인 없이 이 기기에서만 써보기'}</button>
    <p class="dim small center">${cloud.OFF ? '기록과 키는 이 기기에만 남아요. 24시간 서버·텔레그램 알림은 다음 단계에서 붙여요.' : '로그인은 이메일 주소만 받아요(Google·이메일). 로그인 없이 쓰면 기록이 이 기기에만 남고, 오토는 앱이 켜져 있을 때만 돌아요.'}<br><a href="privacy.html" target="_blank" rel="noopener">개인정보·이용 안내</a></p></div>`;
  document.body.appendChild(w);
  w.addEventListener('change', (e) => { if (e.target.id === 'w-agree') store.lsSet('agreed', e.target.checked); });
  w.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    if (b.dataset.w === 'google') { await startGoogle(b); return; }
    if (needAgree(w)) return;
    store.lsSet('welcomed', true);
    w.remove();
    if (b.dataset.w === 'email') go('cloud');
  });
}

async function guard(fn, okMsg) {
  if (ui.busy) return;
  ui.busy = true;
  document.body.classList.add('busy');
  try {
    await fn();
    if (okMsg) toast(okMsg);
    await refresh();
  } catch (e) {
    toast(bybit.explain(e), true);
  } finally {
    ui.busy = false;
    document.body.classList.remove('busy');
  }
}

// 종목 버튼 — 전부 작게(포지션 있으면 점·수익률, 시장이 쉬면 🌙 쉬는중)
const restNow = (c) => !!marketClosed(Date.now(), 0, c);
function renderCoinChips() {
  const box = $('#coins');
  if (!box) return;
  box.innerHTML = COINS.map((c) => {
    const p = posOf(c);
    const r = p ? livePnl(p).roe : 0;
    const na = S.na && S.na[c];
    const rest = !na && restNow(c);
    return `<button type="button" class="chip ${c === ui.sym ? 'on' : ''}${rest ? ' rest' : ''}" data-sym="${c}"${na ? ' disabled title="바이비트에 아직 없어요"' : rest ? ' title="시장 쉬는 시간"' : ''}>${short(c)}${na ? '<em class="croe">준비 중</em>' : p ? `<i class="pdot ${p.side}"></i><em class="croe ${r >= 0 ? 'up' : 'down'}" data-roe="${c}">${signed(r, 1)}%</em>` : rest ? '<em class="croe rest"><i class="moon">🌙</i> 쉬는중</em>' : ''}</button>`;
  }).join('');
}
setInterval(() => { if ($('#coins')) renderCoinChips(); }, 60e3); // 쉬는 시간이 시작·끝나면 1분 안에 바뀜

// ── 데이터 ────────────────────────────────────────────────────
async function refresh() {
  if (!S.client) return;
  try {
    const [w, p] = await Promise.all([S.client.wallet(), S.client.positions()]);
    S.wallet = w;
    S.positions = p;
    S.err = null;
    cw.check(onPosClosed, onPosOpened);
  } catch (e) {
    S.err = bybit.explain(e);
  }
  emit('account');
}
let privDebounce = null;
function privEvent() {
  clearTimeout(privDebounce);
  privDebounce = setTimeout(refresh, 600);
}

async function loadBars(sym) {
  try {
    const bars = await S.market.klines(sym, '5', 400);
    const lastOpen = bars[bars.length - 1];
    // 마지막 봉은 아직 진행 중
    S.live[sym] = { ...lastOpen, closed: false };
    S.bars[sym] = bars.slice(0, -1);
    S.analysis[sym] = analyze(S.bars[sym], S.settings.auto);
    emit('bars');
  } catch (e) {
    // 바이비트에 아직 없는 종목(예: 원/달러) → 그 종목만 '준비 중'으로 두고 다른 종목은 그대로
    if ((e && e.code === 10001) || e instanceof TypeError) { S.na = { ...(S.na || {}), [sym]: true }; emit('bars'); return; }
    S.err = `시세를 못 받았어요: ${bybit.explain(e)}`;
    emit('account');
  }
}

function onKline(sym, k) {
  const arr = S.bars[sym];
  if (!arr) return;
  if (k.closed) {
    if (!arr.length || arr[arr.length - 1].t < k.t) {
      arr.push({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v });
      if (arr.length > 500) arr.splice(0, arr.length - 500);
      S.analysis[sym] = analyze(arr, S.settings.auto);
      const sig = S.analysis[sym] && S.analysis[sym].signal;
      if (sig && (S.settings.auto.tf || '5') === '5') log('signal', sym, `${short(sym)} ${sig.side === 'long' ? '롱' : '숏'} 신호 (${sig.strength === 'strong' ? '강함' : '약함'}) — RSI ${sig.rsi.toFixed(0)}`);
      engine.onBarClose(sym, k.t);
      emit('bars');
    }
    S.live[sym] = null;
  } else {
    S.live[sym] = k;
    if (sym === ui.sym) drawChart();
  }
}

function onTicker(sym, d, type) {
  const t = S.tickers[sym] || {};
  if (d.lastPrice) t.last = +d.lastPrice;
  if (d.markPrice) t.mark = +d.markPrice;
  if (d.price24hPcnt) t.pct = +d.price24hPcnt * 100;
  if (d.fundingRate) t.funding = +d.fundingRate;
  if (d.turnover24h) t.turnover = +d.turnover24h;
  if (d.highPrice24h) t.high24 = +d.highPrice24h;
  if (d.lowPrice24h) t.low24 = +d.lowPrice24h;
  if (d.openInterestValue) t.oiValue = +d.openInterestValue;
  S.tickers[sym] = t;
  if (S.mode === 'paper' && t.last && sync.isLeader() && !cloud.enabled()) paper.onPrice(sym, t.last); // 연동 중이면 작동 기기만, 서버 연결 중이면 서버가 체결
  if (t.last) engine.tickerArrived(sym);
  if (type === 'snapshot' || sym === ui.sym) emitThrottled();
}
let tickPending = false;
function emitThrottled() {
  if (tickPending) return;
  tickPending = true;
  setTimeout(() => { tickPending = false; emit('ticker'); }, 700);
}

function startStreams() {
  pub && pub.close();
  pub = bybit.createPublicStream('live', {
    onKline, onTicker, onState: (st) => { S.wsPub = st; renderStrip(); },
  });
  pub.watch(COINS);
  priv && priv.close();
  priv = null;
  if (S.mode === 'live' && S.key) {
    priv = bybit.createPrivateStream(S.key, {
      onEvent: privEvent,
      onState: (st) => { S.wsPriv = st; renderStrip(); if (st === 'auth_fail') toast('바이비트 실시간 로그인 실패 — 키를 확인하세요', true); },
    });
  }
}

async function setKey(key) {
  S.key = key;
  if (!key && S.mode === 'live') S.mode = 'paper';
  await applyMode();
}

// 모의 투자 ↔ 실전 전환
async function applyMode() {
  S.client = S.mode === 'paper' ? paper.createPaperClient() : (S.key ? bybit.createClient(S.key) : null);
  if (!S.market) S.market = bybit.createMarket('live');
  S.positions = [];
  S.wallet = null;
  S.err = null;
  if (!Object.keys(S.bars).length) await Promise.all(COINS.map(loadBars));
  startStreams();
  await refresh();
  emit('mode');
}

async function setMode(mode) {
  if (mode === S.mode) return;
  if (mode === 'live' && !S.key) { toast('실전은 바이비트 API 키를 먼저 연결해야 해요'); go('keys'); return; }
  // 모의 오토가 돌 때 → 실전으로 넘어가도 됨(모의 오토는 그대로) · 실전 오토가 돌 때 → 실전 오토를 끄고 모의로
  if (S.run && S.run.on && (S.run.env || 'paper') === 'live' && mode === 'paper') {
    if (!(await confirmSheet('실전 오토를 끄고 모의로 갈까요?', ['돌고 있는 실전 오토 모드를 멈추고 모의 투자로 넘어가요.', '열린 실전 포지션은 바이비트에 걸린 익절·손절대로 유지돼요.'], '끄고 모의로', true))) return;
    await engine.stop('모의 투자로 바꿈');
    sfx.play('powerDown');
  }
  S.mode = mode;
  cw.resetFirst();
  store.lsSet('tradeMode', mode);
  await applyMode();
  applyRole();
  if (sync.enabled()) { if (sync.isLeader()) sync.push(); else sync.claim(); }
  toast(mode === 'paper' ? '모의 투자로 바꿨어요' : '실전으로 바꿨어요 — 실제 돈으로 주문돼요');
  route();
}

const lastPrice = (sym) => {
  const t = S.tickers[sym];
  if (t && t.last) return t.last;
  const b = S.bars[sym];
  return b && b.length ? b[b.length - 1].c : 0;
};

// 거래 내역(모의 또는 실전) — 사무실 '내 거래 결과'와 기록 화면이 같이 씀
const roeOf = (x) => (Number.isFinite(x.roe) ? x.roe : (x.qty && x.entry && x.lev ? (x.pnl / (x.qty * x.entry / x.lev)) * 100 : 0));
let liveUpAt = 0;
// 서버 연결 중: 끝난 거래를 서버 거래표에서(전부 · 출처별 누적). 실전은 바이비트 최근 기록을 서버로 올려 둠
async function cloudHistory(limit) {
  const mode = S.mode;
  if (mode === 'live' && S.client && S.client.env === 'live' && Date.now() - liveUpAt > 60e3) { // 모드를 바꾸는 사이 모의 기록이 실전으로 올라가지 않게
    liveUpAt = Date.now();
    try {
      const raw = await S.client.closedPnl(100);
      await cloud.command([{ op: 'trades', mode: 'live', items: raw.map((x) => ({ ...x, roe: roeOf(x), src: srcOf(x) })) }]);
    } catch { /* 다음에 */ }
  }
  const since = mode === 'paper' ? (paper.state().since || 0) : 0;
  const [rows, agg] = await Promise.all([
    cloud.get(`/rest/v1/trades?mode=eq.${mode}&at=gte.${since}&select=sym,side,qty,entry,exit,pnl,lev,at,roe,reason,src&order=at.desc&limit=${Math.min(300, limit)}`),
    cloud.rpc('trade_stats', { p_mode: mode, p_since: since }),
  ]);
  const list = (rows || []).map((r) => ({ symbol: r.sym, side: r.side, qty: r.qty, entry: r.entry, exit: r.exit, pnl: r.pnl, lev: r.lev, at: Number(r.at), roe: r.roe ?? 0, reason: r.reason, src: r.src || 'manual', conf: r.src === 'office' ? confOf(r.sym, Number(r.at)) : null }));
  const by = { all: { n: 0, wins: 0, pnl: 0, margin: 0 } };
  for (const a of agg || []) { by[a.src] = { n: a.n, wins: a.wins, pnl: a.pnl, margin: a.margin || 0 }; by.all.n += a.n; by.all.wins += a.wins; by.all.pnl += a.pnl; by.all.margin += a.margin || 0; }
  const base = mode === 'paper' ? paper.state().start : 0; // 실전은 거래마다 넣은 증거금 합계로(tradeStats)
  return { list, base, agg: by };
}

async function tradeHistory(limit = 50) {
  if (!S.client) return { list: [], base: 0 };
  if (cloud.enabled()) { try { return await cloudHistory(limit); } catch { /* 서버가 안 되면 이 기기 기록으로 */ } }
  const raw = await S.client.closedPnl(limit);
  const list = raw.map((x) => ({ ...x, src: srcOf(x), conf: confOf(x.symbol, x.at), roe: Number.isFinite(x.roe) ? x.roe : (x.qty && x.entry && x.lev ? (x.pnl / (x.qty * x.entry / x.lev)) * 100 : 0) }));
  // 수익률 기준: 모의 = 시작 금액, 실전 = 거래마다 넣은 증거금 합계(tradeStats)
  const base = S.mode === 'paper' ? paper.state().start : 0;
  return { list, base };
}

// 누적 수익률: 모의 = 시작 금액 대비 · 실전 = 넣은 증거금 합계 대비
// (실전 계좌는 입금·출금·이체가 섞여 '시작 잔고'를 알 수 없어서, 잔고로 거꾸로 계산하면 크게 틀어짐 — 예: 출금 뒤 +6940%)
const marginOf = (x) => (x.qty > 0 && x.entry > 0 && x.lev > 0 ? (x.qty * x.entry) / x.lev : 0);
function tradeStats(list, base, agg = null) {
  const n = agg ? agg.n : list.length;
  const wins = agg ? agg.wins : list.filter((x) => x.pnl > 0).length;
  const pnl = agg ? agg.pnl : list.reduce((a, x) => a + x.pnl, 0);
  const b = S.mode === 'live' ? (agg && agg.margin ? agg.margin : list.reduce((a, x) => a + marginOf(x), 0)) : base;
  return { n, wins, losses: n - wins, rate: n ? (wins / n) * 100 : 0, pnl, ret: b ? (pnl / b) * 100 : 0 };
}

// ── 라우팅 ────────────────────────────────────────────────────
const SCREENS = ['settings', 'keys', 'auto', 'history', 'install', 'paper', 'sync', 'backtest', 'cloud', 'guide', 'manual']; // 'pro'는 오토 설정 안으로 합침
function route() {
  // 예전 프로 모드 주소(#pro) → 오토 모드 설정의 '추가 기능' 칸으로
  if (location.hash === '#pro') { history.replaceState(null, '', '#auto'); route(); const m = $('#more'); if (m) m.scrollIntoView(); return; }
  const h = location.hash.replace('#', '') || ui.mode;
  const screen = SCREENS.includes(h) ? h : null;
  if (!screen && (h === 'office' || h === 'trade')) ui.mode = h;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('on', b.dataset.mode === ui.mode));
  $('#panel-office').hidden = !!screen || ui.mode !== 'office';
  $('#panel-trade').hidden = !!screen || ui.mode !== 'trade';
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.dataset.screen !== screen; });
  if (screen) RENDER[screen]();
  else if (ui.mode === 'trade') renderTrade();
  else renderOffice();
  window.scrollTo(0, 0);
}
function go(h) { if (location.hash === `#${h}`) route(); else location.hash = h; }

// ── 옆으로 밀어 사무실 ↔ 트레이딩(인스타처럼 손가락을 따라 움직임) ──
// 차트·종목 줄·지표 줄·입력칸처럼 원래 옆으로 끄는 곳에서 시작하면 화면을 넘기지 않음
const SWIPE_ORDER = ['office', 'trade'];
const NO_SWIPE = 'input, textarea, select, .chart-box, .coin-row, .ind-row, .tape, [data-noswipe]';
function hScrollable(el) {
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 2) { const o = getComputedStyle(e).overflowX; if (o === 'auto' || o === 'scroll') return true; }
  }
  return false;
}
(() => {
  const main = $('#main');
  if (!main) return;
  let st = null;
  const panelOf = (m) => $(`#panel-${m}`);
  const reset = (el) => { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; };
  main.addEventListener('touchstart', (e) => {
    st = null;
    if (e.touches.length !== 1 || location.hash.replace('#', '') && !SWIPE_ORDER.includes(location.hash.replace('#', ''))) return;
    if (e.target.closest(NO_SWIPE) || hScrollable(e.target) || document.querySelector('#sheet:not([hidden])')) return;
    const t = e.touches[0];
    st = { x: t.clientX, y: t.clientY, t: Date.now(), dx: 0, lock: null, el: panelOf(ui.mode) };
  }, { passive: true });
  main.addEventListener('touchmove', (e) => {
    if (!st) return;
    const t = e.touches[0];
    const dx = t.clientX - st.x;
    const dy = t.clientY - st.y;
    if (!st.lock) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      st.lock = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'h' : 'v';
    }
    if (st.lock !== 'h') return;
    e.preventDefault(); // 옆으로 미는 중엔 위아래 스크롤 안 함
    const i = SWIPE_ORDER.indexOf(ui.mode);
    const can = dx < 0 ? i < SWIPE_ORDER.length - 1 : i > 0;
    st.dx = can ? dx : dx * 0.25; // 끝이면 살짝만(고무줄)
    st.el.style.transition = 'none';
    st.el.style.transform = `translateX(${st.dx}px)`;
    st.el.style.opacity = String(1 - Math.min(0.35, Math.abs(st.dx) / innerWidth * 0.5));
  }, { passive: false });
  const end = () => {
    if (!st || st.lock !== 'h') { st = null; return; }
    const { el, dx, t } = st;
    st = null;
    const i = SWIPE_ORDER.indexOf(ui.mode);
    const to = SWIPE_ORDER[i + (dx < 0 ? 1 : -1)];
    const fast = Math.abs(dx) / Math.max(1, Date.now() - t) > 0.5;
    if (!to || !(Math.abs(dx) > innerWidth * 0.25 || (fast && Math.abs(dx) > 40))) { // 덜 밀었으면 제자리로
      el.style.transition = 'transform .2s ease-out, opacity .2s';
      el.style.transform = ''; el.style.opacity = '';
      setTimeout(() => reset(el), 220);
      return;
    }
    const dir = dx < 0 ? -1 : 1;
    el.style.transition = 'transform .16s ease-in, opacity .16s';
    el.style.transform = `translateX(${dir * innerWidth}px)`;
    el.style.opacity = '0.4';
    setTimeout(() => {
      reset(el);
      go(to);
      const nx = panelOf(to);
      nx.style.transition = 'none';
      nx.style.transform = `translateX(${-dir * innerWidth * 0.35}px)`;
      nx.style.opacity = '0.4';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        nx.style.transition = 'transform .2s ease-out, opacity .2s';
        nx.style.transform = ''; nx.style.opacity = '';
        setTimeout(() => reset(nx), 230);
      }));
    }, 160);
  };
  main.addEventListener('touchend', end, { passive: true });
  main.addEventListener('touchcancel', end, { passive: true });
})();

// ── 상단 띠 ───────────────────────────────────────────────────
// 화면 맨 위: 오토 실행 중 표시(어느 화면에서든)
// 오토를 켠 뒤 지난 시간: '2시간 13분째' · 1시간 안 되면 '13분째' · 하루 넘으면 '1일 3시간째'
function runForTxt(r) {
  const ms = Math.max(0, Date.now() - (Number(r && r.startedAt) || Date.now()));
  const d = Math.floor(ms / 86400e3); const h = Math.floor((ms % 86400e3) / 3600e3); const m = Math.floor((ms % 3600e3) / 60e3);
  return d ? `${d}일 ${h}시간째` : h ? `${h}시간 ${m}분째` : `${m}분째`;
}
let autobarHtml = '';
function renderAutoBar() {
  const el = $('#autobar');
  if (!el) return;
  const r = S.run;
  let html = '';
  let live = false;
  if (r && r.on) {
    live = r.env === 'live';
    const left = Math.max(0, r.until - Date.now());
    const leftTxt = r.until > 0 ? `${Math.floor(left / 3600e3)}:${String(Math.floor((left % 3600e3) / 60e3)).padStart(2, '0')} 남음` : '끄기 전까지 계속';
    const open = Object.keys(r.trades || {}).length;
    const who = r.runner === 'server' || (!live && cloud.enabled()) ? '☁서버' : r.device && r.device !== DEVICE_ID ? (r.deviceName || '다른 기기') : '이 기기';
    html = `<i class="ab-dot"></i><span class="ab-t">오토 실행 중 · ${runForTxt(r)} · ${live ? '실전' : '모의'} · ${who} · 오늘 ${r.day === engine.kstDay() ? r.count + open : open}/${r.maxTrades}회 · ${leftTxt}</span>`;
  }
  if (html === autobarHtml && el.hidden === !html) return;
  autobarHtml = html;
  el.innerHTML = html;
  el.className = live ? 'live' : '';
  el.hidden = !html;
  el.onclick = () => { go('trade'); setTimeout(() => { const c = $('#autocard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); };
}
setInterval(() => renderAutoBar(), 30000);

function renderStrip() {
  renderAutoBar();
  const s = $('#strip');
  const dot = (st) => (st === 'open' ? 'ok' : st === 'connecting' ? 'mid' : 'bad');
  let bal;
  if (S.wallet) bal = `자산 ${money(S.wallet.equity)} ${unit()}`;
  else if (S.mode === 'live' && !S.key) bal = '키 연결 안 됨';
  else bal = S.err || '잔고 불러오는 중…';
  s.innerHTML = `<span class="mode-sw"><button type="button" data-m="paper" class="${S.mode === 'paper' ? 'on' : ''}">모의</button><button type="button" data-m="live" class="${S.mode === 'live' ? 'on live' : ''}">실전</button></span>
    <span class="bal">${esc(bal)}</span>
    ${cloud.enabled() ? `<button type="button" class="sync-b ${(cloud.info.beat && Date.now() - cloud.info.beat.at < 120e3) ? 'lead' : 'view'}" data-cloud="1">☁서버</button>` : ''}
    ${sync.enabled() && !cloud.enabled() ? `<button type="button" class="sync-b ${sync.isLeader() ? 'lead' : 'view'}" data-sync="1">${sync.isLeader() ? '⇄작동' : '⇄보기'}</button>` : ''}
    <span class="dots"><i class="d ${dot(S.wsPub)}" title="시세"></i>${S.mode === 'live' && S.key ? `<i class="d ${S.wsPriv === 'open' ? 'ok' : 'bad'}" title="계정"></i>` : ''}</span>`;
  s.hidden = false;
  s.onclick = (e) => {
    const b = e.target.closest('[data-m]');
    if (b) { setMode(b.dataset.m); return; }
    if (e.target.closest('[data-sync]')) { go('sync'); return; }
    if (e.target.closest('[data-cloud]')) { go('cloud'); return; }
    if (S.mode === 'live' && !S.key) go('keys');
  };
}

// ── 사무실 ────────────────────────────────────────────────────
// 15분·1시간봉: REST로 받아 1분 캐시(닫힌 봉만)
async function tfBars(sym, tf) {
  if (tf === '5') return S.bars[sym] || [];
  const k = `${sym}:${tf}`;
  const c = tfCache[k];
  if (c && Date.now() - c.at < (tf === '1' ? 15e3 : 60e3)) return c.bars;
  const bars = await S.market.klines(sym, tf, 300);
  const closed = bars.slice(0, -1);
  tfCache[k] = { at: Date.now(), bars: closed, live: bars[bars.length - 1] };
  return closed;
}

// 회의에 쓰는 추가 공개 데이터(1분 캐시). 실패해도 회의는 진행(그 항목만 '데이터 없음').
const extraCache = {};
async function cached(k, fn, ms = 60e3) {
  const c = extraCache[k];
  if (c && Date.now() - c.at < ms) return c.v;
  try { const v = await fn(); extraCache[k] = { at: Date.now(), v }; return v; } catch { return c ? c.v : null; }
}
async function meetingData(sym) {
  const newsOn = !cloud.OFF && !!(S.settings.pro && S.settings.pro.news); // 프로 '뉴스 반영'을 켰을 때만 판정에 뉴스 — 서버가 없으면(1단계) 항상 끔
  // 공포·탐욕 지수는 코인 전용이라 안 씀(fng 없음)
  const [b15, b60, oi, ratio, bD, news] = await Promise.all([
    tfBars(sym, '15'), tfBars(sym, '60'),
    cached(`oi:${sym}`, () => S.market.openInterest(sym)),
    cached(`ls:${sym}`, () => S.market.accountRatio(sym)),
    cached(`d:${sym}`, () => S.market.klines(sym, 'D', 40).then((b) => b.slice(0, -1)), 30 * 60e3), // 20일선(분석 근거용, 30분 보관)
    newsOn ? newsFor(sym).catch(() => null) : undefined, // 못 받으면 null → 이번 판정엔 뉴스 빼고
  ]);
  return { b5: S.bars[sym], b15, b60, bD, oi, ratio, fng: null, ticker: S.tickers[sym] || {}, news, newsOn };
}
// 회의 '분석 근거'의 뉴스(서버가 구글 뉴스에서 받아 10분 보관) — 프로 '뉴스 반영'을 켰을 때만 판정에도 씀
async function newsFor(sym) {
  return cached(`news:${sym}`, async () => {
    const r = await fetch(`${cloud.BASE}/functions/v1/gd/news?sym=${encodeURIComponent(sym)}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '뉴스를 못 받았어요');
    return j.items || [];
  }, 5 * 60e3);
}
async function meetingFor(sym) {
  const m = await meeting(sym, await meetingData(sym), S.settings.auto);
  if (m) await saveMeet(m); // 오토 회의도 판정 보드·콘솔에 남기고 다른 기기와 같이 봄
  return m;
}

// 판정의 손절·목표를 '지금 가격' 기준으로 다시 맞춤(같은 % 거리 유지). 판정 뒤 가격이 움직여도 진입 가능
function anchorPlan(m) {
  const t = S.tickers[m.sym];
  const px = (t && t.last) || m.plan.entry;
  const slPct = Math.abs(m.plan.sl / m.plan.entry - 1);
  const tpPct = Math.abs(m.plan.tp / m.plan.entry - 1);
  const dir = m.final === 'long' ? 1 : -1;
  return { px, sl: px * (1 - dir * slPct), tp: px * (1 + dir * tpPct), moved: ((px / m.plan.entry) - 1) * 100 * dir, slPct: slPct * 100 };
}

// ── 회의 진입 설정(수동) ──
const manualCfg = () => ({ ...MANUAL, ...((S.settings && S.settings.manual) || {}) });
// 배율: fromUi = 매매 화면 버튼으로 진입(매매 화면 배율), 아니면 판정 바로 따라가기(날씨별/오토 배율)
function manualLev(m, fromUi) {
  const M = manualCfg(); const a = S.settings.auto; const pro = S.settings.pro;
  let lev;
  if (M.levMode === 'fixed') lev = Number(M.lev) || a.lev;
  else if (M.levMode === 'weather' || !fromUi) lev = pro.on ? (pro.levByWeather[m.weather] || a.lev) : a.lev;
  else lev = ui.lev;
  return S.mode === 'live' ? Math.min(lev, LIMITS.maxLev) : lev; // 실전은 30배까지(오토와 같게)
}
const manualPct = (fromUi) => manualCfg().pct || (fromUi ? ui.pct : S.settings.auto.firstPct);
// 익절·손절 가격: 판정 거리 그대로(지금 가격 기준) 또는 설정한 ROE %
function manualExits(m, side, lev) {
  const M = manualCfg();
  const ap = anchorPlan(m);
  if (M.exit !== 'roe') return { tp: ap.tp, sl: ap.sl, how: '판정 손절·목표 거리 그대로(지금 가격 기준)' };
  return { tp: tpAt(ap.px, side, lev, M.tpPct), sl: slAt(ap.px, side, lev, M.slPct), how: `익절 ${M.tpPct}% · 손절 ${M.slPct}%(증거금 대비, ${lev}배)` };
}
const manualAgeOk = (m) => m && Date.now() - (m.decidedAt || 0) <= manualCfg().maxAgeMin * 60e3;
const manualConfOk = (m) => !m || (m.conf ?? 0) >= manualCfg().minConf;

// 같은 방향 포지션에 판정대로 추가 매수: 증거금 pct% 더 넣고, 익절·손절을 이번 판정(지금 가격 기준, 익절 2 : 손절 1)으로 다시 걸기
async function addByVerdict(sym, m, pct) {
  await act.addManual({ sym, pct });
  await refresh();
  const held = posOf(sym);
  const ap = manualExits(m, m.final, (held && held.lev) || S.settings.auto.lev);
  const inst = await S.market.instrument(sym);
  await S.client.setTpSl(sym, { tp: bybit.roundStep(ap.tp, inst.tick), sl: bybit.roundStep(ap.sl, inst.tick) });
  if (S.run && S.run.trades && S.run.trades[sym] && S.run.trades[sym].tp) { S.run.trades[sym].tp = +bybit.roundStep(ap.tp, inst.tick); S.run.trades[sym].sl = +bybit.roundStep(ap.sl, inst.tick); await saveRun(); }
  log('add', sym, `[회의] ${short(sym)} 판정대로 추가 매수 · 익절 ${fmtPrice(ap.tp)} · 손절 ${fmtPrice(ap.sl)}`);
  await refresh();
}

// 회의 판정이 롱/숏이면 바로 자동 진입(설정: 끔 / 모의만 / 모의+실전)
async function followVerdict(m) {
  const mode = S.settings.auto.follow || 'paper';
  if (!m || !m.plan || m.final === 'flat' || !S.client) return;
  if (mode === 'off' || (mode === 'paper' && S.mode !== 'paper')) return;
  const sym = m.sym;
  const held = posOf(sym);
  // 이미 포지션이 있으면: 같은 방향 판정 → 추가 매수, 반대 방향 → 건너뜀
  if (!manualConfOk(m)) { log('info', sym, `${short(sym)} 확신도 ${m.conf}%라 판정 바로 진입 안 함(회의 진입 설정 ${manualCfg().minConf}% 이상)`); return; }
  if (held && held.side !== m.final) { toast(`${short(sym)} 반대 방향(${held.side === 'long' ? '롱' : '숏'}) 포지션이 있어서 판정 진입은 건너뛰었어요`, true); log('info', sym, `${short(sym)} 반대 방향 포지션이 있어 판정 진입 건너뜀`); return; }
  const lev = manualLev(m, false);
  const pct = manualPct(false);
  const ap = anchorPlan(m);
  const ex = manualExits(m, m.final, lev);
  // 판정 뒤 가격이 손절 거리의 절반 넘게 불리하게 움직였으면 판정이 낡은 것 — 진입하지 않음
  if (ap.moved < -ap.slPct / 2) {
    toast(`${short(sym)} 판정 뒤 가격이 ${ap.moved.toFixed(2)}% 불리하게 움직여서 자동 진입을 건너뛰었어요`, true);
    log('info', sym, `${short(sym)} 판정 뒤 가격이 불리하게 움직여 자동 진입 건너뜀(${ap.moved.toFixed(2)}%)`);
    return;
  }
  try {
    if (held) {
      await addByVerdict(sym, m, pct);
      toast(`판정대로 추가 매수했어요 — ${short(sym)} ${m.final === 'long' ? '롱' : '숏'}${S.mode === 'paper' ? ' (모의)' : ''}`);
      return;
    }
    await act.openManual({ sym, side: m.final, pct, lev, tpPrice: ex.tp, slPrice: ex.sl, src: 'office' });
    toast(`판정대로 자동 진입했어요 — ${short(sym)} ${m.final === 'long' ? '롱' : '숏'}${S.mode === 'paper' ? ' (모의)' : ''}`);
    await refresh();
  } catch (e) {
    toast(`판정 자동 진입 실패: ${bybit.explain(e)}`, true);
    log('err', sym, `판정 자동 진입 실패: ${bybit.explain(e)}`);
  }
}

function renderOffice() {
  if (!officeView) {
    officeView = createOfficeView($('#panel-office'), {
      getSym: () => ui.sym,
      setSym: (x) => { ui.sym = x; store.lsSet('sym', x); },
      meetingData,
      onVerdict: followVerdict,
      newsFor: cloud.OFF ? null : newsFor, // 뉴스는 서버가 받아 줌 — 서버가 없으면 뉴스 칸을 안 보여 줌
      history: async () => ({ ...(await tradeHistory(500)), stats: tradeStats }),
    });
  }
  officeView.render();
}

function updateOffice(what) {
  if (!officeView || $('#panel-office').hidden) return;
  officeView.update(what);
}

// ── 트레이딩 ──────────────────────────────────────────────────
function renderTrade() {
  const root = $('#panel-trade');
  if (!root.dataset.built) {
    root.dataset.built = '1';
    root.innerHTML = `
      <div id="balcard"></div>
      <div class="coin-row" id="coins"></div>
      <div class="px-head" id="pxhead"></div>
      <div class="chart-tools"><div class="ptabs tf" id="tfs"></div><div class="ind-row" id="inds"></div><div class="src dim" id="chartsrc"></div></div>
      <div class="chart-box ${ui.ind.rsi ? 'tall' : ''}" id="chartbox"><canvas id="chart"></canvas></div>
      <div id="verdictmini"></div>
      <div id="poscard"></div>
      <div id="ordercard"></div>
      <div id="autocard"></div>
      <div id="others"></div>`;
    chart = createChart($('#chart'));
    $('#coins').onclick = (e) => {
      const b = e.target.closest('[data-sym]');
      if (!b || b.disabled) return;
      ui.sym = b.dataset.sym;
      store.lsSet('sym', ui.sym);
      renderTrade();
    };
    root.addEventListener('click', onTradeClick);
    root.addEventListener('input', onTradeInput);
    root.addEventListener('pointerdown', (e) => { if (e.target.type === 'range') ui.drag = true; });
    window.addEventListener('pointerup', () => { ui.drag = false; });
    window.addEventListener('pointercancel', () => { ui.drag = false; });
    $('#tfs').onclick = (e) => {
      const b = e.target.closest('[data-tf]');
      if (!b) return;
      ui.tf = b.dataset.tf; store.lsSet('tf', ui.tf); renderTools(); drawChart();
    };
    $('#inds').onclick = (e) => {
      const b = e.target.closest('[data-ind]');
      if (!b) return;
      ui.ind = { ...ui.ind, [b.dataset.ind]: !ui.ind[b.dataset.ind] };
      store.lsSet('ind', ui.ind); savePrefs();
      $('#chartbox').classList.toggle('tall', !!ui.ind.rsi);
      renderTools(); drawChart();
    };
  }
  renderTools();
  renderBal();
  renderCoinChips();

  renderPxHead();
  drawChart();
  renderPos();
  updateRoe();
  renderOrder();
  renderAuto();
  renderOthers();
}

function renderPxHead() {
  const el = $('#pxhead');
  if (!el) return;
  const t = S.tickers[ui.sym] || {};
  const a = S.analysis[ui.sym];
  const w = a ? WEATHER[a.weather.tier] : null;
  el.innerHTML = `<span class="pxl"><b>${short(ui.sym)} <small>${tick(ui.sym)}/USDT</small></b><span class="big">${t.last ? fmtPrice(t.last) : '…'}</span><span class="pct ${(t.pct || 0) >= 0 ? 'up' : 'down'}">${t.pct !== undefined ? `${t.pct >= 0 ? '+' : ''}${t.pct.toFixed(2)}%` : ''}</span>${w ? `<span class="wx" title="${esc(w.desc)}">${w.icon} ${esc(w.name)}</span>` : ''}${a ? `<span class="rsi">RSI ${a.rsi.toFixed(0)}</span>` : ''}</span>`;
}

// 잔액 카드 — 계좌 값(10초마다) + 현재가로 모든 포지션 손익을 실시간 합산
function balTotals() {
  const w = S.wallet;
  if (!w) return null;
  let upl = 0;
  let im = 0;
  S.positions.forEach((p) => { const lp = livePnl(p); upl += lp.upl; im += p.im || 0; });
  const base = w.equity - (w.upl || 0);
  return { equity: base + upl, available: w.available, used: im, upl, pct: im ? (upl / im) * 100 : 0, n: S.positions.length };
}
function renderBal() {
  const el = $('#balcard');
  if (!el) return;
  if (!S.client) { el.innerHTML = '<div class="balcard"><span class="dim">실전 키가 연결되지 않았어요</span></div>'; return; }
  const paperMode = S.mode === 'paper';
  const t = balTotals();
  if (!t) { el.innerHTML = `<div class="balcard ${paperMode ? 'paper' : 'live'}"><div class="bc-sub">${esc(S.err || '잔액 불러오는 중…')}</div></div>`; return; }
  const cls = t.upl > 0 ? 'up' : t.upl < 0 ? 'down' : '';
  el.innerHTML = `<div class="balcard ${paperMode ? 'paper' : 'live'}">
    <div class="bc-h"><b>${paperMode ? '모의 투자 잔액' : '실전 잔액'}</b>${paperMode ? '<span class="tag">모의</span>' : '<span class="tag live">실제 돈</span>'}</div>
    <div class="bc-main" id="bceq">${money(t.equity)} <small>${unit()}</small></div>
    <div class="bc-grid">
      <div><small>사용 가능</small><b>${money(t.available)}</b></div>
      <div><small>포지션 증거금</small><b>${money(t.used)}</b></div>
      <div class="${cls}"><small>전체 손익</small><b id="bcupl">${t.n ? usd(t.upl, true) : '-'}</b></div>
      <div class="${cls}"><small>전체 손익률</small><b id="bcpct">${t.n ? `${signed(t.pct, 2)}%` : '-'}</b></div>
    </div>
    <div class="bc-foot">${t.n ? `열린 포지션 ${t.n}개 · 모든 종목 합계 · 손익률은 증거금 대비` : '열린 포지션 없음'}</div>
  </div>`;
}

function renderTools() {
  $('#tfs').innerHTML = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1H']].map(([v, l]) => `<button type="button" class="${ui.tf === v ? 'on' : ''}" data-tf="${v}">${l}</button>`).join('');
  const inds = [...Object.entries(LINES).map(([k, v]) => [k, v.name]), ['bb', '볼린저'], ['vol', '거래량'], ['rsi', 'RSI']];
  $('#inds').innerHTML = inds.map(([k, n]) => `<button type="button" class="ind ${ui.ind[k] ? 'on' : ''}" data-ind="${k}">${n}</button>`).join('');
  $('#chartsrc').textContent = `${short(ui.sym)}(${tick(ui.sym)}/USDT) 무기한 · 바이비트 실시간 시세 · ${{ 1: '1분봉', 5: '5분봉', 15: '15분봉', 60: '1시간봉' }[ui.tf]}`;
  renderPosBox();
}

// 차트 아래 박스: 포지션이 있으면 평단·손절·목표 + 별도 손익 칸(진입 시각·넣은 금액·손익 $·손익 %),
// 없으면 마지막 회의 판정(진입·손절·목표와 진입가 대비 현재 %)
const usd = (v, sign = false) => `${sign ? (v >= 0 ? '+' : '-') : (v < 0 ? '-' : '')}$${money(Math.abs(v))}`;
// 진입 시각: 실전 바이비트 createdTime은 예전 값(그 종목을 처음 거래한 때)일 때가 있어
// 오토가 연 거래면 그 시각, 아니면 이 기기가 처음 본 때를 씀
function openedAtOf(p) {
  if (S.mode !== 'live') return p.openedAt;
  const c = [];
  const t = S.run && S.run.env === 'live' && S.run.trades && S.run.trades[p.symbol];
  if (t && t.side === p.side && t.openedAt) c.push(t.openedAt); // 오토가 처음 진입한 때(추가 매수는 lastAddAt이라 안 바뀜)
  const sv = cloud.enabled() && cloud.livePos() && cloud.livePos()[p.symbol];
  if (sv && !sv.gone && sv.side === p.side && sv.seenAt) c.push(sv.seenAt); // 서버가 처음 본 때
  const seen = cw.seenAt(p.symbol);
  if (seen) c.push(seen); // 이 기기가 처음 본 때
  return c.length ? Math.min(...c) : p.openedAt;
}
function whenText(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  const t = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toDateString() === new Date().toDateString() ? t : `${d.getMonth() + 1}/${d.getDate()} ${t}`;
}
function renderPosBox() {
  const vm = $('#verdictmini');
  if (!vm) return;
  const p = posOf(ui.sym);
  const m = S.meets[ui.sym] || null;
  let d = null;
  if (p) d = { label: `내 포지션 · ${p.lev}배`, side: p.side, entry: p.avg, sl: p.sl, tp: p.tp };
  const age = m ? Date.now() - (m.decidedAt || 0) : 0;
  const ago = m ? (age < 60e3 ? '방금' : age < 3600e3 ? `${Math.floor(age / 60e3)}분 전` : `${Math.floor(age / 3600e3)}시간 전`) : '';
  const stale = m ? !manualAgeOk(m) : false; // 회의 진입 설정의 '판정 유효 시간'(기본 30분)이 지난 판정으로는 진입 버튼을 안 보임
  const lowConf = m && !manualConfOk(m); // 회의 진입 설정의 최소 확신도보다 낮으면 진입·추가 버튼 숨김
  const passed = isPassed(ui.sym, m);
  // 포지션 없이 유효 시간 지난 판정은 박스째 숨김(차트 진입·손절·목표선도)
  if (!p && m && stale) { vm.innerHTML = ''; return; }
  if (!p && m && m.plan && passed) {
    vm.innerHTML = `<div class="pbox v-flat"><div class="pbox-h"><b class="pbox-side">패스</b><span>회의 판정(${ago}) ${m.final === 'long' ? '롱' : '숏'} — 이번 판정은 넘겼어요</span></div></div><button type="button" class="btn ghost" data-act="unpass">되돌리기</button>`;
    return;
  }
  if (!p && m && m.plan) d = { label: `회의 판정(${ago}) · 아직 진입 안 함`, side: m.final, entry: m.plan.entry, sl: m.plan.sl, tp: m.plan.tp };
  else if (!p && m) {
    vm.innerHTML = `<div class="pbox v-flat"><div class="pbox-h"><b class="pbox-side">관망</b><span>회의 판정(${ago}) · ${esc(m.summary)}</span></div></div>`;
    return;
  }
  if (!d) { vm.innerHTML = ''; return; }
  const pc = (v) => (v ? `${(((v / d.entry) - 1) * 100) >= 0 ? '+' : ''}${(((v / d.entry) - 1) * 100).toFixed(2)}%` : '');
  let extra = '';
  if (p) {
    const lp = livePnl(p);
    const cls = lp.upl >= 0 ? 'up' : 'down';
    const fmAdd = S.settings.auto.follow || 'paper';
    const autoAdd = fmAdd === 'all' || (fmAdd === 'paper' && S.mode === 'paper');
    // 오토가 관리하는 포지션이면 수동 추가 버튼은 안 보임(추가 매수는 오토가 조건 확인 뒤 알아서)
    const autoManaged = !!(S.run && S.run.on && S.run.trades && S.run.trades[ui.sym] && (S.run.env || 'paper') === S.mode);
    const canAdd = m && m.plan && m.final === p.side && !stale && !lowConf && !autoAdd && !passed && !autoManaged;
    extra = `<div class="pnlcard ${cls}"><div class="pnl-h">손익 현황${S.mode === 'paper' ? ' <span class="tag">모의</span>' : ''}</div>
      <div class="pnl-row">
        <div><small>진입 시각</small><b>${whenText(openedAtOf(p))}</b></div>
        <div><small>넣은 금액</small><b>${usd(p.im)}</b></div>
        <div class="${cls}" id="pnlusdc"><small>손익 금액</small><b id="pnlusd">${usd(lp.upl, true)}</b></div>
        <div class="${cls}" id="pboxnow"><small>손익률</small><b id="pnlpct">${signed(lp.roe, 2)}%</b></div>
      </div></div>${canAdd ? `<div class="follow-row"><button type="button" class="btn big ${p.side}" data-act="follow">회의 판정(${ago})대로 추가 매수 (${p.side === 'long' ? '롱' : '숏'})</button><button type="button" class="btn big pass" data-act="pass">패스</button></div>
      <p class="dim small center">증거금 ${manualPct(true)}% 더 넣고, 익절·손절을 다시 걸어요 — ${manualExits(m, p.side, p.lev).how}</p>` : ''}`;
  } else {
    const t = S.tickers[ui.sym];
    const px = (t && t.last) || m.price;
    const mv = ((px / m.plan.entry) - 1) * 100 * (m.final === 'long' ? 1 : -1);
    d.mv = mv;
    const fm = S.settings.auto.follow || 'paper';
    const autoOn = fm === 'all' || (fm === 'paper' && S.mode === 'paper');
    const autoSym = !!(S.run && S.run.on && (S.run.env || 'paper') === S.mode && (S.run.symbols || []).includes(ui.sym));
    const mLev = manualLev(m, true);
    extra = autoOn ? '' : autoSym ? autoWhy(ui.sym) : stale ? `<p class="dim small center">${manualCfg().maxAgeMin}분 넘은 판정이라 진입 버튼을 숨겼어요 — 사무실에서 회의를 다시 열어주세요</p>` : lowConf ? `<p class="dim small center" id="lowconf">확신도 ${m.conf}%라 진입 버튼을 숨겼어요 — 회의 진입 설정에서 ${manualCfg().minConf}% 이상만 진입하게 했어요</p>` : `<div class="follow-row"><button type="button" class="btn big ${m.final}" data-act="follow">이 판정대로 ${S.mode === 'paper' ? '모의 ' : ''}진입 (${m.final === 'long' ? '롱' : '숏'})</button><button type="button" class="btn big pass" data-act="pass">패스</button></div>
      <p class="dim small center" id="mplan">증거금 ${manualPct(true)}% · ${mLev}배 · ${manualExits(m, m.final, mLev).how}</p>`;
    if (autoOn) d.label = '회의 판정 · 지금 이 종목 포지션 없음';
  }
  vm.innerHTML = `<div class="pbox v-${d.side}"><div class="pbox-h"><b class="pbox-side">${d.side === 'long' ? 'LONG' : 'SHORT'}</b><span>${esc(d.label)}${Number.isFinite(d.mv) ? ` · 판정가 대비 <b id="pbmv">${signed(d.mv, 2)}%</b>` : ''}</span></div>
    <div class="pbox-row three">
      <div class="pc"><small>${p ? '평단' : '진입'}</small><b>${fmtPrice(d.entry)}</b></div>
      <div class="pc sl"><small>손절 <i>${pc(d.sl)}</i></small><b>${d.sl ? fmtPrice(d.sl) : '없음'}</b></div>
      <div class="pc tp"><small>목표 <i>${pc(d.tp)}</i></small><b>${d.tp ? fmtPrice(d.tp) : '없음'}</b></div>
    </div></div>${extra}`;
}

// 시세가 바뀔 때는 숫자만 바꿈(버튼을 다시 그리면 손가락 터치가 씹힘)
function livePosBox() {
  const p = posOf(ui.sym);
  if (p && $('#pnlpct')) {
    const lp = livePnl(p);
    const cls = lp.upl >= 0 ? 'up' : 'down';
    $('#pnlusd').textContent = usd(lp.upl, true);
    $('#pnlpct').textContent = `${signed(lp.roe, 2)}%`;
    $('#pnlusdc').className = cls; $('#pboxnow').className = cls;
    const card = document.querySelector('.pnlcard'); if (card) card.className = `pnlcard ${cls}`;
    return;
  }
  const m = S.meets[ui.sym] || null;
  if (!p && m && m.plan && $('#pbmv')) {
    const t = S.tickers[ui.sym];
    const px = (t && t.last) || m.price;
    $('#pbmv').textContent = `${signed(((px / m.plan.entry) - 1) * 100 * (m.final === 'long' ? 1 : -1), 2)}%`;
    return;
  }
  renderPosBox();
}

async function drawChart() {
  if (!chart || $('#panel-trade').hidden) return;
  const sym = ui.sym;
  let bars;
  if (ui.tf === '5') {
    bars = (S.bars[sym] || []).slice();
    const live = S.live[sym] ? { ...S.live[sym] } : null;
    const tk = S.tickers[sym];
    if (live && tk && tk.last) { live.c = tk.last; live.h = Math.max(live.h, tk.last); live.l = Math.min(live.l, tk.last); }
    if (live) bars.push(live);
  } else {
    try {
      bars = (await tfBars(sym, ui.tf)).slice();
      const c = tfCache[`${sym}:${ui.tf}`];
      if (c && c.live) {
        const tk = S.tickers[sym];
        const ms = Number(ui.tf) * 60e3;
        let lv = { ...c.live };
        // 받아 둔 진행 중 봉의 시간이 지났으면 닫고 새 봉을 현재가로 시작(1분봉이 캐시 사이에도 맞게 움직이도록)
        for (let k = 0; k < 120 && Date.now() >= lv.t + ms; k += 1) {
          bars.push(lv);
          const o = lv.c;
          lv = { t: lv.t + ms, o, h: o, l: o, c: o, v: 0 };
        }
        if (tk && tk.last) { lv.c = tk.last; lv.h = Math.max(lv.h, tk.last); lv.l = Math.min(lv.l, tk.last); }
        bars.push(lv);
      }
    } catch { bars = []; }
    if (sym !== ui.sym) return;
  }
  const m = S.meets[sym] || null;
  chart.set(bars, posOf(sym), { on: ui.ind, tf: ui.tf, plan: m && m.plan && !isPassed(sym, m) && manualAgeOk(m) ? m.plan : null });
}

function updateRoe() {
  const el = $('#roebig');
  const p = posOf(ui.sym);
  if (!el || !p) return;
  const lp = livePnl(p);
  el.className = `roe-big ${lp.roe >= 0 ? 'up' : 'down'}`;
  el.innerHTML = `<b>${signed(lp.roe, 2)}%</b><span>${signed(lp.upl)}</span><small>증거금 대비 수익률 · 손익 단위 ${unit()} · 가격 ${signed(lp.move, 2)}%</small>`;
  const m = $('#pmark');
  if (m) m.textContent = fmtPrice(lp.mark);
  // 이미 넘은 수익률의 익절 버튼은 흐리게(바이비트가 받지 않음)
  document.querySelectorAll('#poscard [data-act=tp]').forEach((b) => { const v = Number(b.dataset.v); b.disabled = v > 0 && v <= lp.roe; });
  document.querySelectorAll('#poscard [data-act=slr]').forEach((b) => { const v = Number(b.dataset.v); b.disabled = v > 0 && v <= -lp.roe; }); // 이미 넘은 손실률
}

function renderPos() {
  const el = $('#poscard');
  if (ui.drag && el.contains(document.activeElement)) return; // 슬라이더 끄는 중
  const p = posOf(ui.sym);
  if (!p) { el.innerHTML = ''; return; }
  const lp = livePnl(p);
  const mine = S.run && S.run.trades && S.run.trades[ui.sym];
  el.innerHTML = `<section class="card pos ${p.side}">
    <div class="card-h"><b>${p.side === 'long' ? '롱' : '숏'} ${p.lev}배</b>${mine ? `<span class="tag">${mine.adopted ? '오토(이어받음)' : `오토 ${entryNo(mine)}차`}</span>` : '<span class="tag dim">직접</span>'}</div>
    <div class="roe-big" id="roebig"></div>
    <div class="grid4">
      <div><small>수량</small>${p.size}</div><div><small>평단</small>${fmtPrice(p.avg)}</div>
      <div><small>증거금</small>${money(p.im)}</div><div><small>현재가</small><span id="pmark">${fmtPrice(lp.mark)}</span></div>
      <div><small>익절</small>${p.tp ? fmtPrice(p.tp) : '없음'}</div><div><small>손절</small>${p.sl ? fmtPrice(p.sl) : '없음'}</div>
      <div><small>청산가</small>${p.liq ? fmtPrice(p.liq) : '-'}</div><div></div>
    </div>
    <div class="lbl">익절 다시 걸기 (평단 기준 수익률)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip" data-act="tp" data-v="${v}"${v <= lp.roe ? ' disabled' : ''}>${v}%</button>`).join('')}<button type="button" class="chip" data-act="tp" data-v="0">없앰</button></div>
    <div class="lbl">손절 다시 걸기 (평단 기준 손실률)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip" data-act="slr" data-v="${v}"${v <= -lp.roe ? ' disabled' : ''}>${v}%</button>`).join('')}<button type="button" class="chip" data-act="slr" data-v="0">없앰</button></div>
    <div class="lbl">추가 진입 (사용 가능 잔고의)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip" data-act="add" data-v="${v}">${v}%</button>`).join('')}</div>
    <div class="lbl">닫기</div>
    <div class="chips">${PCTS.slice(0, -1).map((v) => `<button type="button" class="chip" data-act="close" data-v="${v}">${v}%</button>`).join('')}<button type="button" class="chip danger" data-act="close" data-v="100">전부 닫기</button></div>
    <div class="lbl">손절가 직접</div>
    <div class="row2"><input id="slin" inputmode="decimal" placeholder="${p.sl ? fmtPrice(p.sl) : '가격 입력'}"><button type="button" class="btn" data-act="sl">손절 걸기</button></div>
  </section>`;
}

function renderOrder() {
  const el = $('#ordercard');
  if (ui.drag && el.contains(document.activeElement)) return; // 슬라이더 끄는 중
  if (posOf(ui.sym)) { el.innerHTML = ''; return; }
  el.innerHTML = `<section class="card">
    <div class="seg"><button type="button" class="${ui.side === 'long' ? 'on long' : ''}" data-act="side" data-v="long">롱 (오를 때)</button>
      <button type="button" class="${ui.side === 'short' ? 'on short' : ''}" data-act="side" data-v="short">숏 (내릴 때)</button></div>
    <div class="lbl">배율 <b id="levv">${ui.lev}배</b></div>
    <input type="range" id="levr" min="1" max="100" value="${ui.lev}">
    <div class="lbl">증거금 (사용 가능 잔고의)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip ${ui.pct === v ? 'on' : ''}" data-act="pct" data-v="${v}">${v}%</button>`).join('')}</div>
    <div class="lbl">익절 (증거금 대비 수익률)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip ${ui.tp === v ? 'on' : ''}" data-act="tpp" data-v="${v}">${v}%</button>`).join('')}<button type="button" class="chip ${ui.tp === 0 ? 'on' : ''}" data-act="tpp" data-v="0">없음</button></div>
    <div class="lbl">손절 (증거금 대비 손실률)</div>
    <div class="chips">${PCTS.map((v) => `<button type="button" class="chip ${ui.sl === v ? 'on' : ''}" data-act="slp" data-v="${v}">${v}%</button>`).join('')}<button type="button" class="chip ${!ui.sl ? 'on' : ''}" data-act="slp" data-v="0">없음</button></div>
    <div class="preview" id="preview">…</div>
    <button type="button" class="btn big ${ui.side}" data-act="order">${S.client ? `${short(ui.sym)} ${ui.side === 'long' ? '롱' : '숏'} 시장가 주문${S.mode === 'paper' ? ' (모의)' : ''}` : '키 연결하고 주문하기'}</button>
  </section>`;
  updatePreview();
}

async function updatePreview() {
  const el = $('#preview');
  if (!el || !S.client || !S.wallet) { if (el) el.textContent = S.client ? '잔고 불러오는 중…' : '바이비트 API 키를 연결하면 주문할 수 있어요'; return; }
  try {
    const p = await act.preview({ sym: ui.sym, pct: ui.pct, lev: ui.lev });
    if (ui.lev > p.inst.maxLev) { ui.lev = p.inst.maxLev; }
    const tp = ui.tp ? tpPrice(p.px, ui.side, Math.min(ui.lev, p.inst.maxLev), ui.tp) : 0;
    const sl = ui.sl ? fixedSlPrice(p.px, ui.side, Math.min(ui.lev, p.inst.maxLev), ui.sl) : 0;
    el.textContent = p.tooSmall
      ? `잔고가 적어요 — 최소 수량 ${p.minQty}개 (증거금 약 ${money(p.minQty * p.px / ui.lev)} ${unit()})`
      : `증거금 ${money(p.used)} ${unit()} × ${Math.min(ui.lev, p.inst.maxLev)}배 = 약 ${money(p.notional)} ${unit()} (${p.qty.toFixed(6).replace(/\.?0+$/, '')}개)${tp ? ` · 익절 ${fmtPrice(tp)}` : ''}${sl ? ` · 손절 ${fmtPrice(sl)}` : ''} · 최대 ${p.inst.maxLev}배`;
  } catch (e) {
    el.textContent = bybit.explain(e);
  }
}

// 시장 쉬는 시간 안내(주말·매일 1시간) — 오토는 이때 새 진입·추가 매수를 쉼
function kstHm(ms) { const d = new Date(ms + 9 * 3600e3); return `${['일', '월', '화', '수', '목', '금', '토'][d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; }
function mktLine(a) {
  const syms = (S.run && S.run.on && S.run.symbols) || a.symbols || [];
  const shut = syms.map((c) => [c, marketClosed(Date.now(), 15, c)]).filter(([, w]) => w);
  if (!shut.length) return '';
  const what = shut.map(([c, w]) => `${short(c)} ${CLOSED_TXT[w]}(${kstHm(nextOpen(Date.now(), 15, c))}에 열림)`).join(' · ');
  return `<p class="warn small" id="mkt-closed">🌙 지금 쉬는 시장: ${what} — ${a.mktHours === false ? '쉬는 시간에도 진입해요(설정에서 끔)' : '이 종목들은 새 진입·추가 매수를 쉬어요'} · 시간은 한국 시간</p>`;
}
function renderAuto() {
  const el = $('#autocard');
  const a = S.settings.auto;
  const run = S.run && S.run.on && (S.run.env || 'paper') === S.mode; // 지금 보는 모드(모의/실전)의 오토만
  const other = S.run && S.run.on && !run; // 다른 모드에서 도는 오토(예: 실전 화면에서 본 모의 오토)
  const pro = S.settings.pro.on;
  let body;
  if (run) {
    const left = Math.max(0, S.run.until - Date.now());
    const trades = Object.entries(S.run.trades || {});
    const ownN = trades.filter(([, t]) => !t.adopted).length; // 이어받은 회의 포지션은 오토 횟수에 안 셈
    const elsewhere = S.run.env === 'live' && S.run.runner !== 'server' && S.run.device && S.run.device !== DEVICE_ID && Date.now() - (S.run.hb || 0) <= 180e3;
    body = `<p class="st on">⚡ 오토 모드 중 — ${S.run.symbols.map(short).join('·')} · ${TF_NAME[a.tf || '5']}</p>
      ${elsewhere ? `<p class="dim small">📱 ${esc(S.run.deviceName || '다른 기기')}에서 돌리는 중 — 이 기기는 보기만 해요. 그 기기가 3분 넘게 꺼져 있으면 이 기기가 이어받아요(이 앱이 켜져 있을 때).</p>` : S.run.env === 'live' && S.run.runner !== 'server' ? `<p class="dim small">📱 실전 오토는 이 기기가 돌려요 — 앱을 꺼 두면 멈춰 있다가, 다른 기기가 켜져 있으면 그 기기가 이어받아요.</p>${cloud.enabled() ? '' : `<p class="warn" id="dup-warn">${DUP_WARN}</p>`}` : ''}
      <p class="dim">${runForTxt(S.run)} 실행 중 · 오늘 ${(S.run.day === engine.kstDay() ? S.run.count : 0) + ownN}/${S.run.maxTrades}회(끝남 ${S.run.day === engine.kstDay() ? S.run.count : 0} · 진행 ${ownN}${trades.length > ownN ? ` · 이어받음 ${trades.length - ownN}` : ''}) · 횟수는 매일 0시에 새로 · ${S.run.until > 0 ? `남은 시간 ${Math.floor(left / 3600e3)}시간 ${Math.floor((left % 3600e3) / 60e3)}분` : '끄기 전까지 계속'}${pro ? ' · 날씨별 배율' : ''}</p>
      ${S.run.pauseUntil && S.run.pauseUntil > Date.now() ? `<p class="warn" id="brake-on">⏸ 손실 브레이크 — 한국 시간 ${new Date(S.run.pauseUntil + 9 * 3600e3).toISOString().slice(11, 16)}까지 새 진입을 쉬어요(열린 포지션 관리는 계속)</p>
      <button type="button" class="btn ghost" data-act="brakeoff" id="brake-off">손실 브레이크 풀기</button>` : ''}
      <p class="dim">${autoSummary(a)}</p>
      ${mktLine(a)}
      ${a.btcAlign !== false && S.run.symbols.some((x) => engine.marketNow(x) !== undefined) ? `<p class="dim small">15분 흐름: ${S.run.symbols.filter((x) => engine.marketNow(x) !== undefined).map((x) => `${short(x)} ${{ up: '오름(롱만)', down: '내림(숏만)' }[engine.marketNow(x)] || '애매(양쪽)'}`).join(' · ')}</p>` : ''}
      ${trades.length ? `<p>${trades.map(([s, t]) => `${short(s)} ${t.side === 'long' ? '롱' : '숏'} ${t.adopted ? '이어받음' : `${entryNo(t)}차`}${t.web && t.web.n > 1 ? ` · 거미줄 ${t.web.done}/${t.web.n}칸` : ''}`).join(' · ')}</p>` : '<p class="dim">신호 기다리는 중</p>'}
      ${!sync.isLeader() ? `<p class="warn">⇄ 지금 ${esc(sync.info.other || '다른 기기')}에서 오토 모드가 돌고 있어요. 이 기기는 보기만 해요. 여기서 주문하거나 멈추면 이 기기가 넘겨받아요.</p>` : ''}
      ${serverRuns() ? `<p class="dim">☁ 24시간 서버가 1분마다 판단해요 — 폰·패드를 꺼도 계속돼요 · ${beatText()}</p>` : `<p class="warn">이 화면을 켜 두세요. 화면이 꺼지거나 다른 앱으로 가면 새 진입·추가 진입을 하지 않아요(바이비트에 걸린 익절·손절은 그대로 작동).</p>`}
      <button type="button" class="btn danger" data-act="autostop">오토 모드 멈추기</button>`;
  } else {
    body = `${other ? `<p class="dim small">⚡ ${(S.run.env || 'paper') === 'live' ? '실전' : '모의'} 오토가 ${serverRuns() || S.run.runner === 'server' ? '서버에서 ' : ''}돌고 있어요(오늘 ${S.run.day === engine.kstDay() ? S.run.count : 0}/${S.run.maxTrades}회). 여기서 ${S.mode === 'live' ? '실전' : '모의'} 오토를 켜면 그 오토는 멈추고 바뀌어요.</p>` : ''}
      <p class="dim">${TF_NAME[a.tf || '5']} · ${a.symbols.map(short).join('·')} · ${autoSummary(a)}</p>
      <div class="row2"><button type="button" class="btn ghost" data-act="autoset">설정</button><button type="button" class="btn ghost" data-act="btgo">백테스트</button>
      <button type="button" class="btn primary" data-act="autostart">오토 모드 켜기</button></div>`;
  }
  el.innerHTML = `<section class="card auto"><div class="card-h"><b>오토 모드</b><span class="tag">${{ office: '회의 판정', both: '규칙+회의' }[S.settings.auto.source] || '지표 신호'}</span></div>${body}</section>`;
}

function renderOthers() {
  const el = $('#others');
  const others = S.positions.filter((p) => p.symbol !== ui.sym);
  el.innerHTML = others.length ? `<section class="card"><div class="card-h"><b>다른 포지션</b></div>
    ${others.map((p) => `<button type="button" class="other" data-sym2="${esc(p.symbol)}"><b>${esc(short(p.symbol))}</b> ${p.side === 'long' ? '롱' : '숏'} ${p.lev}배 <span class="${livePnl(p).roe >= 0 ? 'up' : 'down'}">${signed(livePnl(p).roe, 1)}% · ${signed(livePnl(p).upl)}</span></button>`).join('')}</section>` : '';
}

function onTradeInput(e) {
  if (e.target.id === 'levr') {
    ui.lev = Number(e.target.value);
    store.lsSet('lev', ui.lev); savePrefs();
    $('#levv').textContent = `${ui.lev}배`;
    clearTimeout(onTradeInput.h);
    onTradeInput.h = setTimeout(updatePreview, 200);

  }
}

async function onTradeClick(e) {
  const o = e.target.closest('[data-sym2]');
  if (o) { ui.sym = o.dataset.sym2; renderTrade(); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const v = Number(b.dataset.v);
  switch (b.dataset.act) {
    case 'side': ui.side = b.dataset.v; renderOrder(); break;
    case 'pct': ui.pct = v; store.lsSet('pct', v); savePrefs(); renderOrder(); break;
    case 'tpp': ui.tp = v; store.lsSet('tp', v); savePrefs(); renderOrder(); break;
    case 'slp': ui.sl = v; store.lsSet('sl', v); savePrefs(); renderOrder(); break;
    case 'order': {
      if (!S.client) { go('keys'); return; }
      let p;
      try { p = await act.preview({ sym: ui.sym, pct: ui.pct, lev: ui.lev }); } catch (err) { toast(bybit.explain(err), true); return; }
      const ok = await confirmSheet(`${short(ui.sym)} ${ui.side === 'long' ? '롱' : '숏'} 주문`, [
        `증거금 ${money(p.used)} ${unit()} · ${Math.min(ui.lev, p.inst.maxLev)}배`,
        `포지션 크기 약 ${money(p.notional)} ${unit()}`,
        ui.tp ? `익절: 증거금 대비 +${ui.tp}%` : '익절 없음',
        ui.sl ? `손절: 증거금 대비 -${ui.sl}%` : '손절 없음',
        S.mode === 'paper' ? '모의 투자 — 실제 돈은 쓰지 않아요. 지금 시세로 바로 체결돼요.' : '실전 바이비트 계정에서 실제 돈으로 바로 체결돼요.',
      ], '주문하기');
      if (ok) guard(() => act.openManual({ sym: ui.sym, side: ui.side, pct: ui.pct, lev: ui.lev, tpPct: ui.tp, slPct: ui.sl }), '주문했어요');
      break;
    }
    case 'pass': case 'unpass': {
      const m = S.meets[ui.sym];
      if (!m) break;
      ui.passed = { ...(ui.passed || {}) };
      if (b.dataset.act === 'pass') ui.passed[ui.sym] = m.decidedAt; else delete ui.passed[ui.sym];
      store.lsSet('passed', ui.passed); savePrefs();
      if (b.dataset.act === 'pass') { log('info', ui.sym, `${short(ui.sym)} 회의 판정(${m.final === 'long' ? '롱' : '숏'}) 패스`); toast('이번 판정은 패스했어요'); }
      renderTrade();
      break;
    }
    case 'follow': {
      const m = S.meets[ui.sym] || null;
      if (!m || !m.plan) return;
      if (!manualAgeOk(m)) { toast(`${manualCfg().maxAgeMin}분 넘은 판정이에요 — 회의를 다시 열어주세요`, true); return; }
      if (!manualConfOk(m)) { toast(`확신도 ${m.conf}%라 진입 안 해요(회의 진입 설정 ${manualCfg().minConf}% 이상)`, true); return; }
      if (!S.client) { go('keys'); return; }
      const held = posOf(ui.sym);
      if (held) {
        if (held.side !== m.final) { toast('판정과 반대 방향 포지션이에요', true); return; }
        const ap0 = manualExits(m, held.side, held.lev);
        if (await confirmSheet(`${short(ui.sym)} 판정대로 추가 매수`, [`증거금: 사용 가능 잔고의 ${manualPct(true)}%를 더 넣어요(배율 ${held.lev}배 그대로)`, `익절 ${fmtPrice(ap0.tp)} · 손절 ${fmtPrice(ap0.sl)}로 다시 걸어요(${ap0.how})`, S.mode === 'paper' ? '모의 투자 — 실제 돈은 쓰지 않아요.' : '실전 바이비트 계정에서 실제 돈으로 체결돼요.'], '추가 매수')) {
          guard(() => addByVerdict(ui.sym, m, manualPct(true)), '판정대로 추가 매수했어요');
        }
        break;
      }
      const mlev = manualLev(m, true); const mpct = manualPct(true); const mex = manualExits(m, m.final, mlev);
      const ok = await confirmSheet(`${short(ui.sym)} 판정대로 ${m.final === 'long' ? '롱' : '숏'} 진입`, [
        `증거금: 사용 가능 잔고의 ${mpct}% · ${mlev}배`,
        `손절 ${fmtPrice(mex.sl)} · 목표 ${fmtPrice(mex.tp)} (${mex.how})`,
        S.mode === 'paper' ? '모의 투자 — 실제 돈은 쓰지 않아요.' : '실전 바이비트 계정에서 실제 돈으로 체결돼요.',
      ], '진입하기');
      if (ok) { const ex = manualExits(m, m.final, mlev); guard(() => act.openManual({ sym: ui.sym, side: m.final, pct: mpct, lev: mlev, tpPrice: ex.tp, slPrice: ex.sl, src: 'office' }), '판정대로 진입했어요'); }
      break;
    }
    case 'tp': guard(() => act.setTpPct({ sym: ui.sym, tpPct: v }), v ? '익절을 걸었어요' : '익절을 없앴어요'); break;
    case 'add': {
      if (await confirmSheet(`${short(ui.sym)} 추가 진입`, [`사용 가능 잔고의 ${v}%를 같은 방향으로 더 넣어요.`, '추가 뒤 익절은 새 평단 기준으로 다시 거는 게 좋아요.'], '추가하기')) {
        guard(() => act.addManual({ sym: ui.sym, pct: v }), '추가했어요');
      }
      break;
    }
    case 'close': {
      if (await confirmSheet(`${short(ui.sym)} ${v >= 100 ? '전부' : `${v}%`} 닫기`, ['시장가로 바로 닫아요.'], '닫기', true)) {
        cw.markSelf(ui.sym);
        guard(() => act.closeManual({ sym: ui.sym, pct: v }), '닫았어요');
      }
      break;
    }
    case 'slr': guard(() => act.setSlPct({ sym: ui.sym, slPct: v }), v ? '손절을 걸었어요' : '손절을 없앴어요'); break;
    case 'sl': {
      const raw = $('#slin').value.replace(/,/g, '').trim();
      const price = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(price) || price < 0) { toast('가격을 숫자로 넣어주세요', true); return; }
      guard(() => act.setSlPrice({ sym: ui.sym, price }), price ? '손절을 걸었어요' : '손절을 없앴어요');
      break;
    }
    case 'autoset': go('auto'); break;
    case 'btgo': go('backtest'); break;
    case 'autostart': {
      if (!S.client) { go('keys'); return; }
      const a = S.settings.auto;
      const swap = S.run && S.run.on && (S.run.env || 'paper') !== S.client.env; // 다른 모드 오토가 도는 중
      // 서버에 로그인 안 한 기기에서 실전 오토: 서버(다른 기기)의 실전 오토와 같은 계좌를 같이 매매할 수 있음 → 경고
      const soloLive = S.client.env === 'live' && !cloud.enabled();
      const openPos = soloLive ? (S.positions || []).filter((p) => !(S.run && S.run.trades && S.run.trades[p.symbol])).map((p) => `${short(p.symbol)} ${p.side === 'long' ? '롱' : '숏'}`) : [];
      const ok = await confirmSheet('오토 모드 켜기', [
        ...(soloLive ? [DUP_WARN] : []),
        ...(openPos.length ? [`⚠ 지금 바이비트에 열린 포지션이 있어요(${openPos.join('·')}). 다른 곳의 오토가 연 것일 수 있어요.`] : []),
        ...(swap ? [`지금 돌고 있는 ${(S.run.env || 'paper') === 'live' ? '실전' : '모의'} 오토는 멈추고 ${S.client.env === 'live' ? '실전' : '모의'} 오토로 바뀌어요.`] : []),
        `${a.symbols.map(short).join('·')}에서 ${(a.source || 'rule') === 'office' ? '회의 판정' : (a.source || 'rule') === 'both' ? '지표 신호나 회의 판정' : '지표 신호'}이 나오면 자동으로 진입·추가 진입·익절해요.`,
        `하루 최대 ${a.maxTrades}회(한국 시간 0시마다 새로 셈, 오늘 한 횟수는 다시 켜도 이어짐), ${Number(a.hours) > 0 ? `${a.hours}시간 동안` : '끄기 전까지 계속'}. 1차 증거금은 사용 가능 잔고의 ${a.firstPct}%, 배율 ${S.settings.pro.on ? '날씨별' : `${a.lev}배`}.`,
        `추가 진입은 최대 4차까지 — 손실이 커질수록 더 넣는 방식이라 한 번에 큰 손실이 날 수 있어요.`,
        '원금 손실이 날 수 있고 높은 배율에서는 증거금을 전부 잃을 수 있어요. 주문과 손익의 책임은 본인에게 있어요.',
        // 누가 돌리는지: 모의는 서버 연결 중이면 서버, 실전은 키를 서버에 맡겼으면 서버 — 아니면 이 기기(화면 켜져 있을 때만)
        cloud.enabled() && (S.client.env !== 'live' || (cloud.liveSrv() && cloud.liveSrv().on))
          ? '☁ 24시간 서버가 1분마다 판단하고 주문해요 — 앱을 닫거나 폰을 꺼도 계속돼요.'
          : '📱 이 기기가 판단해요 — 앱 화면이 켜져 있을 때만 새로 주문해요(바이비트에 걸린 익절·손절은 그대로 작동).',
      ], '동의하고 켜기');
      if (ok) {
        try { if (swap) await engine.stop(`${S.client.env === 'live' ? '실전' : '모의'} 오토로 바꿈`); await engine.start({}); toast('오토 모드를 켰어요'); sfx.play('power'); } catch (err) { toast(bybit.explain(err), true); }
        renderAuto();
      }
      break;
    }
    case 'autostop': await engine.stop(); sfx.play('powerDown'); renderAuto(); break;
    case 'brakeoff': {
      if (!(await confirmSheet('손실 브레이크를 풀까요?', ['쉬는 시간이 끝나기 전에 바로 새 진입을 다시 해요.', '연달아 손실이 난 뒤라 조심하세요 — 연속 손실 수는 0부터 다시 세요.', S.run && S.run.env === 'live' ? '실전 오토 — 실제 돈으로 다시 진입해요.' : '모의 투자 오토예요.'], '브레이크 풀기', true))) break;
      if (await engine.releaseBrake()) toast('손실 브레이크를 풀었어요 — 새 진입을 다시 해요');
      renderAuto(); break;
    }
    default:
  }
}

// ── 설정 화면들 ───────────────────────────────────────────────
// 프로 화면 '날씨별 배율' 칸을 고치는 중이면(입력 중이거나 저장 안 한 값) 화면을 다시 그리지 않음 — 쓰던 숫자가 지워지지 않게
function wxDirty() {
  const f = document.getElementById('f-pro');
  if (!f) return false;
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#wxlev') && document.activeElement.tagName === 'INPUT') return true;
  const p = S.settings.pro; const lv = p.levByWeather || {};
  return f.checked !== !!p.on || [['f-wc', 'clear'], ['f-wy', 'cloudy'], ['f-ws', 'storm']].some(([id, k]) => Number(document.getElementById(id).value) !== Number(lv[k]));
}
// ── 프로 화면 그림(도트 아이콘·반원 게이지) ──
const PIX = {
  storm: ['....ggggg....', '..ggggggggg..', '.ggggggggggg.', 'ggggggggggggg', 'ggggggggggggg', '.ggggggggggg.', '......yy.....', '.....yy......', '....yyyyy....', '......yy.....', '.....yy......'],
  speed: ['o.....o......', 'oo....oo.....', '.oo....oo....', '..oo....oo...', '...oo....oo..', '....oo....oo.', '...oo....oo..', '..oo....oo...', '.oo....oo....', 'oo....oo.....', 'o.....o......'],
  web: ['w.....w.....w', '.w....w....w.', '..wwwwwwwww..', '..w.w.w.w.w..', '..w..www..w..', 'wwwwwwowwwwww', '..w..www..w..', '..w.w.w.w.w..', '..wwwwwwwww..', '.w....w....w.', 'w.....w.....w'],
  news: ['wwwwwwwwwww..', 'w.........ww.', 'w.yyyy.ww.w.w', 'w.yyyy....w.w', 'w.yyyy.ww.w.w', 'w.........w.w', 'w.wwwwwww.w.w', 'w.........w.w', 'w.wwwwwww.w.w', 'w.........ww.', 'wwwwwwwwwww..'],
  btc: ['....y.y......', '..yyyyyyy....', '..yy....yy...', '..yy....yy...', '..yyyyyyy....', '..yy.....yy..', '..yy.....yy..', '..yyyyyyyy...', '....y.y......', '.........c...', '........ccc..'],
  multi: ['.............', '..yyy........', '.yyyyy..ccc..', '.yyyyy.ccccc.', '..yyy..ccccc.', '........ccc..', '...ppp.......', '..ppppp......', '..ppppp......', '...ppp.......', '.............'],
};
const PIX_PAL = { g: '#8a8fb0', y: '#f5c842', o: '#f5a623', w: '#c9cbe6', c: '#5fd0e3', p: '#c08bff' };
function pixIcon(rows) {
  let r = '';
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (PIX_PAL[ch]) r += `<rect x="${x}" y="${y}" width="1" height="1" fill="${PIX_PAL[ch]}"/>`; }));
  return `<svg class="pro-ico" viewBox="-1 -1 ${rows[0].length + 2} ${rows.length + 2}" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`;
}
// 반원 게이지: 왼쪽 0(잔잔) → 오른쪽 1(출렁). 초록 0~0.5 · 노랑 0.5~0.8 · 빨강 0.8~1
function gaugeSvg(pct, big = false) {
  const cx = 100; const cy = 104; const r = 80; const sw = big ? 20 : 24;
  const pt = (f, rr = r) => { const t = Math.PI * (1 - f); return [(cx + rr * Math.cos(t)).toFixed(1), (cy - rr * Math.sin(t)).toFixed(1)]; };
  const arc = (f0, f1, col) => { const [x0, y0] = pt(f0); const [x1, y1] = pt(f1); return `<path d="M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1}" stroke="${col}" stroke-width="${sw}" fill="none" stroke-dasharray="7 2.5"/>`; };
  let ticks = '';
  for (let i = 0; i <= 10; i += 1) { const [x0, y0] = pt(i / 10, r - sw / 2 - 3); const [x1, y1] = pt(i / 10, r - sw / 2 - (i % 5 ? 8 : 13)); ticks += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#5a5a80" stroke-width="2"/>`; }
  let needle = '';
  if (pct != null && Number.isFinite(pct)) {
    const f = Math.min(1, Math.max(0, pct));
    const [nx, ny] = pt(f, r - sw / 2 - 6);
    needle = `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="#f2f2fa" stroke-width="${big ? 5 : 6}" stroke-linecap="square"/><text x="${cx}" y="${cy - 26}" text-anchor="middle" font-size="${big ? 22 : 26}" font-weight="700" fill="#f2f2fa">${Math.round(f * 100)}%</text>`;
  }
  return `<svg class="gauge${big ? ' big' : ''}" viewBox="0 0 200 118" role="img" aria-label="${pct == null ? '변동성 모름' : `변동성 ${Math.round(pct * 100)}%`}" data-pct="${pct == null ? '' : pct.toFixed(3)}">
    ${arc(0, 1, '#22223a')}${arc(0, 0.5, '#3fb85a')}${arc(0.5, 0.8, '#e0a33a')}${arc(0.8, 1, '#e25555')}${ticks}${needle}
    <rect x="${cx - 7}" y="${cy - 7}" width="14" height="14" fill="#f5c842" stroke="#0b0b18" stroke-width="2"/></svg>`;
}

// '프로 모드 한눈에': 일반 오토와 비교하는 창(숫자가 올라가고 막대가 차는 그림). 숫자는 이 앱 백테스트·설정 그대로
function proIntro() {
  let m = $('#pro-intro');
  if (!m) {
    m = document.createElement('div');
    m.id = 'pro-intro';
    m.className = 'pmodal';
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.hidden = true;
    document.body.appendChild(m);
    m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('[data-pm="close"]')) { m.hidden = true; return; }
      if (e.target.closest('[data-pm="replay"]')) { pmPlay(m); return; }
      if (e.target.closest('[data-pm="toggles"]')) {
        m.hidden = true;
        if (location.hash !== '#auto') go('auto');
        setTimeout(() => { // 첫 켬/끔 카드로 — 위에 붙어 있는 막대(topbar)에 가리지 않게
          const f = document.querySelector('#auto-more .pro-f'); const tb = $('#topbar');
          if (f) window.scrollTo({ top: f.getBoundingClientRect().top + window.scrollY - (tb ? tb.getBoundingClientRect().height : 0) - 8, behavior: 'smooth' });
        }, 60);
      }
    });
  }
  const p = S.settings.pro;
  const cut = Math.max(0, Math.min(90, Number(p.stormFirstCut) || 0));
  const n = p.webN || 10;
  const st = (k) => `<i class="pm-st${p[k] ? ' on' : ''}">${p[k] ? '켬' : '끔'}</i>`;
  const num = (to, suf) => `<b class="pm-num" data-to="${to}" data-suf="${suf}">${to}${suf}</b>`;
  const bars = (a, b, max) => `<div class="pm-bars">
      <span>끔</span><i class="pm-bar"><u data-w="${((a / max) * 100).toFixed(1)}"></u></i><em>${a}</em>
      <span>켬</span><i class="pm-bar pro"><u data-w="${((b / max) * 100).toFixed(1)}"></u></i><em class="pro">${b}</em></div>`;
  const tile = (t, txt, w, storm) => `<div class="${storm ? 'storm' : ''}"><span class="ic">${WEATHER[t].icon}</span><b>${WEATHER[t].name}</b>
      <small class="${storm && p.stormOn ? 'cut' : ''}">${txt}</small><i class="pm-bar${storm && p.stormOn ? ' pro' : ''}"><u data-w="${w}"></u></i></div>`;
  m.innerHTML = `<div class="pm-card">
    <h3 class="pm-t">추가 기능 한눈에</h3>
    <p class="pm-sub">기능을 껐을 때와 켰을 때 비교</p>
    <section class="pm-box gold" data-pf="addSpeed"><div class="pm-h">추가 진입 속도 조절 ${st('addSpeed')}</div>
      <div class="pm-big">${num(2, '배')}<span>빠른 추가 진입</span></div>
      ${bars(100, 200, 200)}
      <small>그 종목 15분 흐름이 내 포지션과 같은 방향일 때만 간격 절반 · 금·은·원유·환율·지수로는 검증 전이라 기본은 꺼짐</small></section>
    <div class="pm-2">
      <section class="pm-box green" data-pf="stormOn"><div class="pm-h">폭풍 비중 줄임 ${st('stormOn')}</div>
        <div class="pm-big">${num(cut, '%↓')}<span>폭풍 때 1차 비중</span></div>
        ${bars(100, 100 - cut, 100)}
        <small>폭풍 때 한 번에 크게 잃는 것만 줄여요 · 백테스트 화면에서 직접 비교</small></section>
      <section class="pm-box green" data-pf="web"><div class="pm-h">거미줄 진입 ${st('web')}</div>
        <div class="pm-big">${num(n, '칸')}<span>나눠 진입</span></div>
        ${bars(1, n, n)}
        <small>5분 지나면 평단에 유리할 때만 다 채움</small></section>
    </div>
    <section class="pm-box gold" data-pf="btcStrict"><div class="pm-h">흐름 뚜렷할 때만 ${st('btcStrict')}</div>
      <div class="pm-big"><b class="pm-txt">15분</b><span>그 종목 흐름이 뚜렷할 때만 새 진입</span></div>
      <small>애매하면 안 들어가서 진입이 줄어요 · 금·은·원유·환율·지수로는 검증 전이라 기본은 꺼짐</small></section>
    <section class="pm-wx"><b>날씨 따라 알아서</b>
      <div class="pm-tiles">${tile('clear', '평소대로', 100)}${tile('cloudy', '평소대로', 100)}${p.stormOn ? tile('storm', `1차 ${cut}% 줄임↓`, 100 - cut, true) : tile('storm', '평소대로<br>(줄임 꺼짐)', 100, true)}</div></section>
    <button type="button" class="pm-tog" data-pm="toggles">기능마다 켜고 끄기</button>
    <div class="pm-btns"><button type="button" class="pm-replay" data-pm="replay">다시 보기</button><button type="button" class="pm-close" data-pm="close">닫기</button></div>
  </div>`;
  // 막대 길이는 글자 속 style="…"로 못 넣음(보안 설정 CSP가 막음) → 여기서 직접
  m.querySelectorAll('u[data-w]').forEach((u) => u.style.setProperty('--w', `${u.dataset.w}%`));
  m.hidden = false;
  m.scrollTop = 0;
  pmPlay(m);
}
// 숫자 0부터 올라가기 + 막대 차기(움직임 줄이기 설정이면 바로 끝 모습)
let pmRun = 0;
function pmPlay(m) {
  const card = m.querySelector('.pm-card');
  const nums = [...m.querySelectorAll('.pm-num')];
  const done = () => nums.forEach((b) => { b.textContent = `${b.dataset.to}${b.dataset.suf}`; });
  const id = (pmRun += 1);
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { card.classList.add('pm-go'); done(); return; }
  // 막대를 움직임 없이 0으로 되돌린 걸 브라우저가 먼저 계산하게(안 그러면 차 있던 데서 다시 차는 척만 함)
  card.classList.add('pm-reset'); card.classList.remove('pm-go');
  void card.offsetWidth;
  card.classList.remove('pm-reset'); card.classList.add('pm-go');
  const t0 = performance.now(); const dur = 900;
  const step = (t) => {
    if (id !== pmRun) return; // 다시 보기를 눌러 새로 시작함
    if (m.hidden) { done(); return; }
    const f = Math.min(1, Math.max(0, (t - t0) / dur)); const e = 1 - (1 - f) ** 3;
    nums.forEach((b) => { b.textContent = `${Math.round(Number(b.dataset.to) * e)}${b.dataset.suf}`; });
    if (f < 1) requestAnimationFrame(step); else done();
  };
  requestAnimationFrame(step);
}

function screenBody(name) { return $(`#${name}-body`); }

const RENDER = {
  settings() {
    const el = screenBody('settings');
    el.innerHTML = `<nav class="menu">
      <button type="button" data-go="guide"><b>📘 가이드</b><span>처음 쓰는 법 · 바이비트 API 키 만들기 · 종목·쉬는 시간 · 자주 묻는 질문</span></button>
      <button type="button" data-go="paper"><b>모의 투자</b><span>${S.mode === 'paper' ? '사용 중 · ' : ''}시작 금액·초기화</span></button>
      <button type="button" data-go="keys"><b>실전 바이비트 연결</b><span>${S.key ? `연결됨 · ${esc(S.key.apiKey.slice(0, 4))}••••` : cloud.enabled() && cloud.vault() ? '연결 안 됨 · 🔑 다른 기기 키 있음' : '연결 안 됨'}</span></button>
      <button type="button" data-go="auto"><b>오토 모드 설정</b><span>진입 신호·배율·비중·익절·추가 진입·자동 손절 · 추가 기능(날씨별 배율·폭풍 비중 줄임·거미줄 진입·흐름 뚜렷) · 변동성 레이더</span></button>
      <button type="button" data-go="manual"><b>🗳 회의 진입 설정(수동)</b><span>사무실에서 직접 연 회의로 진입할 때 · 증거금·배율·익절/손절·최소 확신도·판정 바로 진입</span></button>
      ${cloud.OFF ? '' : `<button type="button" data-go="cloud"><b>☁ 24시간 서버 ${cloud.enabled() ? '· 연결됨' : '· 로그인'}</b><span>${cloud.enabled() ? `${esc(cloud.email())} · ${beatText()}` : `${cloud.googleReady() ? 'Google이나 이메일' : '이메일'}로 로그인하면 앱을 꺼도 모의 투자·오토 모드가 계속 돌아요`}</span></button>`}
      ${cloud.enabled() ? '' : `<button type="button" data-go="sync"><b>⇄ 기기 연동(깃허브)</b><span>${sync.enabled() ? `연결됨 · ${esc(sync.deviceName())} · ${sync.isLeader() ? '작동 중' : '보는 중'}` : '폰·패드·컴퓨터에서 같은 설정·기록 보기 · 깃허브 토큰 필요'}</span></button>`}
      <button type="button" data-go="backtest"><b>백테스트</b><span>지금 오토 설정을 과거 차트(최대 2년)에 돌려 보기</span></button>
      <button type="button" data-go="history"><b>매매 기록</b><span>종료된 매매 손익·앱 기록</span></button>
      <button type="button" data-act="sfx"><b>효과음 ${sfx.settings().on ? '켜짐' : '꺼짐'}</b><span>회의 말소리·판정·진입·익절/손절 소리 · 크기 ${Math.round(sfx.settings().vol * 100)}% · 누르면 ${sfx.settings().on ? '크기 바꾸기/끄기' : '켜기'} · 아이폰은 무음 모드면 안 들려요</span></button>
      <button type="button" data-act="notify"><b>포지션 닫힘 알림</b><span>${'Notification' in window ? (Notification.permission === 'granted' ? '켜짐 · 화면 알림 + 앱 안 알림' : '앱 안 알림만 · 누르면 휴대폰 알림도 켜요') : '앱 안 알림만 · 휴대폰 알림은 홈 화면 앱에서'}</span></button>
      <button type="button" data-act="update"><b>업데이트 확인</b><span id="updsub">지금 v${VERSION} · 새 버전은 자동으로 바뀌어요 · 누르면 지금 확인</span></button>
      <button type="button" data-go="install"><b>홈 화면에 설치</b><span>아이폰·안드로이드</span></button>
      <button type="button" data-act="reset" class="danger-t"><b>이 기기 데이터 지우기</b><span>키·설정·기록 삭제</span></button>
    </nav><p class="dim center">Gold Desk v${VERSION} · 이 앱은 투자 조언이 아니에요 · <a href="privacy.html" target="_blank" rel="noopener">개인정보·이용 안내</a><br>글꼴: 갈무리(Galmuri, SIL OFL 1.1)</p>`;
    el.onclick = async (e) => {
      const g = e.target.closest('[data-go]');
      if (g) { go(g.dataset.go); return; }
      if (e.target.closest('[data-act="update"]')) { checkUpdate(); return; }
      if (e.target.closest('[data-act="notify"]')) { askNotify(); return; }
      if (e.target.closest('[data-act="sfx"]')) {
        const c = sfx.settings();
        // 25% → 50% → 100% → 꺼짐 → 25% 순서로
        const next = !c.on ? { on: true, vol: 0.25 } : c.vol <= 0.26 ? { on: true, vol: 0.5 } : c.vol <= 0.51 ? { on: true, vol: 1 } : { on: false, vol: c.vol };
        sfx.set(next);
        if (next.on) sfx.play('win');
        toast(next.on ? `효과음 켜짐 · 크기 ${Math.round(next.vol * 100)}%` : '효과음 꺼짐');
        RENDER.settings();
        return;
      }
      if (e.target.closest('[data-act="reset"]')) {
        if (await confirmSheet('이 기기 데이터 지우기', ['연결한 키, 설정, 기록을 이 기기에서 지워요. 바이비트 계정의 포지션은 그대로예요.'], '지우기', true)) {
          await engine.stop('데이터 지움');
          await sync.disconnect(); // 연동 저장소(다른 기기)에는 영향 없게 먼저 끊음
          for (const k of ['bybitKey', 'settings', 'run', 'logs']) await store.del(k);
          store.lsClear();
          location.hash = '';
          location.reload();
        }
      }
    };
  },

  keys() {
    const el = screenBody('keys');
    const cl = cloud.enabled();
    const vb = cl ? cloud.vault() : null;
    const pwField = (id, label = lockName()) => `<label class="lbl" for="${id}">${label}</label><input id="${id}" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false">`;
    // Google 계정은 잠금 비밀번호를 새로 정하는 거라 오타가 나면 다른 기기에서 못 풂 → 한 번 더 받음
    const pwNew = (id) => `${pwField(id)}${cloud.viaGoogle() ? `<label class="lbl" for="${id}2">${lockName()} 한 번 더</label><input id="${id}2" type="password" autocomplete="new-password" autocapitalize="off" spellcheck="false">` : ''}`;
    const pwSame = (id) => !cloud.viaGoogle() || ($(`#${id}`).value === ($(`#${id}2`) ? $(`#${id}2`).value : ''));
    // 다른 기기와 연동 카드
    let syncCard = '';
    if (!cl && cloud.OFF) syncCard = ''; // 서버가 없으면 키 연동도 없음(키는 기기마다 따로 넣어요)
    else if (!cl) syncCard = '<section class="card"><div class="card-h"><b>🔑 다른 기기와 연동</b></div><p class="dim small">설정 → 24시간 서버에 로그인하면, 한 기기에서 넣은 실전 키를 폰·패드에서 비밀번호만으로 받아 쓸 수 있어요.</p></section>';
    else if (S.key && vb && vb.hint === kv.hintOf(S.key.apiKey)) {
      syncCard = `<section class="card"><div class="card-h"><b>🔑 다른 기기와 연동</b><span class="tag">연동됨</span></div>
        <p class="dim small">이 키(${esc(vb.hint)})가 ${lockName()}로 잠겨 서버에 올라가 있어요(${new Date(vb.at).toLocaleDateString('ko-KR')}). 다른 기기에서 설정 → 실전 바이비트 연결 → 비밀번호만 넣으면 연결돼요.</p>
        <button type="button" class="btn danger" data-act="vdel">서버에서 지우기</button></section>`;
    } else if (S.key) {
      syncCard = `<section class="card"><div class="card-h"><b>🔑 다른 기기와 연동</b></div>
        <p class="dim small">이 기기는 비밀 키를 꺼낼 수 없게 저장해서, 연동하려면 <b>API Secret을 한 번만 더</b> 넣어야 해요. ${lockName()}로 이 기기에서 잠근 뒤 암호문만 올려요 — 서버도 내용을 못 봐요.</p>${lockHint()}
        ${vb ? `<p class="dim small">⚠ 서버에 다른 키(${esc(vb.hint)})가 있어요. 연동하면 이 키로 바뀌어요.</p>` : ''}
        <label class="lbl" for="vs">API Secret</label><input id="vs" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">
        ${pwNew('vp')}
        <button type="button" class="btn primary" data-act="vup">다른 기기와 연동하기</button></section>`;
    }
    // ☁ 24시간 서버 실전(서버가 풀 수 있게 맡김)
    const ls = cl ? cloud.liveSrv() : null;
    const SAFE = `<ul class="dim small safe-list"><li>정해진 8종목만 주문</li><li>레버리지 30배까지</li><li>한 번 진입 증거금은 잔고의 50%까지</li><li>하루 매매 손실(끝난 거래 + 열린 포지션 손익)이 그날 시작 잔고의 ${Math.min(50, S.settings.auto.dayLossPct ?? 50)}%에 닿으면 오토를 멈춤(오토 설정 → 손실 브레이크에서 5~50%) · 출금·입금은 손실로 안 셈</li><li>텔레그램 봇에 /stop → 오토 멈춤 + 서버가 키 사용 중지 · /status → 지금 상태</li></ul>`;
    let srvCard = '';
    if (cl && (S.key || vb)) {
      if (ls && ls.on) {
        srvCard = `<section class="card" id="srvcard"><div class="card-h"><b>☁ 24시간 서버 실전</b><span class="tag live">켜짐 · ${esc(ls.hint || '')}</span></div>
          <p class="dim small">서버가 이 키로 1분마다 실전 오토를 돌리고, 실전 진입·종료를 텔레그램으로 알려요. 폰·패드를 꺼도 계속돼요.</p>${keyExpLine(cloud.keyInfo() && cloud.keyInfo().expires)}${SAFE}
          <button type="button" class="btn danger" data-act="srvdel">서버에서 키 지우기</button></section>`;
      } else if (ls && (ls.paused || ls.err)) {
        srvCard = `<section class="card" id="srvcard"><div class="card-h"><b>☁ 24시간 서버 실전</b><span class="tag">멈춤</span></div>
          <p class="warn small">${ls.err ? esc(ls.err) : '텔레그램 /stop으로 멈췄어요 — 서버가 키를 쓰지 않는 중이에요.'}</p>
          ${ls.paused && !ls.err ? '<button type="button" class="btn primary" data-act="srvon">다시 켜기</button>' : ''}
          <button type="button" class="btn danger" data-act="srvdel">서버에서 키 지우기</button></section>`;
      } else {
        srvCard = `<section class="card" id="srvcard"><div class="card-h"><b>☁ 24시간 서버 실전</b><span class="tag">꺼짐</span></div>
          <p class="dim small">실전 키를 서버에 맡기면 앱을 꺼도 서버가 실전 오토를 돌리고 실전 알림을 보내요. 지금처럼 비밀번호로 잠근 금고와 달리 <b>서버가 풀 수 있게</b> 보관돼요.</p>
          <p class="dim small"><b>위험</b>: Supabase 계정·관리 키가 새면 이 키로 주문이 나갈 수 있어요(출금은 막혀 있어도 이상한 매매로 손해를 볼 수 있음). IP 제한을 못 걸어요(키는 3개월마다 만료). 사람이 안 볼 때도 주문이 나가요.</p>
          <p class="dim small"><b>안전장치</b></p>${SAFE}
          ${vb ? `<label class="lbl" for="srvpw">${lockName()}(연동된 키를 풀어서 맡김)</label><input id="srvpw" type="password" autocomplete="current-password">` : '<label class="lbl" for="srvsec">API Secret(한 번 더)</label><input id="srvsec" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">'}
          <button type="button" class="btn primary" data-act="srvput">서버에 맡기고 24시간 켜기</button></section>`;
      }
    }
    const srvClick = async (b) => {
      const act = b && b.dataset.act;
      if (!['srvput', 'srvdel', 'srvon'].includes(act)) return false;
      if (act === 'srvput') {
        let apiKey; let secret;
        try {
          if ($('#srvpw')) { const pw = $('#srvpw').value; if (!pw) { toast(`${lockName()}를 넣어주세요`, true); return true; } const d = await kv.unseal(pw, cloud.vault()); apiKey = d.apiKey; secret = d.secret; }
          else { secret = $('#srvsec').value; apiKey = S.key && S.key.apiKey; if (!secret || !apiKey) { toast('API Secret을 넣어주세요', true); return true; } }
        } catch (err) { toast(err.message, true); return true; }
        if (!(await confirmSheet('실전 키를 서버에 맡길까요?', ['서버가 이 키로 24시간 실전 주문을 낼 수 있게 돼요.', '서버가 풀 수 있게 보관하는 거라 서버 관리자도 기술적으로 이 키를 쓸 수 있는 상태가 돼요(출금 권한은 막혀 있어요). Supabase 계정이나 관리 키가 새면 이 키도 위험해져요.', '매매 결과(손실 포함)는 내 책임이에요.', `안전장치: 5개 종목만 · 레버리지 30배까지 · 한 번 증거금 잔고 50%까지 · 하루 손실 ${Math.min(50, S.settings.auto.dayLossPct ?? 50)}%면 멈춤 · 텔레그램 /stop`, '언제든 "서버에서 키 지우기"로 되돌릴 수 있어요.'], '맡기기', true))) return true;
        let ok = false;
        await guard(async () => {
          await cloud.command([{ op: 'liveKeyPut', apiKey, secret }]);
          // 이 기기가 돌리던 실전 오토는 서버로 넘김
          if (S.run && S.run.on && S.run.env === 'live' && S.run.runner !== 'server') { S.run.runner = 'server'; delete S.run.device; delete S.run.hb; await saveRun(); }
          await cloud.pull();
          log('info', null, '실전 키를 서버에 맡김 — 24시간 실전');
          ok = true;
        }, '서버에 맡겼어요 — 이제 앱을 꺼도 실전이 돌아요');
        if (ok) RENDER.keys();
      } else if (act === 'srvdel') {
        if (!(await confirmSheet('서버에서 키를 지울까요?', ['서버가 더는 이 키를 쓰지 않아요. 서버가 돌리던 실전 오토는 멈춰요.', '열린 포지션은 바이비트에 걸린 익절·손절대로 유지돼요.'], '지우기', true))) return true;
        await guard(async () => { await cloud.command([{ op: 'liveKeyDel' }]); await cloud.pull(); log('info', null, '서버에 맡긴 실전 키를 지움'); }, '서버에서 지웠어요');
        RENDER.keys();
      } else if (act === 'srvon') {
        await guard(async () => { await cloud.command([{ op: 'liveKeyOn' }]); await cloud.pull(); }, '서버 실전을 다시 켰어요');
        RENDER.keys();
      }
      return true;
    };
    const doUpload = async (apiKey, secret, env, pw) => {
      await cloud.checkPassword(pw);
      await cloud.putVault(await kv.seal(pw, { apiKey, secret, env }));
      log('info', null, `실전 키 연동 — 다른 기기에서 받을 수 있어요(${kv.hintOf(apiKey)})`);
    };
    if (S.key) {
      const k = S.key;
      el.innerHTML = `<section class="card">
        <p><b>실전 바이비트</b> 계정에 연결됨 ${S.mode === 'live' ? '· 지금 사용 중' : '· 지금은 모의 투자 중'}</p>
        <p class="dim">API 키 ${esc(k.apiKey.slice(0, 4))}••••${esc(k.apiKey.slice(-3))} · 연결 ${new Date(k.at).toLocaleDateString('ko-KR')}</p>
        <p class="dim">권한: ${esc((k.perms && k.perms.contract || []).join(', ') || '-')}</p>
        ${k.perms && k.perms.expires ? keyExpLine(Date.parse(k.perms.expires) || k.perms.expires) : ''}
        <p class="dim">비밀 키는 이 기기 안에 꺼낼 수 없는 형태로만 저장돼 있어요. 앱도 원문을 다시 볼 수 없어요.</p>
        <button type="button" class="btn danger" data-act="disc">연결 해제</button></section>${syncCard}${srvCard}`;
      el.onclick = async (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        if (await srvClick(b)) return;
        if (b.dataset.act === 'vup') {
          const sec = $('#vs').value; const pw = $('#vp').value;
          if (!sec || !pw) { toast('API Secret과 비밀번호를 넣어주세요', true); return; }
          if (!pwSame('vp')) { toast(`${lockName()} 두 칸이 서로 달라요`, true); return; }
          let ok = false;
          await guard(async () => {
            const key2 = await bybit.connectKey(k.apiKey, sec, k.env || 'live'); // 이 Secret이 이 키와 맞는지 바이비트로 확인
            S.key = key2;
            await doUpload(k.apiKey, sec, k.env || 'live', pw);
            ok = true;
          }, '다른 기기와 연동했어요');
          const vs = $('#vs'); if (vs) vs.value = '';
          const vp = $('#vp'); if (vp) vp.value = '';
          const vp2 = $('#vp2'); if (vp2) vp2.value = '';
          if (ok) RENDER.keys();
        } else if (b.dataset.act === 'vdel') {
          if (await confirmSheet('서버에서 지울까요?', ['서버에 올린 잠긴 키를 지워요. 이미 받아 둔 기기는 그대로 연결돼 있어요.'], '지우기', true)) {
            await guard(() => cloud.delVault(), '서버에서 지웠어요');
            RENDER.keys();
          }
        } else if (b.dataset.act === 'disc') {
          if (S.run && S.run.on && S.run.env !== 'paper') { toast('오토 모드를 먼저 멈춰주세요', true); return; }
          if (await confirmSheet('연결 해제', ['이 기기에서 키를 지워요. 바이비트에서도 키를 지우면 더 안전해요.'], '해제', true)) {
            const hadVault = cl && vb && vb.hint === kv.hintOf(k.apiKey);
            await bybit.disconnectKey();
            await setKey(null);
            toast('연결을 해제했어요');
            if (hadVault && await confirmSheet('서버에 올린 키도 지울까요?', ['지우면 다른 기기에서 더는 받을 수 없어요. 이미 받은 기기는 그대로예요.'], '서버에서도 지우기', true)) await guard(() => cloud.delVault(), '서버에서도 지웠어요');
            RENDER.keys();
          }
        }
      };
      return;
    }
    const fromVault = vb ? `<section class="card guide"><div class="card-h"><b>🔑 다른 기기에서 올린 키가 있어요</b><span class="tag">${esc(vb.hint)}</span></div>
        <p class="dim small">${new Date(vb.at).toLocaleDateString('ko-KR')}에 올린 키예요. ${cloud.viaGoogle() ? '키를 올릴 때 정한 <b>잠금 비밀번호</b>(이메일 계정으로 올렸다면 그 서버 로그인 비밀번호)' : `서버 로그인 비밀번호(${esc(cloud.email() || '')})`}를 넣으면 이 기기에서 풀어서 바로 연결해요.</p>
        ${pwField('gp')}
        <button type="button" class="btn primary big" data-act="vget">비밀번호로 받아서 연결</button></section>` : '';
    el.innerHTML = `${fromVault}${srvCard}<section class="card">
      ${vb ? '<div class="card-h"><b>또는 직접 넣기</b></div>' : ''}
      <p class="dim">실전 매매용이에요. 모의 투자는 키 없이 위쪽 <b>모의</b> 버튼으로 바로 할 수 있어요.</p>
      <p class="warn small" id="subacct">💡 바이트데스크와 <b>같은 바이비트 계좌</b>를 쓰면 바이트데스크 서버의 하루 손실 한도·매매 기록·텔레그램 알림에 Gold Desk 매매가 섞여요. 바이비트 <b>서브 계정</b>을 하나 만들어 그 계정의 키를 넣는 걸 추천해요.</p>
      <label class="lbl" for="ak">API Key</label><input id="ak" autocomplete="off" autocapitalize="off" spellcheck="false">
      <label class="lbl" for="as">API Secret</label><input id="as" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">
      ${cl ? `<label class="field sw"><span>다른 기기와 연동(폰·패드에서 비밀번호로 받기)</span><input type="checkbox" id="async" checked></label><div id="aspw">${pwNew('ap')}${lockHint()}</div>` : ''}
      <button type="button" class="btn primary big" data-act="connect">실전 계정 연결하기</button>
    </section>
    <section class="card guide">
      <div class="card-h"><b>키 만드는 법</b></div>
      <ol>
        <li>바이비트 웹 → 프로필 → <b>API</b> → <b>새 키 만들기</b> → <b>시스템 생성 API 키</b>.</li>
        <li>용도 <b>API 거래</b> · 권한 <b>읽기·쓰기</b> · IP 제한 <b>없음</b>(3개월 뒤 만료).</li>
        <li><b>계약(Contract)</b> → 주문·포지션에만 체크. <b>출금</b> 권한은 끄기(켜진 키는 안 받아요).</li>
      </ol>
      <button type="button" class="btn primary" data-guide="api">📘 그림으로 자세히 보기</button>
    </section>`;
    const sw = $('#async');
    if (sw) sw.onchange = () => { $('#aspw').hidden = !sw.checked; };
    const afterConnect = async (key) => {
      S.key = key;
      if (await confirmSheet('실전으로 바꿀까요?', ['지금은 모의 투자 중이에요. 실전으로 바꾸면 실제 돈으로 주문돼요.'], '실전으로 바꾸기')) await setMode('live');
      else { renderStrip(); go('settings'); }
    };
    el.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (await srvClick(b)) return;
      if (!(await store.durable())) { toast('이 브라우저는 저장소가 막혀 있어요(사생활 보호 모드?)', true); return; }
      if (b.dataset.act === 'vget') {
        const pw = $('#gp').value;
        if (!pw) { toast(`${lockName()}를 넣어주세요`, true); return; }
        let key = null;
        b.disabled = true;
        await guard(async () => {
          const box = cloud.vault();
          const d = await kv.unseal(pw, box);
          key = await bybit.connectKey(d.apiKey, d.secret, d.env || 'live');
          log('info', null, `실전 바이비트 계정 연결 — 다른 기기에서 연동한 키(${kv.hintOf(d.apiKey)})`);
        }, '연결했어요');
        $('#gp').value = '';
        b.disabled = false;
        if (key) await afterConnect(key);
        return;
      }
      if (b.dataset.act !== 'connect') return;
      const ak = $('#ak').value;
      const as = $('#as').value;
      const wantSync = sw && sw.checked;
      const pw = wantSync ? $('#ap').value : '';
      if (wantSync && !pw) { toast(`다른 기기와 연동하려면 ${lockName()}를 넣어주세요(연동 안 하려면 끄기)`, true); return; }
      if (wantSync && !pwSame('ap')) { toast(`${lockName()} 두 칸이 서로 달라요`, true); return; }
      if (wantSync) { try { await cloud.checkPassword(pw); } catch (err) { toast(err.message, true); return; } }
      let key = null;
      await guard(async () => {
        key = await bybit.connectKey(ak, as, 'live');
        log('info', null, '실전 바이비트 계정 연결');
      }, '연결했어요');
      if (key && wantSync) {
        try { await doUpload(key.apiKey, as, 'live', pw); toast('연결했어요 · 다른 기기와도 연동했어요'); } catch (err) { toast(`연결은 됐는데 연동은 못 했어요 — ${err.message}`, true); }
      }
      if (!key) return;
      $('#as').value = '';
      if ($('#ap')) $('#ap').value = ''; if ($('#ap2')) $('#ap2').value = '';
      await afterConnect(key);
    };
  },

  auto() {
    const el = screenBody('auto');
    const st = S.settings;
    const a = st.auto;
    const p = st.pro;
    const num = (id, label, v, min, max, step = 1, unit = '') => `<label class="field"><span>${label}</span><input type="number" id="${id}" value="${v}" min="${min}" max="${max}" step="${step}" inputmode="decimal"><em>${unit}</em></label>`;
    el.innerHTML = `
      <section class="card"><div class="card-h"><b>종목</b><span class="dim">최대 ${a.maxSymbols}개</span></div>
        <div class="chips" id="symchips">${COINS.map((c) => `<button type="button" class="chip ${a.symbols.includes(c) ? 'on' : ''}" data-sym="${c}">${short(c)}</button>`).join('')}</div></section>
      <section class="card"><div class="card-h"><b>진입 신호</b></div>
        <div class="seg" id="srcseg"><button type="button" data-src="rule" class="${(a.source || 'rule') === 'rule' ? 'on' : ''}">진입 규칙</button><button type="button" data-src="office" class="${a.source === 'office' ? 'on' : ''}">회의 판정</button><button type="button" data-src="both" class="${a.source === 'both' ? 'on' : ''}">둘 다</button></div>
        <p class="dim">진입 규칙 = 아래 '진입 규칙'·'판단하는 봉'대로(백테스트한 방식). 회의 판정 = 봉이 닫힐 때마다 회의를 열어 롱/숏이면 진입.</p>
        <p class="dim">둘 다 = 규칙은 '판단하는 봉'마다, 회의는 아래 '회의 주기'마다 따로 판단해요. 한 종목엔 포지션이 하나라서 먼저 들어간 쪽이 끝날 때까지 관리해요. 회의로 들어간 매매는 판정의 손절·목표가로 걸고 물타기를 안 해요. 결과는 사무실 '내 거래 결과'에서 규칙/회의로 나눠 보여요.</p>
        <span class="lbl">회의 주기 (둘 다일 때)</span>
        <div class="seg">${[['1', '1분'], ['5', '5분'], ['15', '15분'], ['60', '1시간']].map(([v, l]) => `<button type="button" data-otf="${v}" class="${(a.officeTf || '15') === v ? 'on' : ''}">${l}</button>`).join('')}</div></section>
      <button type="button" class="btn ghost wide" data-act="manual">🗳 사무실에서 직접 연 회의로 진입하는 설정(판정 바로 진입 포함)은 '회의 진입 설정(수동)'에 있어요</button>
      <section class="card"><div class="card-h"><b>판단하는 봉</b></div>
        <div class="seg" id="tfseg"><button type="button" data-atf="5" class="${(a.tf || '5') === '5' ? 'on' : ''}">5분봉</button><button type="button" data-atf="15" class="${a.tf === '15' ? 'on' : ''}">15분봉</button><button type="button" data-atf="60" class="${a.tf === '60' ? 'on' : ''}">1시간봉</button></div>
        <p class="dim">이 봉이 닫힐 때마다 신호·물타기를 판단해요. 백테스트에서 좋았던 쪽을 고르세요.</p></section>
      <section class="card"><div class="card-h"><b>진입 규칙 (지표 신호일 때)</b></div>
        <select id="f-rule">${Object.entries(RULES).map(([k, v]) => `<option value="${k}" ${(a.rule || 'rsibb') === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select>
        <p class="dim small" id="f-rule-desc">${RULES[a.rule || 'rsibb'].desc}</p>
        ${num('f-brkn', '돌파 기준 봉 수', a.brkN || 20, 5, 200, 1, '봉')}</section>
      <section class="card"><div class="card-h"><b>청산 방식</b></div>
        <div class="seg"><button type="button" data-exit="roe" class="${a.exit !== 'atr' ? 'on' : ''}">익절·손절 %</button><button type="button" data-exit="atr" class="${a.exit === 'atr' ? 'on' : ''}">변동성(ATR)</button></div>
        <p class="dim small">익절·손절 % = 아래 '기본'의 익절·손절과 물타기를 써요. 변동성(ATR) = 물타기 없이 진입가 ± ATR 배수에 익절·손절을 걸고, 손절 나면 잔고의 정한 %만 잃도록 수량을 정해요.</p>
        ${num('f-slatr', 'ATR 손절', a.slAtr, 0.3, 10, 0.1, '× ATR')}
        ${num('f-tpatr', 'ATR 익절', a.tpAtr, 0.3, 20, 0.1, '× ATR')}
        ${num('f-risk', '한 번 손절에 잃는 돈', a.riskPct, 0.1, 10, 0.1, '% 잔고')}</section>
      <section class="card"><div class="card-h"><b>기본</b></div>
        ${num('f-lev', `배율${a.lev > LIMITS.maxLev ? ` (실전은 ${LIMITS.maxLev}배까지만 — 모의만 ${a.lev}배)` : ''}`, a.lev, 1, 100, 1, '배')}
        ${num('f-first', '1차 증거금', a.firstPct, 1, 50, 1, '% 잔고')}
        ${num('f-tp', '익절', a.tpPct, 1, 200, 1, '% 수익')}
        ${num('f-slpct', '손절', a.slPct || 0, 0, 99, 1, '% 손실')}
        <p class="dim small">손절 0 = 안 씀(아래 자동 손절만). 둘 다 켜면 더 빨리 끊는 쪽을 써요. 물타기로 평단이 바뀌면 손절도 다시 계산해요.</p>
        ${num('f-trades', '하루 최대 매매', a.maxTrades, 1, 200, 1, '회')}
        ${num('f-addmax', '같은 방향 추가 매수', a.addMax ?? 3, 0, 10, 1, '회까지')}
        ${num('f-addgap', '추가 매수 간격', a.addGapMin ?? 15, 1, 720, 1, '분 이상')}
        ${num('f-orr', '회의 진입 익절 거리', a.officeRr ?? 2, 1, 3, 0.1, '× 손절 거리')}
        <p class="dim small">오토의 회의 진입 익절을 손절 거리의 몇 배에 걸지예요. 2 = 예전 그대로. 낮추면 익절이 가까워져 더 자주 익절하지만 한 번 수익이 작아져요. 금·은·원유·환율·지수로는 아직 백테스트로 비교하지 못했어요 — 바꾸면 모의 오토로 며칠 지켜보세요.</p>
        ${num('f-oconf', '회의 진입 확신도', a.officeMinConf ?? 65, 50, 95, 5, '% 이상')}
        ${num('f-ocnt', '회의 같은 방향 판정 연속', a.officeConfirm ?? 1, 1, 4, 1, '번 나오면 진입')}
        ${num('f-addconf', '추가 매수 확신도(회의)', a.addMinConf ?? 75, 50, 100, 1, '% 이상')}
        ${num('f-addcnt', '같은 방향 판정 연속', a.addConfirm ?? 2, 1, 5, 1, '번 나오면')}
        <p class="dim small">오토 포지션이 있을 때 한 번 더 확인하고 넣어요: 회의는 확신도가 충분한 같은 방향 판정이 연달아 나와야, 규칙은 강한 신호만. 가격이 불리하게 많이 움직였거나 이미 목표의 60% 넘게 간 포지션엔 안 넣어요. 넣으면 1차와 같은 금액만큼 더 넣고 익절·손절을 다시 걸어요. 0회 = 안 함.</p>
        ${num('f-hours', '실행 시간', a.hours, 0, 720, 1, '시간(0 = 끄기 전까지 계속)')}
        <label class="field sw"><span>추세 반대(약한) 신호 건너뛰기</span><input type="checkbox" id="f-weak" ${a.skipWeak ? 'checked' : ''}></label>
        <label class="field sw"><span>15분 흐름과 같은 방향만(그 종목 15분봉 흐름과 반대면 안 들어감)</span><input type="checkbox" id="f-btcalign" ${a.btcAlign !== false ? 'checked' : ''}></label>
        <label class="field sw"><span>시장 쉬는 시간엔 쉬기(주말 · 금·은·원유는 매일 아침 1시간 · 지수는 미국 증시 열린 때만)</span><input type="checkbox" id="f-mkthours" ${a.mktHours !== false ? 'checked' : ''}></label>
        <p class="dim small">금·은·원유·환율·지수는 기준 시장(미국 선물·외환·미국 증시)이 닫히면 바이비트 가격이 거의 멈춰 있다가 열릴 때 튈 수 있어요. 켜 두면 그때 새 진입·추가 매수만 쉬고, 열린 포지션 익절·손절은 계속 봐요.</p>
      </section>
      <section class="card" id="lossbrake"><div class="card-h"><b>손실 브레이크</b></div>
        ${num('f-lstreak', '연속 손실', a.lossStreak ?? 3, 0, 10, 1, '번이면 쉬기')}
        ${num('f-lpause', '쉬는 시간', a.lossPauseH ?? 2, 1, 48, 1, '시간')}
        ${num('f-dayloss', '하루 손실 한도(실전 서버)', a.dayLossPct ?? 50, 5, 50, 5, '% 잔고')}
        <p class="dim small">연속 손실: 오토가 연달아 이만큼 손실로 끝나면 정한 시간 동안 <b>새 진입만</b> 쉬어요(열린 포지션 관리는 계속). 0 = 안 씀. 하루 손실 한도: 오늘 매매 손익이 오늘 시작 잔고의 이만큼 손실이면 서버 실전 오토를 멈춰요(최대 50%, 출금·입금은 손실 아님).</p>
      </section>
      <section class="card"><div class="card-h"><b>추가 진입 (물타기)</b></div>
        <p class="dim">증거금 대비 손실이 기준 이상이고 조건이 맞으면 더 넣어요. 강제 기준을 넘으면 조건 없이 넣어요.</p>
        <table class="dca"><thead><tr><th></th><th>손실 기준</th><th>조건</th><th>강제</th><th>비중(잔고)</th></tr></thead><tbody>
        ${a.dca.map((d, i) => `<tr><td>${d.stage}차</td>
          <td><input type="number" data-dca="${i}" data-k="lossPct" value="${d.lossPct}" min="1" max="99"></td>
          <td><select data-dca="${i}" data-k="cond"><option value="rsi" ${d.cond === 'rsi' ? 'selected' : ''}>RSI</option><option value="bb" ${d.cond === 'bb' ? 'selected' : ''}>밴드</option></select></td>
          <td><input type="number" data-dca="${i}" data-k="forcePct" value="${d.forcePct}" min="1" max="99"></td>
          <td><input type="number" data-dca="${i}" data-k="sizePct" value="${d.sizePct}" min="0" max="100"></td></tr>`).join('')}
        </tbody></table>
        <p class="dim">비중을 0으로 두면 그 단계는 건너뛰어요.</p>
      </section>
      <section class="card"><div class="card-h"><b>자동 손절</b></div>
        <label class="field sw"><span>자동 손절 켜기</span><input type="checkbox" id="f-sl" ${a.autoSl ? 'checked' : ''}></label>
        ${num('f-slafter', '몇 차 진입 뒤부터', a.slAfterStage, 1, 4, 1, '차')}
        ${num('f-sldist', '청산가까지 거리의', a.slDistPct, 10, 98, 1, '% 지점')}
      </section>
      <div class="row2"><button type="button" class="btn ghost" data-act="defaults">기본값으로</button><button type="button" class="btn primary" data-act="save">저장</button></div>
      <h3 class="auto-more-h" id="more">⚡ 추가 기능 <small class="dim">켜고 끄면 바로 저장돼요</small></h3>
      <div id="auto-more"></div>`;
    RENDER.pro($('#auto-more'));
    let syms = [...a.symbols];
    let src = ['office', 'both'].includes(a.source) ? a.source : 'rule';
    let otf = a.officeTf || '15';
    let atf = a.tf || '5';
    let aexit = a.exit === 'atr' ? 'atr' : 'roe';
    const rsel = el.querySelector('#f-rule');
    if (rsel) rsel.onchange = () => { $('#f-rule-desc').textContent = RULES[rsel.value].desc; };
    el.onclick = async (e) => {
      const xb = e.target.closest('[data-exit]');
      if (xb) { aexit = xb.dataset.exit; el.querySelectorAll('[data-exit]').forEach((x) => x.classList.toggle('on', x === xb)); return; }
      const tb = e.target.closest('[data-atf]');
      if (tb) { atf = tb.dataset.atf; el.querySelectorAll('[data-atf]').forEach((x) => x.classList.toggle('on', x === tb)); return; }
      const ob = e.target.closest('[data-otf]');
      if (ob) { otf = ob.dataset.otf; el.querySelectorAll('[data-otf]').forEach((x) => x.classList.toggle('on', x === ob)); return; }
      const sb = e.target.closest('[data-src]');
      if (sb) { src = sb.dataset.src; el.querySelectorAll('[data-src]').forEach((x) => x.classList.toggle('on', x === sb)); return; }
      const c = e.target.closest('[data-sym]');
      if (c) {
        const s = c.dataset.sym;
        if (syms.includes(s)) syms = syms.filter((x) => x !== s);
        else if (syms.length < a.maxSymbols) syms.push(s);
        else { toast(`종목은 최대 ${a.maxSymbols}개예요`, true); return; }
        c.classList.toggle('on', syms.includes(s));
        return;
      }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'pro') { $('#more').scrollIntoView({ behavior: 'smooth' }); return; }
      if (b.dataset.act === 'manual') { go('manual'); return; }
      if (b.dataset.act === 'defaults') { S.settings = { ...S.settings, auto: { ...merge(null).auto, follow: a.follow } }; await saveSettings(); RENDER.auto(); toast('오토 설정을 기본값으로 돌렸어요(추가 기능·회의 진입 설정은 그대로)'); return; }
      if (b.dataset.act !== 'save') return;
      if (!syms.length) { toast('종목을 하나 이상 고르세요', true); return; }
      const n = (id, min, max) => {
        const v = Number($(`#${id}`).value);
        if (!Number.isFinite(v)) throw new Error('숫자를 확인하세요');
        return Math.min(max, Math.max(min, v));
      };
      try {
        const dca = a.dca.map((d) => ({ ...d }));
        el.querySelectorAll('[data-dca]').forEach((inp) => {
          const d = dca[Number(inp.dataset.dca)];
          d[inp.dataset.k] = inp.dataset.k === 'cond' ? inp.value : Math.min(100, Math.max(0, Number(inp.value) || 0));
        });
        S.settings = {
          ...S.settings,
          auto: {
            ...a, officeTf: otf, tf: atf, rule: $('#f-rule').value, brkN: n('f-brkn', 5, 200), exit: aexit, slAtr: n('f-slatr', 0.3, 10), tpAtr: n('f-tpatr', 0.3, 20), riskPct: n('f-risk', 0.1, 10), source: src, symbols: syms, lev: n('f-lev', 1, 100), firstPct: n('f-first', 1, 50), tpPct: n('f-tp', 1, 200), slPct: n('f-slpct', 0, 99),
            maxTrades: Math.round(n('f-trades', 1, 200)), addMax: Math.round(n('f-addmax', 0, 10)), addGapMin: n('f-addgap', 1, 720), officeMinConf: Math.round(n('f-oconf', 50, 95)), officeRr: Math.round(n('f-orr', 1, 3) * 10) / 10, officeConfirm: Math.round(n('f-ocnt', 1, 4)), lossStreak: Math.round(n('f-lstreak', 0, 10)), lossPauseH: n('f-lpause', 1, 48), dayLossPct: n('f-dayloss', 5, 50), addMinConf: Math.round(n('f-addconf', 50, 100)), addConfirm: Math.round(n('f-addcnt', 1, 5)), hours: n('f-hours', 0, 720), skipWeak: $('#f-weak').checked, btcAlign: $('#f-btcalign').checked, mktHours: $('#f-mkthours').checked,
            autoSl: $('#f-sl').checked, slAfterStage: Math.round(n('f-slafter', 1, 4)), slDistPct: n('f-sldist', 10, 98),
            dca: dca.map((d) => (d.sizePct === 0 ? { ...d, lossPct: 999, forcePct: 999 } : d)),
          },
          pro: { ...S.settings.pro }, // 추가 기능은 아래 칸에서 켜고 끄면 바로 저장(여기선 그대로 둠)
        };
        await saveSettings();
        toast(S.run && S.run.on ? '저장했어요 — 다음 판단부터 적용돼요' : '저장했어요');
      } catch (err) { toast(err.message, true); }
    };
  },

  async history() {
    const el = screenBody('history');
    el.innerHTML = '<section class="card"><div class="card-h"><b>종료된 매매</b><span class="dim">바이비트 기록</span></div><div id="closed">불러오는 중…</div></section><section class="card"><div class="card-h"><b>앱 기록</b></div><div id="applog"></div></section>';
    const lg = $('#applog');
    lg.innerHTML = S.logs.length ? '' : '<p class="dim">아직 기록이 없어요</p>';
    S.logs.slice(0, 120).forEach((l) => {
      const d = document.createElement('div');
      d.className = `logrow k-${l.kind}`;
      d.innerHTML = '<small></small><span></span>';
      d.querySelector('small').textContent = new Date(l.t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      d.querySelector('span').textContent = l.text;
      lg.appendChild(d);
    });
    const box = $('#closed');
    if (!S.client) { box.innerHTML = '<p class="dim">실전 키를 연결하면 보여요</p>'; return; }
    try {
      const { list, base, agg } = await tradeHistory(500);
      const st = tradeStats(list, base, agg ? agg.all : null);
      const bySrc = ['rule', 'office', 'manual'].map((k) => [k, tradeStats(list.filter((x) => x.src === k), base, agg ? (agg[k] || { n: 0, wins: 0, pnl: 0 }) : null)]).filter(([, v]) => v.n);
      const backfill = cloud.enabled() && S.mode === 'live' && S.key ? '<button type="button" class="btn" data-act="bfill">실전 기록 전부 가져오기(최대 2년)</button><p class="dim small" id="bfprog"></p>' : '';
      box.innerHTML = (agg && list.length < st.n ? `<p class="dim small">전체 ${st.n}건 중 최근 ${list.length}건을 보여요(합계는 전체 기준 · 서버 기록)</p>` : '') + backfill + (list.length ? `<p class="sum">${st.n}건 · 승 ${st.wins} 패 ${st.losses} · 승률 ${st.rate.toFixed(0)}% · 합계 <b class="${st.pnl >= 0 ? 'up' : 'down'}">${signed(st.pnl)} ${unit()}</b> (${signed(st.ret, 2)}%)</p>
        ${bySrc.length > 1 ? bySrc.map(([k, v]) => `<p class="sum small"><span class="srcb s-${k}">${SRC_LABEL[k]}</span> ${v.n}건 · 승률 ${v.rate.toFixed(0)}% · <b class="${v.pnl >= 0 ? 'up' : 'down'}">${signed(v.pnl)} ${unit()}</b> (${signed(v.ret, 2)}%)</p>`).join('') : ''}
        ${list.map((x, i) => `<div class="hrow"><span><b>#${st.n - i}</b> <span class="srcb s-${x.src}">${SRC_LABEL[x.src]}</span> ${esc(short(x.symbol))} ${x.side === 'long' ? '롱' : '숏'} ${x.lev}배${x.reason ? ` · ${esc(x.reason)}` : ''}</span>
          <span class="dim">${fmtPrice(x.entry)} → ${fmtPrice(x.exit)}</span>
          <b class="${x.pnl >= 0 ? 'up' : 'down'}">${signed(x.pnl)} ${unit()}</b>
          <small class="dim">${new Date(x.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small></div>`).join('')}` : '<p class="dim">종료된 매매가 없어요</p>');
      box.onclick = async (e) => { if (e.target.closest('[data-act="bfill"]')) { e.target.disabled = true; await backfillLive(); RENDER.history(); } };
    } catch (e) { box.textContent = bybit.explain(e); }
  },

  paper() {
    const el = screenBody('paper');
    const ps = paper.state();
    el.innerHTML = `<section class="card">
      <p>${S.mode === 'paper' ? '<b>지금 모의 투자 중이에요.</b>' : '지금은 실전이에요. 위쪽 <b>모의</b> 버튼으로 바꿀 수 있어요.'}</p>
      <p class="dim">바이비트 키 없이 실제 바이비트 시세로 이 기기 안에서만 주문해요. 수수료(0.055%)·익절·손절·청산까지 실제처럼 계산해요.</p>
      <div class="grid4 pgrid"><div><small>시작 금액</small>${money(ps.start)}</div><div><small>잔고</small>${money(ps.balance)}</div><div><small>열린 포지션</small>${Object.keys(ps.pos).length}개</div><div><small>거래</small>${ps.hist.length}회</div></div>
    </section>
    <section class="card"><div class="card-h"><b>처음부터 다시</b></div>
      <label class="field"><span>시작 금액</span><input type="number" id="pstart" value="${ps.start}" min="100" max="10000000" step="100" inputmode="decimal"><em>USDT(모의)</em></label>
      <p class="dim">초기화하면 모의 잔고·포지션·거래 기록이 모두 지워져요.</p>
      <button type="button" class="btn danger" data-act="preset">모의 계좌 초기화</button>
    </section>`;
    el.onclick = async (e) => {
      if (!e.target.closest('[data-act="preset"]')) return;
      if (S.run && S.run.on && S.mode === 'paper') { toast('오토 모드를 먼저 멈춰주세요', true); return; }
      const v = Math.min(1e7, Math.max(100, Number($('#pstart').value) || 10000));
      if (await confirmSheet('모의 계좌 초기화', [`잔고를 ${money(v)} USDT(모의)로 다시 시작해요. 모의 포지션·기록이 지워져요.`], '초기화', true)) {
        await paper.reset(v);
        await refresh();
        toast('모의 계좌를 초기화했어요');
        RENDER.paper();
      }
    };
  },

  backtest() {
    const el = screenBody('backtest');
    const a = S.settings.auto;
    const B = btUi;
    if (!B.syms) B.syms = [...a.symbols];
    el.innerHTML = `<section class="card"><div class="card-h"><b>백테스트 조건</b></div>
      <span class="lbl">봉</span><div class="seg">${[['5', '5분봉'], ['15', '15분봉'], ['60', '1시간봉']].map(([v, l]) => `<button type="button" data-btf="${v}" class="${B.tf === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="lbl">기간</span><div class="seg">${(B.tf === '5' ? [[30, '1개월'], [90, '3개월'], [180, '6개월']] : [[30, '1개월'], [90, '3개월'], [180, '6개월'], [365, '1년'], [730, '2년']]).map(([v, l]) => `<button type="button" data-bdays="${v}" class="${B.days === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="lbl">종목</span><div class="chips">${COINS.map((c) => `<button type="button" class="chip ${B.syms.includes(c) ? 'on' : ''}" data-bsym="${c}">${short(c)}</button>`).join('')}</div>
      <label class="field"><span>시작 금액</span><input type="number" id="bt-start" value="${B.start}" min="100" step="100" inputmode="decimal"><em>USDT</em></label>
      <p class="dim small">지금 오토 설정: ${autoSummary(a)}</p>
      ${B.tf === '5' ? '<p class="dim small">5분봉은 데이터가 많아 폰 메모리를 생각해 6개월까지만 돼요.</p>' : ''}
      <p class="dim small">오토 모드의 지표 신호 규칙으로 돌려요. 회의 판정은 과거의 롱숏 비율·공포탐욕 같은 자료가 없어 백테스트할 수 없어요.</p>
      <p class="dim small">계산은 보수적으로 해요: 한 봉 안에서 익절·손절이 둘 다 닿으면 1분봉으로 실제 순서 확인(같은 1분 안이면 손절로) · 수수료 0.055% 양쪽 · 실제 펀딩비 기록 · 청산 = 증거금 전부 잃음.</p>
      <div class="row2"><button type="button" class="btn primary" data-act="btrun" ${B.busy ? 'disabled' : ''}>백테스트 실행</button><button type="button" class="btn" data-act="btcmp" ${B.busy ? 'disabled' : ''}>설정 10가지 비교</button></div>
      <button type="button" class="btn primary big" data-act="btrules" ${B.busy ? 'disabled' : ''}>진입 규칙 7가지 비교</button>
      <p class="dim small">진입 규칙 비교: 같은 조건(10배 · 물타기 없음 · 변동성(ATR)에 맞춘 손절·익절 · 한 번 손절에 잔고 1%만 잃게)에서 진입 규칙만 바꿔 봐요 — RSI+밴드, +1시간 추세, 돌파 20봉/55봉, 눌림목.</p>
      <p class="dim" id="bt-prog">${esc(B.prog || '')}</p></section>
      <div id="bt-out"></div>`;
    if (B.view) renderBtOut();
    el.onclick = async (e) => {
      const t = e.target.closest('[data-btf],[data-bdays],[data-bsym],[data-act],[data-bv],[data-bapply]');
      if (!t || B.busy) return;
      if (t.dataset.btf) { B.tf = t.dataset.btf; if (B.tf === '5' && B.days > 180) B.days = 180; RENDER.backtest(); return; }
      if (t.dataset.bdays) { B.days = Number(t.dataset.bdays); RENDER.backtest(); return; }
      if (t.dataset.bsym) { const c = t.dataset.bsym; B.syms = B.syms.includes(c) ? B.syms.filter((x) => x !== c) : [...B.syms, c]; t.classList.toggle('on', B.syms.includes(c)); return; }
      if (t.dataset.bv !== undefined) { B.view = { ...B.view, pick: Number(t.dataset.bv) }; renderBtOut(); const d = document.getElementById('bt-detail'); if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'smooth' }); return; }
      if (t.dataset.bapply !== undefined) { await applyVariant(Number(t.dataset.bapply)); return; }
      if (['btrun', 'btcmp', 'btrules'].includes(t.dataset.act)) {
        if (!B.syms.length) { toast('종목을 하나 이상 고르세요', true); return; }
        B.start = Math.max(100, Number($('#bt-start').value) || 10000);
        await runBacktest({ btrun: 'one', btcmp: 'settings', btrules: 'rules' }[t.dataset.act]);
      }
    };
  },

  cloud() {
    const el = screenBody('cloud');
    if (!cloud.enabled()) {
      el.innerHTML = `<section class="card guide"><div class="card-h"><b>☁ 24시간 서버</b></div>
        <p class="dim">로그인하면 서버(Supabase, 서울)가 1분마다 <b>모의 투자의 익절·손절·청산</b>과 <b>오토 모드</b>를 대신 돌려요. 폰과 패드를 다 꺼도 계속되고, 같은 계정이면 어느 기기에서나 같은 화면이에요.</p>
        ${agreeBox('cl-agree')}
        ${cloud.googleReady() ? `<button type="button" class="btn gbtn big" data-act="clgoogle">${G_LOGO}<span>Google로 로그인</span></button><p class="dim small center">또는 이메일로</p>` : ''}
        <label class="field col"><span>이메일</span><input id="cl-email" class="sy-in" type="email" autocomplete="username" autocapitalize="off" value="${esc(store.lsGet('cloudEmail', ''))}"></label>
        <label class="field col"><span>비밀번호(8자 이상)</span><input id="cl-pw" class="sy-in" type="password" autocomplete="current-password"></label>
        <div class="row2"><button type="button" class="btn primary" data-act="cllogin">로그인</button><button type="button" class="btn ghost" data-act="clsignup">처음이면 가입</button></div>
        <p class="dim small">골드데스크 전용 서버예요 — 바이트데스크 계정과 따로라 새로 가입해요(같은 이메일 써도 돼요). 처음 로그인한 기기의 모의 계좌·설정·기록이 서버로 올라가요. 그다음 기기는 서버 걸 받아와요. 무료 서버라 최대 20명까지 받아요. <a href="privacy.html" target="_blank" rel="noopener">개인정보·이용 안내</a></p>
        <button type="button" class="btn ghost" data-guide="server">📘 24시간 서버 자세히</button></section>
`;
    } else {
      const b = cloud.info.beat;
      el.innerHTML = `<section class="card"><div class="card-h"><b>☁ 24시간 서버</b><span class="tag">연결됨</span></div>
        <p>${esc(cloud.email())} <span class="tag">${cloud.viaGoogle() ? 'Google' : '이메일'}</span></p>
        <p class="dim" id="cl-beat">${beatText()}${b && b.ms ? ` · 처리 ${(b.ms / 1000).toFixed(1)}초` : ''}${cloud.info.err ? ` · ⚠ ${esc(cloud.info.err)}` : ''}</p>
        <ul class="dim tight"><li>모의 투자: 주문·익절·손절·청산·오토 모드를 서버가 처리해요(1분마다 확인 — 익절·손절은 최대 1분 늦게 잡힐 수 있어요).</li>
        <li>이 기기는 4초마다 서버 결과를 받아 보여줘요. 주문·설정·오토 켜기/끄기는 서버로 보내요.</li>
        <li>실전: 설정 → 실전 바이비트 연결에서 키를 <b>서버에 맡기면</b> 서버가 24시간, 안 맡기면 앱이 켜져 있는 이 기기가 실전 오토를 돌려요.</li></ul>
        ${cloud.googleReady() && !cloud.viaGoogle() ? `<button type="button" class="btn gbtn" data-act="clgoogle">${G_LOGO}<span>Google 로그인으로 바꾸기</span></button><p class="dim small">이 이메일과 같은 Gmail로 로그인하면 지금 계정·기록 그대로 이어져요(다른 구글 계정이면 새 계정이 돼요).</p>` : ''}
        <button type="button" class="btn danger" data-act="cllogout">로그아웃</button></section>${tgCard()}
        <section class="card"><div class="card-h"><b>계정 삭제</b></div>
        <p class="dim small">서버에 있는 내 Gold Desk 모의 계좌·거래 기록·텔레그램 설정·맡긴 실전 키를 모두 지워요. 되돌릴 수 없어요. 로그인 계정은 Coin Desk와 같이 써서 남고, 바이비트 계정과 거기 열린 포지션도 그대로예요.</p>
        <button type="button" class="btn danger" data-act="cldelete">계정 삭제</button></section>`;
      if (!tgState) tgLoad();
    }
    el.onchange = (e) => { if (e.target.id === 'cl-agree') store.lsSet('agreed', e.target.checked); };
    el.onclick = async (e) => {
      if (await tgClick(e)) return;
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act2 = b.dataset.act;
      if (act2 === 'clgoogle') {
        await startGoogle(b);
      } else if (act2 === 'cllogin' || act2 === 'clsignup') {
        if (needAgree(el)) return;
        const mail = $('#cl-email').value.trim();
        const pw = $('#cl-pw').value;
        if (!mail || !pw) { toast('이메일과 비밀번호를 넣어주세요', true); return; }
        store.lsSet('cloudEmail', mail);
        b.disabled = true; b.textContent = '연결하는 중…';
        try {
          if (act2 === 'clsignup') { if (pw.length < 8) throw new Error('비밀번호는 8자 이상이에요'); await cloud.signup(mail, pw); } else await cloud.login(mail, pw);
          if (S.run && S.run.on && S.mode === 'paper') log('info', null, '서버 연결 — 모의 오토 모드는 이제 서버가 이어서 돌려요');
          const r = await cloud.start({ applied: onRemote, status: cloudStatus }, { firstTime: true });
          toast(r.imported ? '서버에 연결했어요 — 이 기기 데이터를 서버로 올렸어요' : '서버에 연결했어요 — 서버 데이터를 받아왔어요');
          setTimeout(() => location.reload(), 900);
        } catch (err) {
          if (err.code === 'full') cloud.logout();
          toast(err.message, true, err.code === 'full' ? 8000 : 3200); RENDER.cloud();
        }
      } else if (act2 === 'cllogout') {
        if (!(await confirmSheet('로그아웃', ['이 기기만 서버에서 빠져요. 서버는 계속 돌아요(오토 모드도). 이 기기엔 마지막으로 받은 데이터가 남아요.'], '로그아웃', true))) return;
        cloud.logout(); toast('로그아웃했어요');
        setTimeout(() => location.reload(), 600);
      } else if (act2 === 'cldelete') {
        if (!(await confirmSheet('계정을 지울까요?', ['서버의 내 Gold Desk 모의 계좌·거래 기록·텔레그램 설정·맡긴 실전 키가 모두 지워져요. 로그인 계정은 Coin Desk와 같이 써서 남아요.', '서버가 돌리던 오토(모의·실전)도 멈춰요. 바이비트에 열린 포지션은 걸어 둔 익절·손절대로 그대로예요.'], '다음', true))) return;
        if (!(await confirmSheet('정말 지울까요?', ['되돌릴 수 없어요. 이 기기에는 마지막으로 받은 데이터가 남아 로그인 없이 계속 쓸 수 있어요.'], '계정 삭제', true))) return;
        b.disabled = true; b.textContent = '지우는 중…';
        try {
          await cloud.deleteAccount();
          if (S.run && S.run.on) await engine.stop('계정 삭제');
          toast('Gold Desk 서버 데이터를 지웠어요');
          setTimeout(() => location.reload(), 900);
        } catch (err) { toast(err.message, true); RENDER.cloud(); }
      }
    };
  },

  guide() {
    const el = screenBody('guide');
    ui.gtab = renderGuide(el, ui.gtab || 'start');
    el.onclick = (e) => {
      const t = e.target.closest('[data-gtab]');
      if (t) { ui.gtab = renderGuide(el, t.dataset.gtab); window.scrollTo(0, 0); return; }
      const g = e.target.closest('[data-go]');
      if (g) go(g.dataset.go);
    };
  },

  sync() {
    const el = screenBody('sync');
    if (cloud.enabled()) { el.innerHTML = '<section class="card"><p>☁ 24시간 서버에 연결돼 있어서 깃허브 기기 연동은 쉬어요. 같은 서버 계정으로 로그인한 기기끼리 자동으로 맞춰져요.</p></section>'; el.onclick = null; return; }
    if (!sync.enabled()) {
      el.innerHTML = `<section class="card guide"><div class="card-h"><b>아이폰·아이패드 같이 보기</b></div>
        <p class="dim">설정·모의 잔액·포지션·오토 모드·매매 기록을 내 깃허브의 <b>비공개 저장소(Gist)</b> 하나에 올려서 두 기기가 같은 걸 보게 해요. 실전 바이비트 키는 옮기지 않아요(기기마다 따로 연결).</p>
        <ol><li><a href="https://github.com/settings/tokens/new?scopes=gist&description=golddesk-sync" target="_blank" rel="noopener"><b>여기</b></a>를 눌러 깃허브 토큰을 만들어요. 권한은 <b>gist</b> 하나만 체크된 그대로 두고, 만료(Expiration)는 원하는 대로.</li>
        <li>맨 아래 <b>Generate token</b> → 나온 <b>ghp_…</b> 값을 복사해요.</li>
        <li>아래에 붙여넣고 연결. 다른 기기에서도 같은 토큰을 넣으면 끝.</li></ol>
        <label class="field col"><span>깃허브 토큰</span><input id="sy-token" class="sy-in" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…"></label>
        <label class="field col"><span>이 기기 이름</span><input id="sy-name" class="sy-in" value="${esc(sync.guessName())}"></label>
        <button type="button" class="btn primary big" data-act="syconnect">연결하기</button>
        <p class="dim">처음 연결한 기기의 데이터가 올라가고, 그다음 기기는 그걸 받아와요. 그다음 기기에 있던 모의 기록은 덮어써져요.</p></section>`;
    } else {
      const i = sync.info;
      const lead = sync.isLeader();
      el.innerHTML = `<section class="card"><div class="card-h"><b>기기 연동</b><span class="tag">${lead ? '작동 중' : '보는 중'}</span></div>
        <p>이 기기: <b>${esc(sync.deviceName())}</b> · ${lead ? '오토 모드·모의 체결을 <b>이 기기</b>가 처리하고 올려요' : `<b>${esc(i.other || '다른 기기')}</b>가 작동 중 — 이 기기는 5초마다 받아서 보여줘요`}</p>
        <p class="dim" id="sy-st">${i.err ? `⚠ ${esc(i.err)}` : i.at ? `마지막으로 맞춘 시각 ${new Date(i.at).toLocaleTimeString('ko-KR')}` : '맞추는 중…'}</p>
        ${lead ? '' : '<button type="button" class="btn primary" data-act="sytake">이 기기에서 작동하기</button>'}
        <ul class="dim tight"><li>보기 기기에서 주문·청산·설정·오토 켜기/멈추기를 하면 그 기기가 바로 작동을 넘겨받아요.</li>
        <li>작동 기기 앱이 꺼지거나 잠들어 45초 동안 소식이 없으면, 켜져 있는 다른 기기가 자동으로 이어받아요(오토 모드도 거기서 계속).</li>
        <li>실전 모드는 각 기기에 바이비트 키를 따로 연결해야 그 기기가 작동할 수 있어요.</li></ul>
        <label class="field col"><span>이 기기 이름</span><input id="sy-name" class="sy-in" value="${esc(sync.deviceName())}"></label>
        <div class="row2"><button type="button" class="btn ghost" data-act="syname">이름 저장</button><button type="button" class="btn danger" data-act="sydisc">연동 끊기</button></div></section>`;
    }
    el.onclick = async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'syconnect') {
        b.disabled = true; b.textContent = '연결하는 중…';
        try {
          cw.silenceNext();
          const r = await sync.connect($('#sy-token').value, $('#sy-name').value);
          toast(r.created ? '연동을 만들었어요 — 다른 기기에도 같은 토큰을 넣으세요' : '연동했어요 — 다른 기기의 데이터를 받아왔어요');
        } catch (err) { toast(err.message, true); }
        RENDER.sync(); renderStrip();
      } else if (b.dataset.act === 'sytake') {
        if (S.mode === 'live' && !S.key) { toast('실전 모드라서 이 기기에 바이비트 키를 먼저 연결해야 해요', true); return; }
        await sync.claim(); toast('이 기기가 작동을 넘겨받았어요'); RENDER.sync();
      } else if (b.dataset.act === 'syname') {
        await sync.rename($('#sy-name').value); toast('이름을 저장했어요'); RENDER.sync();
      } else if (b.dataset.act === 'sydisc') {
        if (!(await confirmSheet('연동 끊기', ['이 기기만 연동에서 빠져요. 지금 데이터는 이 기기에 그대로 남고, 깃허브에 올라간 데이터도 그대로예요.'], '끊기', true))) return;
        await sync.disconnect(); toast('연동을 끊었어요'); RENDER.sync(); renderStrip();
      }
    };
  },

  pro(el = $('#auto-more')) {
    const p = S.settings.pro;
    const a = S.settings.auto;
    const ws = S.run && S.run.webStat;
    const feats = [
      { k: 'stormOn', chip: '폭풍 줄임' }, { k: 'addSpeed', chip: '속도 조절' }, { k: 'web', chip: '거미줄' }, { k: 'multi', chip: '멀티' }, { k: 'btcStrict', chip: '흐름 뚜렷' }, // 뉴스 반영은 서버가 있어야 해서 1단계엔 없음
    ];
    const onN = feats.filter((f) => p[f.k]).length;
    const tg = (k) => `<button type="button" class="pro-tg${p[k] ? ' on' : ''}" data-pro="${k}" aria-pressed="${p[k] ? 'true' : 'false'}">${p[k] ? '켬' : '끔'}</button>`;
    const card = (k, ico, title, desc, stat) => `<section class="pro-f${p[k] ? '' : ' off'}" data-feat="${k}">${pixIcon(PIX[ico])}<div>
      <div class="pro-f-h"><b>${title}</b>${tg(k)}</div><p>${desc}</p><div class="pro-stat">${stat}</div></div></section>`;
    const wx = (sym) => (S.analysis[sym] && S.analysis[sym].weather) || { tier: 'cloudy', pctile: null };
    const btc = wx(COINS[0]); // 큰 바늘 = 금
    const rest = COINS.filter((c) => c !== COINS[0]);
    const pctTxt = (w) => (w.pctile == null ? '시세 받는 중' : `흔들림 ${Math.round(w.pctile * 100)}%`);
    const cap = (sym, big = false) => { const w = wx(sym); const W = WEATHER[w.tier]; return `<div class="g-cap" data-sym="${sym}"><b>${short(sym)}</b> ${W.icon} ${W.name}${big ? ` · ${pctTxt(w)}` : w.pctile == null ? ' · 받는 중' : ''}</div>`; };
    const rank = [...COINS].sort((x, y) => (wx(y).pctile ?? -1) - (wx(x).pctile ?? -1));
    const lv = p.levByWeather || {};
    const openN = Object.keys((S.run && S.run.on && S.run.trades) || {}).length;
    el.innerHTML = `
      <button type="button" class="pro-what" data-act="prowhat"><span>추가 기능 한눈에</span><b>켰을 때와 비교 ▸</b></button>
      <section class="card pro-gain"><div class="card-h"><b>🕸 거미줄로 본 이득</b></div>
        ${ws && ws.n ? `<div class="big" id="web-gain">${usd(ws.gain, true)}</div>
          <p class="dim small">거미줄 진입 ${ws.n}번 · 10칸 다 채움 ${ws.full}번 — 첫 가격에 한 번에 들어갔을 때보다 싸게(롱)·비싸게(숏) 산 만큼이에요. 끝난 손익이 아니라 들어간 가격 차이예요.</p>`
          : `<div class="big dim" id="web-gain">아직 기록이 없어요</div><p class="dim small">거미줄 진입을 켜고 오토가 들어가면 여기에 쌓여요(${S.run && S.run.env === 'live' ? '실전' : '모의'} 오토 기준).</p>`}
      </section>
      <section class="pro-sum"><div class="pro-ring${onN ? '' : ' off'}"><b id="pro-n">${onN}/${feats.length}</b><small>켜짐</small></div>
        <div><b>추가 기능</b><p class="dim small">오토 모드(모의·실전)에 바로 적용돼요.</p>
        <div class="pro-chips">${feats.map((f) => `<span class="${p[f.k] ? 'on' : ''}">${f.chip}</span>`).join('')}</div></div></section>
      ${card('stormOn', 'storm', '폭풍 비중 줄임',
        `날씨가 <b>폭풍</b>(5분봉 흔들림이 최근 기록 상위 20%)이면 1차 증거금을 ${p.stormFirstCut}% 줄여서 들어가요. 예전 '폭풍 때 1차 비중 줄이기'와 똑같이 작동해요(규칙+회의 모드의 회의 판정 진입은 그대로).`,
        `<span class="num">백테스트로 확인</span><small>금·은·원유·환율·지수로는 아직 비교 전이에요 — 백테스트 화면에서 켬/끔을 바꿔 직접 비교해 보세요. 폭풍 때 한 번에 크게 잃는 것만 줄이는 기능이에요.</small>
        <div class="pro-cut">${[20, 30, 50].map((c) => `<button type="button" class="${Number(p.stormFirstCut) === c ? 'on' : ''}" data-cut="${c}">${c}% 줄임</button>`).join('')}</div>`)}
      ${card('addSpeed', 'speed', '추가 진입 속도 조절',
        `그 종목 15분봉 흐름이 내 포지션과 같은 방향이면 추가 진입 간격을 절반으로 줄여 더 빨리 채워요.`,
        `<span class="num">기본 끔</span><small>금·은·원유·환율·지수로는 아직 검증 전이라 기본은 꺼져 있어요.</small>`)}
      ${card('web', 'web', '거미줄 진입',
        `1차 증거금을 <b>${p.webN || 10}칸</b>으로 나눠 한 칸만 먼저 들어가요. 값이 불리하게 갈수록(손절까지 거리의 절반 안에서) 한 칸씩 더 채우고, <b>5분이 지나면 지금 값이 평단보다 유리할 때만</b> 남은 칸을 한 번에 다 채워요.`,
        `<span class="num">기본 끔</span><small>평단을 조금 유리하게 만드는 기능이에요. 금·은·원유·환율·지수로는 아직 검증 전이라 기본은 꺼져 있어요(켜면 바로 적용).</small>`)}
      ${card('multi', 'multi', '멀티 포지션',
        `여러 종목에 동시에 들어가요. 끄면 한 번에 한 종목만 — 열린 오토 포지션이 있으면 다른 종목 신호는 건너뛰어요.`,
        `<span class="num">${openN}개</span><small>지금 열린 오토 포지션</small>`)}
      ${card('btcStrict', 'speed', '흐름 뚜렷할 때만',
        `새 진입(규칙·회의)은 <b>그 종목 15분봉 흐름이 같은 방향으로 뚜렷할 때만</b> 들어가요 — 오름이면 롱만, 내림이면 숏만, <b>애매하면 안 들어가요</b>. 추가 매수는 그대로예요. 오토 설정의 '15분 흐름과 같은 방향만'은 반대일 때만 막고 애매할 땐 들여보내요.`,
        `<span class="num">기본 끔</span><small>진입이 꽤 줄어서 기본은 꺼져 있어요. 금·은·원유·환율·지수로는 아직 검증 전이에요.</small>`)}
      <section class="card radar" id="radar"><div class="card-h"><b>📡 변동성 레이더</b><span class="tag">5분봉</span></div>
        ${gaugeSvg(btc.pctile, true)}${cap(COINS[0], true)}
        <div class="tier-btns">${['clear', 'cloudy', 'storm'].map((t) => `<span class="${t}${btc.tier === t ? ' on' : ''}">${WEATHER[t].icon} ${WEATHER[t].name}</span>`).join('')}</div>
        <div class="gauges4">${rest.map((c) => `<div>${gaugeSvg(wx(c).pctile)}${cap(c)}</div>`).join('')}</div>
        <p class="dim small">바늘은 지금 시세 흔들림이에요 — 5분봉 ATR(14)÷가격이 최근 약 33시간 기록 중 어디쯤인지(왼쪽 잔잔 → 오른쪽 출렁).</p>
      </section>
      <section class="card"><div class="card-h"><b>🏆 지금 흔들림 순위</b></div>
        ${rank.map((c, i) => { const w = wx(c); const lvN = { clear: 1, cloudy: 2, storm: 3 }[w.tier]; return `<div class="rank-row"><b>${i + 1}</b><span><b>${short(c)}</b><br><small class="dim">${pctTxt(w)}</small></span><span class="wxchip">${WEATHER[w.tier].icon} ${WEATHER[w.tier].name}</span><span class="meter3">${[1, 2, 3].map((j) => `<i class="${j <= lvN ? 'on' : ''}"></i>`).join('')}</span></div>`; }).join('')}
      </section>
      <section class="card wx-legend"><div class="card-h"><b>날씨 보는 법</b></div>
        <div>☀️ <b>맑음</b> — 흔들림 하위 50% · ${p.on ? `배율 ${lv.clear}배` : `배율 ${a.lev}배(날씨별 배율 꺼짐)`}</div>
        <div>⛅ <b>흐림</b> — 50~80% · ${p.on ? `배율 ${lv.cloudy}배` : `배율 ${a.lev}배`}</div>
        <div>⛈️ <b>폭풍</b> — 상위 20% · ${p.on ? `배율 ${lv.storm}배` : `배율 ${a.lev}배`} · ${p.stormOn ? `1차 비중 ${p.stormFirstCut}% 줄임` : '1차 비중 그대로(폭풍 비중 줄임 꺼짐)'}</div>
      </section>
      <section class="card" id="wxlev"><div class="card-h"><b>날씨별 배율</b><span class="dim">시장 날씨 따라</span></div>
        <label class="field sw"><span>날씨별 배율 켜기(끄면 오토 설정의 배율 ${a.lev}배 하나로)</span><input type="checkbox" id="f-pro" ${p.on ? 'checked' : ''}></label>
        ${[['f-wc', '☀️ 맑음 배율', lv.clear], ['f-wy', '⛅ 흐림 배율', lv.cloudy], ['f-ws', '⛈️ 폭풍 배율', lv.storm]].map(([id, label, v]) => `<label class="field"><span>${label}</span><input type="number" id="${id}" value="${v}" min="1" max="100" step="1" inputmode="decimal"><em>배</em></label>`).join('')}
        <p class="dim small">날씨 = 5분봉 변동성(ATR)이 최근 이력에서 하위 50%면 맑음, 80% 넘으면 폭풍. 폭풍 때 1차 비중은 위 '폭풍 비중 줄임' 카드에서 바꿔요.</p>
        <button type="button" class="btn primary wide" data-act="wxsave">날씨별 배율 저장</button>
      </section>`;
    el.onclick = async (e) => {
      e.stopPropagation(); // 오토 설정 화면 안에 있을 때 그 화면 버튼 처리와 안 섞이게
      const g = e.target.closest('[data-go]');
      if (g) { go(g.dataset.go); return; }
      if (e.target.closest('[data-act="prowhat"]')) { proIntro(); return; }
      if (e.target.closest('[data-act="wxsave"]')) {
        const n = (id) => { const v = Number($(`#${id}`).value); if (!Number.isFinite(v)) throw new Error('숫자를 확인하세요'); return Math.round(Math.min(100, Math.max(1, v))); };
        try {
          S.settings.pro = { ...S.settings.pro, on: $('#f-pro').checked, levByWeather: { clear: n('f-wc'), cloudy: n('f-wy'), storm: n('f-ws') } };
          await saveSettings(); toast(S.run && S.run.on ? '저장했어요 — 다음 진입부터 적용돼요' : '저장했어요'); RENDER.pro(el);
        } catch (err) { toast(err.message, true); }
        return;
      }
      const cut = e.target.closest('[data-cut]');
      if (cut) {
        S.settings.pro = { ...S.settings.pro, stormFirstCut: Number(cut.dataset.cut) };
        await saveSettings(); toast(`폭풍 때 1차 비중을 ${cut.dataset.cut}% 줄여요`); RENDER.pro(el); return;
      }
      const t = e.target.closest('[data-pro]');
      if (!t) return;
      const k = t.dataset.pro;
      const next = !S.settings.pro[k];
      const name = { stormOn: '폭풍 비중 줄임', addSpeed: '추가 진입 속도 조절', web: '거미줄 진입', multi: '멀티 포지션', news: '뉴스 반영', btcStrict: '흐름 뚜렷할 때만' }[k];
      if (next && k === 'addSpeed'
        && !(await confirmSheet(`${name} 켜기`, ['금·은·원유·환율·지수로는 아직 <b>검증 전</b>인 기능이에요. 추가 매수가 더 빨리 쌓여요.', '그래도 켤까요? 언제든 다시 끌 수 있어요.'], '켜기'))) return;
      if (next && k === 'news'
        && !(await confirmSheet(`${name} 켜기`, [`회의 판정 합계에 뉴스 점수를 <b>최대 ±${(2 * NEWS_W).toFixed(1)}</b>까지 더해요(판정 기준 ±1.5). 오토 진입이 바뀔 수 있어요.`, '과거 뉴스 자료가 없어 <b>백테스트로 확인 못 한</b> 기능이에요. 제목 낱말로 좋은·나쁜 뉴스를 가르기 때문에 틀릴 때도 있어요.', '그래도 켤까요? 언제든 다시 끌 수 있어요.'], '켜기'))) return;
      if (next && k === 'btcStrict'
        && !(await confirmSheet(`${name} 켜기`, ['그 종목 15분 흐름이 애매하거나 반대면 <b>새 진입을 안 해요</b>(규칙·회의 모두). 추가 매수는 그대로예요.', '<b>진입이 꽤 줄어요</b>. 금·은·원유·환율·지수로는 아직 검증 전이에요.', '그래도 켤까요? 언제든 다시 끌 수 있어요.'], '켜기'))) return;
      S.settings.pro = { ...S.settings.pro, [k]: next };
      await saveSettings();
      toast(`${name} ${next ? '켰어요' : '껐어요'}`);
      RENDER.pro(el);
    };
  },

  manual() {
    const el = screenBody('manual');
    const M = manualCfg();
    const a = S.settings.auto;
    let fol = a.follow || 'paper';
    let lm = M.levMode; let ex = M.exit; let ad = M.adopt ? 'on' : 'off';
    const seg = (key, cur, opts) => `<div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button type="button" data-${key}="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const fld = (id, label, v, min, max, step, unit) => `<label class="field"><span>${label}</span><input type="number" id="${id}" value="${v}" min="${min}" max="${max}" step="${step}" inputmode="decimal"><em>${unit}</em></label>`;
    el.innerHTML = `<p class="dim small">사무실에서 <b>직접 회의를 열고</b> 나온 판정으로 진입할 때 쓰는 설정이에요. 오토 모드(자동 회의)는 오토 모드 설정을 따라요.</p>
      <section class="card"><div class="card-h"><b>판정 바로 진입</b></div>
        ${seg('fol', fol, [['off', '끔'], ['paper', '모의만'], ['all', '모의+실전']])}
        <p class="dim">회의 시작을 눌러 LONG/SHORT가 나오면 버튼 없이 바로 진입해요(아래 설정대로). 같은 방향 포지션이 있으면 추가 매수, 반대 방향이면 건너뛰어요.</p>
        <p class="warn">모의+실전은 실제 돈으로 바로 주문돼요.</p></section>
      <section class="card"><div class="card-h"><b>증거금 · 배율</b></div>
        ${fld('m-pct', '증거금(사용 가능 잔고의)', M.pct, 0, 50, 1, '%')}
        <p class="dim small">0 = 매매 화면에서 고른 %(판정 바로 진입은 오토 1차 ${a.firstPct}%)</p>
        <span class="lbl">배율</span>
        ${seg('lm', lm, [['ui', '매매 화면 배율'], ['weather', '날씨별 배율'], ['fixed', '직접 정함']])}
        ${fld('m-lev', '직접 정한 배율', M.lev, 1, 100, 1, '배')}
        <p class="dim small">매매 화면 배율 = 진입 버튼은 매매 화면 슬라이더, 판정 바로 진입은 날씨별(꺼져 있으면 오토 ${a.lev}배). 실전은 ${LIMITS.maxLev}배까지만.</p></section>
      <section class="card"><div class="card-h"><b>익절 · 손절</b></div>
        ${seg('ex', ex, [['plan', '판정 거리 그대로'], ['roe', '직접 % 정함']])}
        ${fld('m-tp', '익절(증거금 대비)', M.tpPct, 1, 500, 1, '%')}
        ${fld('m-sl', '손절(증거금 대비)', M.slPct, 1, 99, 1, '%')}
        <p class="dim small">판정 거리 그대로 = 회의가 정한 손절·목표까지 % 거리를 지금 가격에서 다시 잼. 직접 % = 위 익절·손절 %(예: 30배에 익절 20%면 가격 0.67%).</p></section>
      <section class="card"><div class="card-h"><b>진입 조건</b></div>
        ${fld('m-conf', '최소 확신도', M.minConf, 0, 95, 5, '% 이상')}
        ${fld('m-age', '판정 유효 시간', M.maxAgeMin, 5, 240, 5, '분')}
        <p class="dim small">확신도가 낮거나 유효 시간이 지난 판정은 진입 버튼을 숨기고, 판정 바로 진입도 안 해요. 0% = 제한 없음.</p></section>
      <section class="card" id="m-adopt"><div class="card-h"><b>오토가 이어받기</b></div>
        ${seg('ad', ad, [['off', '끔'], ['on', '켬']])}
        <p class="dim">켜면 직접 연 회의 포지션(진입 버튼·판정 바로 진입)을 <b>오토 모드가 이어받아</b> 오토 설정대로 관리해요 — 같은 방향 판정·신호가 나오면 추가 매수, 익절·손절이 빠지면 다시 걸기.</p>
        <p class="dim small">오토가 그 종목을 돌리고 있을 때(같은 모의/실전)만 · 진입 뒤 24시간 안 포지션만. 이어받은 매매는 오토 하루 횟수·손실 브레이크엔 안 세요. 익절·손절이 둘 다 걸려 있으면 그 가격을 지키고, 없으면 오토 물타기·익절 %·손절 방식으로 관리해요.</p></section>
      <div class="row2"><button type="button" class="btn ghost" data-act="mdefaults">기본값으로</button><button type="button" class="btn primary" data-act="msave">저장</button></div>`;
    el.onclick = async (e) => {
      const sb = e.target.closest('[data-fol],[data-lm],[data-ex],[data-ad]');
      if (sb) {
        if (sb.dataset.fol) {
          if (sb.dataset.fol === 'all' && fol !== 'all' && !(await confirmSheet('실전에서도 판정 바로 진입', ['실전일 때 회의 판정이 나오면 확인 없이 실제 돈으로 바로 주문해요.', '원금 손실이 날 수 있어요.'], '켜기', true))) return;
          fol = sb.dataset.fol;
        } else if (sb.dataset.lm) lm = sb.dataset.lm; else if (sb.dataset.ad) ad = sb.dataset.ad; else ex = sb.dataset.ex;
        sb.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === sb));
        return;
      }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'mdefaults') { S.settings = { ...S.settings, manual: { ...MANUAL } }; await saveSettings(); RENDER.manual(); toast('회의 진입 설정을 기본값으로 돌렸어요'); return; }
      if (b.dataset.act !== 'msave') return;
      const n = (id, min, max) => { const v = Number($(`#${id}`).value); if (!Number.isFinite(v)) throw new Error('숫자를 확인하세요'); return Math.min(max, Math.max(min, v)); };
      try {
        const manual = { pct: Math.round(n('m-pct', 0, 50)), levMode: lm, lev: Math.round(n('m-lev', 1, 100)), exit: ex, tpPct: n('m-tp', 1, 500), slPct: n('m-sl', 1, 99), minConf: Math.round(n('m-conf', 0, 95)), maxAgeMin: Math.round(n('m-age', 5, 240)), adopt: ad === 'on' };
        S.settings = { ...S.settings, manual, auto: { ...S.settings.auto, follow: fol } };
        await saveSettings(); toast('회의 진입 설정을 저장했어요');
      } catch (err) { toast(err.message, true); }
    };
  },

  install() {
    const el = screenBody('install');
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    el.innerHTML = `<section class="card guide"><div class="card-h"><b>${ios ? '아이폰 (사파리)' : '안드로이드 (크롬)'}</b></div><ol>
      ${ios ? '<li>사파리에서 이 주소를 열어요.</li><li>아래 가운데 <b>공유 버튼(□↑)</b>을 눌러요.</li><li><b>홈 화면에 추가</b> → <b>추가</b>.</li><li>홈 화면의 바이트데스크 아이콘으로 열어요.</li>'
        : '<li>크롬에서 이 주소를 열어요.</li><li>오른쪽 위 <b>⋮</b> → <b>앱 설치</b>(또는 홈 화면에 추가).</li><li>홈 화면 아이콘으로 열어요.</li>'}
      </ol>${deferredInstall ? '<button type="button" class="btn primary" data-act="inst">지금 설치</button>' : ''}</section>`;
    el.onclick = async (e) => {
      if (e.target.closest('[data-act="inst"]') && deferredInstall) { deferredInstall.prompt(); deferredInstall = null; }
    };
  },
};

// ── 설치 배너·서비스워커 ──────────────────────────────────────
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
function installBanner() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone || store.lsGet('ibClosed', false)) return;
  const b = $('#install-banner');
  b.hidden = false;
  $('#ib-go').onclick = () => { b.hidden = true; go('install'); };
  $('#ib-close').onclick = () => { b.hidden = true; store.lsSet('ibClosed', true); };
}

// 설정 → 업데이트 확인: 서버의 최신 버전과 비교해서 다르면 바로 새로 불러옴(앱 껐다 켤 필요 없음)
let swReg = null;
// ── 자동 업데이트 ─────────────────────────────────────────────
// 새 버전이 올라오면 알아서 다시 불러옴(포지션·오토 모드는 그대로 이어짐). 주문 확인창·입력 중·회의 중엔 기다렸다가.
const cmpVer = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number); for (let i = 0; i < 3; i += 1) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
function busyNow() {
  if (!$('#sheet').hidden) return true;
  const a = document.activeElement;
  if (a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName)) return true;
  const mb = document.getElementById('meet-btn');
  if (mb && mb.disabled) return true;
  if (btUi.busy) return true;
  return false;
}
async function remoteVersion() {
  const r = await fetch(`./js/app.js?v=${Date.now()}`, { cache: 'no-store' });
  return ((await r.text()).match(/const VERSION = '([^']+)'/) || [])[1] || null;
}
let autoUpdWait = null;
async function autoUpdate() {
  if (document.visibilityState !== 'visible') return;
  const last = store.lsGet('autoUpdAt', 0);
  if (Date.now() - last < 2 * 60e3) return; // 다시 불러온 직후 반복 방지
  let remote;
  try { remote = await remoteVersion(); } catch { return; }
  if (!remote || cmpVer(remote, VERSION) <= 0) return;
  if (busyNow()) { clearTimeout(autoUpdWait); autoUpdWait = setTimeout(autoUpdate, 15000); return; }
  store.lsSet('autoUpdAt', Date.now());
  store.lsSet('updatedFrom', VERSION);
  if (S.run && S.run.on) log('info', null, `v${remote}로 자동 업데이트 — 오토 모드는 이어서 실행돼요`);
  toast(`새 버전 v${remote}로 바꿔요…`);
  try { if (swReg && swReg.update) await swReg.update(); } catch { /* 무시 */ }
  if (swReg && swReg.waiting) { swReg.waiting.postMessage('skip'); setTimeout(() => location.reload(), 1500); } else setTimeout(() => location.reload(), 800);
}
function afterUpdateNotice() {
  const from = store.lsGet('updatedFrom', null);
  if (!from) return;
  store.lsSet('updatedFrom', null);
  if (from !== VERSION) toast(`v${from} → v${VERSION}로 자동 업데이트됐어요`, false, 5000);
}

async function checkUpdate() {
  const sub = $('#updsub');
  if (sub) sub.textContent = '확인 중…';
  try {
    if (swReg && swReg.update) await swReg.update().catch(() => {});
    const r = await fetch(`./js/app.js?v=${Date.now()}`, { cache: 'no-store' });
    const remote = ((await r.text()).match(/const VERSION = '([^']+)'/) || [])[1];
    const waiting = swReg && (swReg.waiting || swReg.installing);
    if ((remote && remote !== VERSION) || waiting) {
      if (sub) sub.textContent = `v${remote || '새 버전'}로 바꾸는 중…`;
      toast(`v${remote || '새 버전'}로 업데이트해요`);
      store.lsSet('updatedFrom', VERSION);
      if (S.run && S.run.on) log('info', null, '업데이트로 다시 불러옴 — 오토 모드는 이어서 실행돼요');
      if (swReg && swReg.waiting) { swReg.waiting.postMessage('skip'); setTimeout(() => location.reload(), 1500); return; }
      setTimeout(() => location.reload(), 600);
      return;
    }
    if (sub) sub.textContent = `지금 v${VERSION} · 최신 버전이에요`;
    toast(`최신 버전이에요 (v${VERSION})`);
  } catch {
    if (sub) sub.textContent = '확인 실패 — 인터넷 연결을 확인하세요';
    toast('업데이트를 확인하지 못했어요 — 인터넷 연결을 확인하세요', true);
  }
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    swReg = reg || null;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && reg && reg.update) reg.update().catch(() => {}); });
    const ask = (w) => {
      // 새 버전이 준비되면 바로(입력·확인창·회의 중이면 끝난 뒤) 바꿈
      const go2 = () => {
        if (busyNow()) { setTimeout(go2, 15000); return; }
        store.lsSet('updatedFrom', VERSION);
        if (S.run && S.run.on) log('info', null, '자동 업데이트로 다시 불러옴 — 오토 모드는 이어서 실행돼요');
        w.postMessage('skip');
      };
      go2();
    };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 30 * 60e3);
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

// ── 시작 ──────────────────────────────────────────────────────
// ── 백테스트 ──────────────────────────────────────────────────
const btUi = { tf: '15', days: 365, start: 10000, syms: null, busy: false, prog: '', view: null };
const btMem = {};
const TF_NAME = { 5: '5분봉', 15: '15분봉', 60: '1시간봉' };
const SRC_LABEL = { rule: '규칙', office: '회의', manual: '수동' };
// 오토 설정 한 줄 요약
function autoSummary(a, pro = S.settings.pro) {
  const rule = RULES[a.rule || 'rsibb'].name;
  const lev = pro.on ? '날씨별 배율' : `${a.lev}배`;
  if (a.exit === 'atr') return `${rule} · ${lev} · 손절 ${a.slAtr} ATR · 익절 ${a.tpAtr} ATR · 1회 위험 ${a.riskPct}% · 물타기 없음`;
  const dcaTxt = a.dca.filter((d) => d.sizePct > 0).map((d) => `${d.stage}차 ${d.sizePct}%`).join('·') || '없음';
  return `${rule} · ${lev} · 1차 ${a.firstPct}% · 익절 ${a.tpPct}% · 손절 ${a.slPct > 0 ? `${a.slPct}%` : '없음'} · 물타기 ${dcaTxt} · 자동 손절 ${a.autoSl ? `${a.slAfterStage}차 뒤` : '끔'}${a.skipWeak ? ' · 약한 신호 제외' : ''}${a.btcAlign !== false ? ' · 15분 흐름 따라' : ''}${a.mktHours !== false ? ' · 쉬는 시간 쉼' : ''}${(a.source || 'rule') !== 'rule' ? ` · 회의 확신 ${a.officeMinConf ?? 65}%↑${(a.officeRr ?? 2) !== 2 ? ` · 회의 익절 ×${a.officeRr}` : ''}${(a.officeConfirm ?? 1) > 1 ? `·${a.officeConfirm}번 연속` : ''}` : ''}`;
}
// 큰 수익률은 짧게(+12,345% → +12,345%, 소수점 없음)
const pctBig = (v) => `${signed(v, Math.abs(v) >= 1000 ? 0 : 1)}%`;
function btProg(t) { btUi.prog = t; const p = document.getElementById('bt-prog'); if (p) p.textContent = t; }
const tick0 = () => new Promise((r) => setTimeout(r, 0));

// 과거 차트·펀딩비: 받은 건 6시간 동안 이 기기에 보관(다시 돌릴 때 빠르게)
async function btData(sym, tf, days, i, n) {
  const k = `bt:${sym}:${tf}:${days}`;
  if (btMem[k] && Date.now() - btMem[k].at < 6 * 3600e3) return btMem[k];
  let d = await store.get(k);
  if (!d || Date.now() - d.at > 6 * 3600e3) {
    const bars = await bt.downloadBars(S.market, sym, tf, days, (f) => btProg(`차트 받는 중 ${short(sym)} ${Math.round(f * 100)}% (${i + 1}/${n})`));
    btProg(`펀딩비 기록 받는 중 ${short(sym)} (${i + 1}/${n})`);
    let fund = [];
    try { fund = bars.length ? await bt.downloadFunding(S.market, sym, bars[0].t, bars[bars.length - 1].t + bt.TF_MS[tf]) : []; } catch { /* 펀딩 없이 */ }
    d = { at: Date.now(), bars, fund };
    try { await store.set(k, d); } catch { /* 저장 공간 부족이면 이번만 */ }
  }
  btMem[k] = d;
  return d;
}

// 1분봉(겹친 봉 확인용) — 종목별로 이 기기에 보관
async function btFine(syms, tf) {
  const fine = new Map();
  for (const sym of syms) {
    const saved = (await store.get(`bt1m:${sym}:${tf}`)) || {};
    for (const [t, mins] of Object.entries(saved)) fine.set(`${sym}:${t}`, mins);
  }
  return fine;
}
async function btFetchFine(keys, tf, fine, label) {
  const todo = keys.filter((k) => !fine.has(k));
  let done = 0;
  const bySym = {};
  const worker = async () => {
    while (todo.length) {
      const k = todo.shift();
      const [sym, t] = k.split(':');
      try {
        const mins = await bt.downloadMinutes(S.market, sym, Number(t), tf);
        fine.set(k, mins.map((m) => ({ h: m.h, l: m.l })));
        (bySym[sym] = bySym[sym] || {})[t] = fine.get(k);
      } catch { fine.set(k, []); }
      done += 1;
      if (done % 10 === 0) btProg(`${label}익절·손절이 한 봉에 겹친 ${keys.length}곳을 1분봉으로 확인 중 ${done}/${keys.length}`);
    }
  };
  await Promise.all([1, 2, 3, 4, 5].map(worker));
  for (const [sym, add] of Object.entries(bySym)) {
    const k = `bt1m:${sym}:${tf}`;
    try { await store.set(k, { ...((await store.get(k)) || {}), ...add }); } catch { /* 저장 공간 부족이면 이번만 */ }
  }
}

async function runBacktest(mode) {
  const B = btUi;
  B.busy = true; B.view = null; RENDER.backtest();
  try {
    const data = {};
    // 지표 준비용 봉(약 260봉)을 기간 앞에 더 받고, 매매는 고른 기간 안에서만(1개월처럼 짧은 기간도 기간 전체를 시험)
    const warm = Math.ceil((260 * bt.TF_MS[B.tf]) / 86400e3);
    const fromT = Date.now() - B.days * 86400e3;
    for (const [i, sym] of B.syms.entries()) {
      const d = await btData(sym, B.tf, B.days + warm, i, B.syms.length);
      if (d.bars.length < 300) { toast(`${short(sym)} 과거 차트가 너무 짧아 빼요`); continue; }
      btProg(`지표 계산 중 ${short(sym)}…`); await tick0();
      data[sym] = { bars: d.bars, fund: d.fund, P: bt.prepare(d.bars, B.tf), inst: await S.market.instrument(sym) };
    }
    if (!Object.keys(data).length) throw new Error('돌릴 차트가 없어요');
    const base = S.settings.auto;
    const list = mode === 'rules' ? bt.ruleVariants(base) : mode === 'settings' ? bt.variants(base) : [{ name: '지금 설정', cfg: base }];
    const runs = [];
    const fine = await btFine(B.syms, B.tf);
    for (const [i, v] of list.entries()) {
      btProg(`시뮬레이션 ${i + 1}/${list.length} — ${v.name}`); await tick0();
      const pro = v.noPro ? { ...S.settings.pro, on: false } : S.settings.pro; // 배율을 정한 설정은 프로 모드(날씨별 배율)를 끄고 돌림
      let r = bt.simulate(data, v.cfg, pro, { start: B.start, tf: B.tf, fine, from: fromT });
      // 한 봉 안에서 익절·손절이 겹친 봉은 1분봉을 받아 실제 순서로 다시 계산(경로가 바뀌면 새 겹침이 생겨 몇 번 반복)
      for (let pass = 0; pass < 6 && r.ambig.length; pass += 1) {
        await btFetchFine(r.ambig, B.tf, fine, `${v.name} · `);
        r = bt.simulate(data, v.cfg, pro, { start: B.start, tf: B.tf, fine, from: fromT });
      }
      runs.push({ ...v, r });
    }
    const all = Object.values(data).map((x) => x.bars);
    const from = Math.max(fromT, Math.min(...all.map((b) => b[0].t)));
    const to = Math.max(...all.map((b) => b[b.length - 1].t));
    B.view = { runs, pick: 0, tf: B.tf, days: B.days, syms: Object.keys(data), from, to };
    btProg(`끝 — ${new Date(from).toLocaleDateString('ko-KR')} ~ ${new Date(to).toLocaleDateString('ko-KR')} · ${Object.keys(data).map(short).join('·')} · ${TF_NAME[B.tf]} ${all.reduce((s, b) => s + b.filter((x) => x.t >= from).length, 0).toLocaleString()}개`);
  } catch (e) {
    btProg(`실패: ${bybit.explain(e)}`);
    toast(bybit.explain(e), true);
  } finally {
    B.busy = false;
    RENDER.backtest();
  }
}

function renderBtOut() {
  const V = btUi.view;
  const out = document.getElementById('bt-out');
  if (!V || !out) return;
  const pc = (v) => `<b class="${v >= 0 ? 'up' : 'down'}">${pctBig(v)}</b>`;
  const rate = (g) => (g.n ? ((g.wins / g.n) * 100).toFixed(0) : 0);
  let html = '';
  if (V.runs.length > 1) {
    const best = V.runs.reduce((bi, x, i) => (x.r.ret > V.runs[bi].r.ret ? i : bi), 0);
    html += `<section class="card"><div class="card-h"><b>설정 비교</b><span class="dim">줄을 누르면 자세히</span></div>
      <table class="bt-cmp"><thead><tr><th>설정</th><th>수익률</th><th>승률</th><th>낙폭</th><th>거래</th><th>청산</th></tr></thead><tbody>
      ${V.runs.map((x, i) => `<tr data-bv="${i}" class="${i === V.pick ? 'sel' : ''}"><td>${i === best ? '🏆 ' : ''}${esc(x.name)}<small class="bt-half">앞 <i class="${x.r.halves[0].ret >= 0 ? 'up' : 'down'}">${pctBig(x.r.halves[0].ret)}</i> · 뒤 <i class="${x.r.halves[1].ret >= 0 ? 'up' : 'down'}">${pctBig(x.r.halves[1].ret)}</i>${x.r.halves[0].ret > 0 && x.r.halves[1].ret > 0 ? ' ✅' : ''}</small></td><td class="${x.r.ret >= 0 ? 'up' : 'down'}">${pctBig(x.r.ret)}</td><td>${x.r.rate.toFixed(0)}%</td><td class="down">-${(x.r.mdd * 100).toFixed(0)}%</td><td>${x.r.n}</td><td>${x.r.liqs}</td></tr>`).join('')}
      </tbody></table>
      <p class="dim small">앞·뒤 = 기간을 반으로 나눈 앞 절반·뒤 절반 수익률. ✅ = 두 구간 다 플러스(운이 아닐 가능성이 큼).</p>
      <p class="dim small">낙폭 = 최대 낙폭, 가장 높았던 자산에서 가장 많이 떨어졌던 폭. 수익률이 비슷하면 낙폭이 작은 쪽이 더 안전해요.</p></section>`;
  }
  const x = V.runs[V.pick];
  const r = x.r;
  const [h1, h2] = r.halves;
  const maxM = Math.max(1, ...r.monthly.map((m) => Math.abs(m.ret)));
  const curTf = S.settings.auto.tf || '5';
  html += `<section class="card" id="bt-detail"><div class="card-h"><b>${esc(x.name)}</b><span class="tag">${TF_NAME[V.tf]} · ${V.days >= 365 ? `${V.days / 365}년` : `${V.days / 30}개월`}</span></div>
    ${x.desc ? `<p class="dim small">${esc(x.desc)}</p>` : ''}
    ${x.name === '지금 설정' ? `<p class="dim small">${autoSummary(x.cfg)}</p>` : ''}
    ${r.broke ? '<p class="warn">잔고가 거의 0이 돼서 중간에 멈췄어요.</p>' : ''}
    <div class="stat3 bt4"><div><small>수익률</small>${pc(r.ret)}</div><div><small>승률</small><b>${r.rate.toFixed(1)}%</b></div><div><small>최대 낙폭</small><b class="down">-${(r.mdd * 100).toFixed(1)}%</b></div><div><small>거래</small><b>${r.n}회</b></div></div>
    <canvas id="bt-curve" class="bt-curve"></canvas>
    <div class="bt-grid">
      <span>시작 → 끝</span><b>${money(r.start, 0)} → ${money(r.end, 0)}</b>
      <span>이긴 / 진 거래</span><b>${r.wins} / ${r.n - r.wins}</b>
      <span>평균 이익 / 손실</span><b><i class="up">${signed(r.avgWin)}</i> / <i class="down">${signed(r.avgLoss)}</i></b>
      <span>손익비(총이익÷총손실)</span><b>${Number.isFinite(r.pf) ? r.pf.toFixed(2) : '∞'}</b>
      <span>낸 수수료</span><b class="down">-${money(r.fees)}</b>
      <span>펀딩비</span><b class="${r.funding >= 0 ? 'up' : 'down'}">${signed(r.funding)}</b>
      <span>손절 / 청산</span><b>${r.sls} / <i class="${r.liqs ? 'down' : ''}">${r.liqs}</i></b>
      <span>최장 연패</span><b>${r.worstStreak}번</b>
      <span>물타기 단계별 거래</span><b>${r.stages.map((n, i) => `${i + 1}차 ${n}`).join(' · ')}</b>
      <span>한 봉에 익절·손절 겹침</span><b>${r.fineUsed + r.guessed}번 → 1분봉 확인 ${r.fineUsed}${r.guessed ? ` · 확인 못 함 ${r.guessed}(손절로 봄)` : ''}</b>
      <span>가장 큰 손실</span><b>${r.worstTrade ? `<i class="down">${signed(r.worstTrade.pnl)}</i> ${short(r.worstTrade.sym)} ${r.worstTrade.reason}` : '-'}</b>
    </div></section>
    <section class="card"><div class="card-h"><b>앞 절반 · 뒤 절반</b></div>
      <p class="dim small">두 구간 다 좋아야 운이 아니라 규칙이 먹힌다고 볼 수 있어요.</p>
      <div class="bt-grid"><span>앞 절반</span><b>${pc(h1.ret)} · 승률 ${rate(h1)}% · ${h1.n}회</b>
      <span>뒤 절반</span><b>${pc(h2.ret)} · 승률 ${rate(h2)}% · ${h2.n}회</b></div></section>
    <section class="card"><div class="card-h"><b>장세별 성적</b><span class="dim">4시간봉 기준</span></div>
      <p class="dim small">횡보장 = 4시간봉 추세 강도(ADX)가 25 밑 · 상승/하락장 = 추세가 있고 그 방향. 진입한 때의 장세로 나눠요.</p>
      <div class="bt-reg">${['up', 'down', 'range'].map((k) => { const g = r.perRegime[k]; return `<div><b>${bt.REGIMES[k]}</b><small>기간의 ${g.share.toFixed(0)}%</small><span class="${g.pnl >= 0 ? 'up' : 'down'}">${g.n ? signed(g.pnl) : '-'}</span><small>${g.n}회 · 승률 ${rate(g)}%</small></div>`; }).join('')}</div>
      ${(() => { const ks = ['up', 'down', 'range'].filter((k) => r.perRegime[k].n >= 5); if (!ks.length) return ''; const worst = ks.reduce((a, k) => (r.perRegime[k].pnl < r.perRegime[a].pnl ? k : a)); const best = ks.reduce((a, k) => (r.perRegime[k].pnl > r.perRegime[a].pnl ? k : a)); return `<p class="dim small">이 설정은 <b>${bt.REGIMES[best]}</b>에서 가장 잘 벌고 <b>${bt.REGIMES[worst]}</b>에서 가장 약해요.${r.perRegime.range.n >= 5 ? ` 횡보장 손익 ${signed(r.perRegime.range.pnl)}${r.perRegime.range.pnl >= 0 ? ' — 횡보장에서도 벌었어요.' : ' — 횡보장에선 잃었어요.'}` : ''}</p>`; })()}
    </section>
    <section class="card"><div class="card-h"><b>종목별</b></div><div class="bt-grid">
      ${Object.entries(r.perSym).map(([sym, g]) => `<span>${short(sym)}</span><b><i class="${g.pnl >= 0 ? 'up' : 'down'}">${signed(g.pnl)}</i> · 승률 ${rate(g)}% · ${g.n}회</b>`).join('') || '<span>거래 없음</span><b></b>'}
    </div></section>
    <section class="card"><div class="card-h"><b>월별 수익률</b></div>
      ${r.monthly.map((m) => `<div class="bt-mon"><span>${m.k}</span><i><em class="${m.ret >= 0 ? 'pos' : 'neg'}" data-w="${Math.max(2, (Math.abs(m.ret) / maxM) * 100).toFixed(0)}"></em></i><b class="${m.ret >= 0 ? 'up' : 'down'}">${signed(m.ret, 1)}%</b></div>`).join('')}
    </section>
    ${x.name !== '지금 설정' || V.tf !== curTf ? `<button type="button" class="btn primary big" data-bapply="${V.pick}">이 설정을 오토 모드에 쓰기${V.tf !== curTf ? ` (${TF_NAME[V.tf]}으로)` : ''}</button>` : ''}
    <details class="card"><summary><b>거래 목록 (최근 100개)</b></summary>
      <div class="bt-list">${r.trades.slice(-100).reverse().map((t) => `<div><span>${new Date(t.openT).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span><span>${short(t.sym)} ${t.side === 'long' ? '롱' : '숏'} ${t.stage}차</span><span>${t.reason}</span><b class="${t.pnl >= 0 ? 'up' : 'down'}">${signed(t.pnl)} (${signed(t.roe, 0)}%)</b></div>`).join('')}</div>
    </details>`;
  out.innerHTML = html;
  out.querySelectorAll('[data-w]').forEach((e) => { e.style.width = `${e.dataset.w}%`; }); // CSP: 인라인 style 대신 스크립트로
  drawBtCurve(r);
}

function drawBtCurve(r) {
  const cv = document.getElementById('bt-curve');
  if (!cv || r.curve.length < 2) return;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 320;
  const h = 150;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const t0 = r.curve[0][0]; const t1 = r.curve[r.curve.length - 1][0];
  const vs = r.curve.map((p) => p[1]);
  const lo = Math.min(r.start, ...vs); const hi = Math.max(r.start, ...vs);
  const X = (t) => 4 + ((t - t0) / Math.max(1, t1 - t0)) * (w - 8);
  const Y = (v) => 16 + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (h - 32);
  g.strokeStyle = '#555570'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, Y(r.start)); g.lineTo(w, Y(r.start)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = r.end >= r.start ? '#2fd47a' : '#ff5c6c'; g.lineWidth = 2; g.beginPath();
  r.curve.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
  g.stroke();
  g.fillStyle = '#9a98b3'; g.font = '11px Galmuri11, sans-serif';
  g.fillText(`최고 ${money(hi, 0)}`, 4, 11); g.fillText(`최저 ${money(lo, 0)}`, 4, h - 3);
  g.textAlign = 'right';
  g.fillText(new Date(t0).toLocaleDateString('ko-KR'), w - 4, 11);
  g.fillText(new Date(t1).toLocaleDateString('ko-KR'), w - 4, h - 3);
}

async function applyVariant(i) {
  const V = btUi.view;
  const v = V.runs[i];
  const tf = V.tf;
  const lines = [`'${v.name}' 설정을 오토 모드에 넣어요.`];
  if (tf !== (S.settings.auto.tf || '5')) lines.push(`판단하는 봉도 ${TF_NAME[tf]}으로 바꿔요(백테스트와 같게).`);
  if (v.noPro && S.settings.pro.on) lines.push('이 설정은 배율을 정해 두는 거라 날씨별 배율은 꺼요.');
  if (S.run && S.run.on) lines.push('오토 모드가 켜져 있으면 다음 판단부터 적용돼요.');
  if (S.settings.auto.source === 'office') lines.push('진입 신호를 회의 판정에서 지표 신호로 바꿔요(백테스트와 같게).');
  if (S.settings.auto.source === 'both') lines.push('진입 신호는 "둘 다(규칙+회의)" 그대로 두고 규칙 쪽 설정만 바꿔요.');
  lines.push('과거에 좋았다고 앞으로도 좋다는 보장은 없어요.');
  if (!(await confirmSheet('이 설정 쓰기', lines, '적용'))) return;
  S.settings = { ...S.settings, auto: { ...v.cfg, tf, source: S.settings.auto.source === 'both' ? 'both' : 'rule' }, /* 백테스트는 지표 신호 기준 */ pro: v.noPro ? { ...S.settings.pro, on: false } : S.settings.pro };
  await saveSettings();
  toast('오토 설정을 바꿨어요');
  RENDER.backtest();
}

// 실전 기록 전부(바이비트는 7일씩만 줌) → 서버 거래표로
async function backfillLive() {
  const prog = (t) => { const p = document.getElementById('bfprog'); if (p) p.textContent = t; };
  const WEEK = 7 * 86400e3;
  let end = Date.now(); let total = 0; let empty = 0;
  for (let w = 0; w < 104 && empty < 26; w += 1) {
    const start = end - WEEK + 1;
    let cursor = ''; let got = 0;
    for (let page = 0; page < 20; page += 1) {
      const r = await S.client.closedPnlRange(start, end, cursor);
      if (r.list.length) await cloud.command([{ op: 'trades', mode: 'live', items: r.list.map((x) => ({ ...x, roe: roeOf(x), src: srcOf(x) })) }]);
      got += r.list.length;
      if (!r.cursor || !r.list.length) break;
      cursor = r.cursor;
    }
    total += got; empty = got ? 0 : empty + 1;
    prog(`${new Date(start).toLocaleDateString('ko-KR')}까지 확인 · ${total}건 올림`);
    end = start - 1;
  }
  toast(`실전 기록 ${total}건을 서버에 모았어요`);
}

// 텔레그램 알림 설정(서버가 보냄 — 앱이 꺼져 있어도 옴)
let tgState = null;
function tgCard() {
  if (!tgState) return '<section class="card" id="tgcard"><div class="card-h"><b>📨 텔레그램 알림</b></div><p class="dim">불러오는 중…</p></section>';
  const o = tgState.opts || {};
  const sw = (k, label) => `<label class="field sw"><span>${label}</span><input type="checkbox" data-tgopt="${k}" ${o[k] !== false ? 'checked' : ''}></label>`;
  if (tgState.on) {
    return `<section class="card" id="tgcard"><div class="card-h"><b>📨 텔레그램 알림</b><span class="tag">연결됨 · @${esc(tgState.bot || '')}</span></div>
      <p class="dim small">앱을 꺼 둬도 서버가 텔레그램으로 바로 보내요(모의 · 서버가 처리한 것).</p>
      ${sw('open', '진입 · 추가 진입')}${sw('close', '익절 · 손절 · 청산 · 오토 멈춤')}${sw('daily', '매일 아침 9시 어제 성적')}${sw('down', '서버가 5분 넘게 멈추면')}
      <div class="row2"><button type="button" class="btn ghost" data-act="tgtest">시험 보내기</button><button type="button" class="btn danger" data-act="tgoff">알림 끊기</button></div></section>`;
  }
  return `<section class="card guide" id="tgcard"><div class="card-h"><b>📨 텔레그램 알림</b><span class="tag">꺼짐</span></div>
    <p class="dim small">앱을 꺼 둬도 진입·익절·손절·청산을 휴대폰 알림으로 받아요. <b>바이트데스크에 쓰는 봇과 다른 봇을 새로 만들어</b> 넣어 주세요(같은 봇이면 /stop 같은 명령이 섞여요).</p>
    <ol><li>텔레그램에서 <a href="https://t.me/BotFather" target="_blank" rel="noopener"><b>@BotFather</b></a>를 열고 <b>/newbot</b> → 봇 이름 → 아이디(끝이 bot)를 보내요.</li>
    <li>받은 <b>토큰</b>(숫자:긴 영문)을 복사해요.</li>
    <li>BotFather가 준 <b>내 봇 링크</b>를 열고 <b>시작(Start)</b>을 누르거나 아무 말이나 보내요.</li>
    <li>아래에 토큰을 붙여넣고 연결 — 텔레그램으로 확인 메시지가 와요.</li></ol>
    <button type="button" class="btn ghost" data-guide="tg">📘 그림으로 자세히 보기</button>
    <label class="field col"><span>봇 토큰</span><input id="tg-token" class="sy-in" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="123456789:AA…"></label>
    <button type="button" class="btn primary" data-act="tgon">연결하기</button></section>`;
}
async function tgLoad() {
  try { const j = await cloud.command([{ op: 'tgStatus' }]); tgState = j.tg || { on: false }; } catch (e) { tgState = { on: false, err: e.message }; }
  const c = document.getElementById('tgcard');
  if (c) c.outerHTML = tgCard();
}
async function tgClick(e) {
  const b = e.target.closest('[data-act^="tg"]');
  const opt = e.target.closest('[data-tgopt]');
  if (opt) { tgState.opts = { ...(tgState.opts || {}), [opt.dataset.tgopt]: opt.checked }; try { await cloud.command([{ op: 'tgOpts', opts: { [opt.dataset.tgopt]: opt.checked } }]); toast('알림 설정을 저장했어요'); } catch (err) { toast(err.message, true); } return true; }
  if (!b) return false;
  try {
    if (b.dataset.act === 'tgon') {
      b.disabled = true; b.textContent = '연결하는 중…';
      const j = await cloud.command([{ op: 'tgSetup', token: $('#tg-token').value }]);
      tgState = j.tg; toast('텔레그램 알림을 연결했어요 — 텔레그램을 확인해 보세요');
    } else if (b.dataset.act === 'tgtest') { await cloud.command([{ op: 'tgTest' }]); toast('시험 메시지를 보냈어요'); return true; } else if (b.dataset.act === 'tgoff') { await cloud.command([{ op: 'tgOff' }]); tgState = { on: false }; toast('텔레그램 알림을 끊었어요'); }
  } catch (err) { toast(err.message, true); }
  const c = document.getElementById('tgcard');
  if (c) c.outerHTML = tgCard();
  return true;
}

// ── 24시간 서버 ───────────────────────────────────────────────
// 서버 연결 중: 모의는 서버가 체결·오토를 돌리고 이 기기는 보기(주문은 서버로). 실전은 키가 이 기기에만 있어 이 기기가 돌림
function applyRole() {
  paper.setRemote(cloud.enabled() ? cloud.paperCall : null);
  engine.setActive(cloud.enabled() ? S.mode === 'live' : sync.isLeader());
}
const serverRuns = () => cloud.enabled() && (S.mode === 'paper' || !!(S.run && S.run.on && S.run.runner === 'server'));
function beatText() {
  const b = cloud.info.beat;
  if (!b || !b.at) return '서버 기록 없음';
  const s = Math.round((Date.now() - b.at) / 1000);
  return s < 120 ? `서버 ${s}초 전 처리` : `⚠ 서버 ${Math.round(s / 60)}분째 소식 없음`;
}
function cloudStatus() {
  renderStrip();
  const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
  if (location.hash === '#cloud' && !typing) RENDER.cloud();
}

// 다른 기기에서 바뀐 걸 받았을 때(기기 연동)
let remoteMode = null;
async function onRemote(d) {
  const data = d.data || {};
  S.settings = merge(data.settings);
  S.run = data.run || null;
  S.logs = data.logs || [];
  S.tags = data.tags || [];
  S.meets = data.meets || {};
  if (data.prefs) {
    const p = data.prefs;
    Object.assign(ui, { lev: p.lev ?? ui.lev, pct: p.pct ? Math.min(50, Math.max(10, Math.round(p.pct / 10) * 10)) : ui.pct, tp: p.tp ?? ui.tp, sl: p.sl ?? ui.sl, ind: p.ind || ui.ind, passed: p.passed || ui.passed });
    ['lev', 'pct', 'tp', 'sl', 'ind', 'passed'].forEach((k) => store.lsSet(k, ui[k]));
  }
  if (data.paper) paper.adopt(data.paper);
  remoteMode = d.mode || null;
  if (d.mode && d.mode !== S.mode && !(d.mode === 'live' && !S.key)) {
    S.mode = d.mode; store.lsSet('tradeMode', S.mode);
    await applyMode();
  } else await refresh();
  emit('settings'); emit('run'); emit('log'); emit('meets');
  const typing = document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (!typing && !$('#panel-trade').hidden) renderTrade();
  if (['history', 'paper'].includes(location.hash.slice(1))) route();
}

async function boot() {
  document.querySelectorAll('.back-btn').forEach((b) => { b.onclick = () => (history.length > 1 ? history.back() : go(ui.mode)); });
  document.querySelectorAll('.mode-btn').forEach((b) => { b.onclick = () => go(b.dataset.mode); });
  $('#settings-btn').onclick = () => go('settings');
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-guide]'); if (g) { ui.gtab = g.dataset.guide; go('guide'); } });
  window.addEventListener('hashchange', route);

  // Google에서 돌아왔으면 로그인 마무리(주소의 code → 로그인). 데이터 올리기·받기는 아래 서버 연결에서
  let gReturn = null;
  try { gReturn = await cloud.googleReturn(); } catch (e) { gReturn = { err: e.message }; }
  cloud.checkGoogle().then((ch) => { if (ch && location.hash === '#cloud') RENDER.cloud(); }); // Google 로그인이 켜졌으면 버튼 보이기
  if (/^#(office|trade)?$/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  await loadSaved();
  await paper.load(lastPrice, (sym, why) => {
    if (S.mode !== 'paper') return;
    if (why) log(why === '익절' ? 'close' : why === '청산' ? 'err' : 'sl', sym, `[모의] ${short(sym)} ${why}`);
    clearTimeout(boot.pr);
    boot.pr = setTimeout(refresh, 150);
  });
  S.key = await bybit.loadKey();
  S.mode = store.lsGet('tradeMode', 'paper');
  if (S.mode === 'live' && !S.key) S.mode = 'paper';
  route();
  renderStrip();
  await applyMode();

  on((what) => {
    if (what === 'run') brakeAlert();
    if ((what === 'bars' || what === 'run' || what === 'settings') && location.hash === '#auto' && $('#auto-more') && !document.querySelector('#sheet:not([hidden])') && !wxDirty()) RENDER.pro($('#auto-more'));
    renderStrip();
    updateOffice(what);
    if (!$('#panel-trade').hidden) {
      if (what === 'ticker') {
        renderPxHead(); updateRoe(); livePosBox(); renderBal(); drawChart();
        document.querySelectorAll('[data-roe]').forEach((e) => { const p = posOf(e.dataset.roe); if (!p) return; const r = livePnl(p).roe; e.textContent = `${signed(r, 1)}%`; e.className = `croe ${r >= 0 ? 'up' : 'down'}`; });
      }
      else if (what === 'log') { renderTools(); drawChart(); }
      else if (what === 'bars') { renderPxHead(); drawChart(); }
      else if (what === 'account' || what === 'run' || what === 'mode') {
        const focused = document.activeElement && document.activeElement.id === 'slin';
        if (!focused) renderTrade();
      }
    }
  });

  let cloudErr = null;
  if (cloud.enabled()) {
    // 처음 로그인 뒤 '이 기기 데이터 올리기/서버 데이터 받기'가 (인터넷 문제 등으로) 못 끝났으면 다음에 열 때 다시
    const fresh = !!(gReturn && gReturn.email);
    const first = fresh || !!store.lsGet('cloudFirst', false);
    if (first) store.lsSet('cloudFirst', true);
    try {
      const r = await cloud.start({ applied: onRemote, status: cloudStatus }, { firstTime: first });
      store.lsSet('cloudFirst', false);
      if (first && S.run && S.run.on && S.mode === 'paper' && r.imported) log('info', null, '서버 연결 — 모의 오토 모드는 이제 서버가 이어서 돌려요');
      if (fresh) gReturn.note = r.imported ? `${gReturn.email}로 로그인했어요 — 이 기기 데이터를 서버로 올렸어요` : `${gReturn.email}로 로그인했어요 — 서버 데이터를 받아왔어요`;
    } catch (e) {
      cloudErr = e;
      if (e.code === 'full') { cloud.logout(); store.lsSet('cloudFirst', false); } // 자리가 없으면 로그인 없이(이 기기에서만) 계속
    }
  }
  if (!cloud.enabled()) await sync.init({
    applied: onRemote,
    role: (lead) => { engine.setActive(lead); renderStrip(); if (!$('#panel-trade').hidden) renderAuto(); },
    status: () => {
      renderStrip();
      const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
      if (location.hash === '#sync' && !typing) RENDER.sync();
    },
    mode: () => S.mode,
    canLead: () => !(remoteMode === 'live' && !S.key),
  });
  applyRole();
  engine.setDevice(DEVICE_ID, DEVICE_NAME);
  engine.init({
    refresh,
    meetingFor,
    officePlan: anchorPlan,
    pull: () => (cloud.enabled() ? cloud.pull() : null),
    runner: () => (cloud.enabled() && cloud.liveSrv() && cloud.liveSrv().on ? 'server' : null),
    barsFor: async (sym, tf) => {
      const ms = bt.TF_MS[tf];
      const bars = await S.market.klines(sym, tf, tf === '60' ? 1000 : 400); // 1시간 흐름은 EMA200이 백테스트와 맞도록 길게
      return bars.filter((b) => b.t + ms <= bybit.now()); // 닫힌 봉만
    },
  });
  setInterval(refresh, 10000);
  setInterval(() => { if (!$('#panel-trade').hidden && S.run && S.run.on) renderAuto(); }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      Promise.all(COINS.map(loadBars)).then(async () => { await refresh(); engine.catchUp(); });
    }
  });
  installBanner();
  registerSW();
  afterUpdateNotice();
  welcome();
  // 이 기기에 연결한 바이비트 키가 7일 안에 만료되면 하루 한 번 알림
  const kexp = S.key && S.key.perms && Date.parse(S.key.perms.expires || '');
  if (kexp && kexp - Date.now() < 7 * 86400e3 && store.lsGet('keyWarnDay', '') !== new Date().toDateString()) {
    store.lsSet('keyWarnDay', new Date().toDateString());
    setTimeout(() => toast(`⏰ 바이비트 키가 ${new Date(kexp).toLocaleDateString('ko-KR')}에 만료돼요 — 설정 → 실전 바이비트 연결에서 새 키로 바꿔주세요`, true, 8000), cloudErr || (gReturn && (gReturn.err || gReturn.note)) ? 9000 : 1500); // 다른 알림을 가리지 않게
  }
  if (cloudErr) toast(cloudErr.code === 'full' ? cloudErr.message : `서버 연결 실패 — ${cloudErr.message}`, true, 8000);
  else if (gReturn && gReturn.err) toast(gReturn.err, true, 6000);
  else if (gReturn && gReturn.note) { toast(gReturn.note, false, 5000); renderStrip(); }
  setTimeout(autoUpdate, 8000);
  setInterval(autoUpdate, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(autoUpdate, 1500); });
  route();
}

// 칸에 숫자가 다 안 들어가면 '…'로 자르지 않고 글자를 조금씩 줄여서 다 보이게(줄 높이는 그대로 → 화면 안 흔들림)
const FIT_SEL = '#pxhead .pxl, .res-row4 > b:nth-child(n+3), #autobar .ab-t, .coin-row .croe, .vb-cell b, .bc-grid b, .pc b, .pc.now em, .pnl-row b, .roe-big span, .roe-big b, .pb-row b, .pb-row .pb-u, .pb-row .pb-s, #strip .bal';
function fitOne(el) {
  // 다시 맞출지는 '글자 + 부모 폭'으로 판단 — 칸 폭이 글자 크기에 따라 바뀌는 경우(줄였더니 칸도 줄어 또 맞추기)를 막아 크기가 왔다 갔다 하지 않게
  const par = el.parentElement;
  const pw = par ? par.clientWidth : 0;
  if (!pw || !el.isConnected || !el.clientWidth) return;
  const key = `${el.textContent}|${pw}`;
  if (el.dataset.fitK === key) return;
  el.dataset.fitK = key;
  if (!el.dataset.fitB) {
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize);
    const lh = parseFloat(cs.lineHeight);
    el.dataset.fitB = String(fs);
    el.dataset.fitL = String(Number.isFinite(lh) ? lh : Math.round(fs * 1.25));
  }
  // 글자 실제 폭(소수점까지) — scrollWidth는 반올림돼서 0.4px 넘쳐도 '…'가 남음
  const rg = document.createRange();
  const textW = () => { rg.selectNodeContents(el); return rg.getBoundingClientRect().width; };
  const base = +el.dataset.fitB;
  el.style.fontSize = '';
  el.style.lineHeight = '';
  // 칸 폭은 원래 글자 크기일 때 잼
  const pad = parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).paddingRight);
  const room = el.clientWidth - pad - 0.5;
  let tw = textW();
  if (tw <= room) return;
  let size = Math.max(7, Math.floor(base * (room / tw) * 10) / 10);
  el.style.lineHeight = `${el.dataset.fitL}px`;
  el.style.fontSize = `${size}px`;
  for (let i = 0; i < 14 && (tw = textW()) > room && size > 7; i += 1) { size -= 0.5; el.style.fontSize = `${size}px`; }
}
let fitQ = 0;
function fitSoon() { if (!fitQ) fitQ = requestAnimationFrame(() => { fitQ = 0; document.querySelectorAll(FIT_SEL).forEach(fitOne); }); }
try {
  new MutationObserver(fitSoon).observe(document.body, { subtree: true, childList: true, characterData: true });
  addEventListener('resize', () => { document.querySelectorAll(FIT_SEL).forEach((e) => { delete e.dataset.fitK; }); fitSoon(); });
  fitSoon();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { document.querySelectorAll(FIT_SEL).forEach((e) => { delete e.dataset.fitK; delete e.dataset.fitB; }); fitSoon(); });
} catch { /* 아주 옛 브라우저면 그냥 '…' */ }

boot();
