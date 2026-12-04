// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 실전 24시간: 형이 맡긴 실전 키로 서버가 1분마다 실전 오토를 돌리고, 실전 진입·종료를 텔레그램으로 알림.
// 안전장치: 5개 코인만 · 레버리지 상한(앱 strategy.LIMITS, 기본 25배) · 한 번 증거금 잔고의 50%까지 · 하루 손실 50%면 멈춤 · 텔레그램 /stop
import { rest, loadKv, saveKv, prime, snapshot, getNotify, putNotify, tgSend, putTrades, fillTickers, sealServer, openServer } from './core.ts';

export const ALLOWED = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'];
export const MAX_LEV = 25;
export const MAX_MARGIN = 0.5;
export const DAY_LOSS = 0.5;
const kstDay = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const fmtN = (v: number, d = 2) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-');
const sgn = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${fmtN(v, d)}`;
const SRC: Record<string, string> = { rule: '규칙', office: '회의', manual: '수동' };

export async function getLiveKey(uid: string) {
  const rows = await rest(`/rest/v1/live_key?user_id=eq.${uid}&select=*`);
  return rows && rows[0] ? rows[0] : null;
}
export async function putLiveKey(uid: string, apiKey: string, secret: string) {
  const box = await sealServer({ apiKey, secret });
  await rest('/rest/v1/live_key?on_conflict=user_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: uid, ...box, hint: `${apiKey.slice(0, 4)}••••${apiKey.slice(-3)}`, enabled: true, updated_at: new Date().toISOString() }) });
}
export async function setLiveEnabled(uid: string, on: boolean) {
  await rest(`/rest/v1/live_key?user_id=eq.${uid}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ enabled: on, updated_at: new Date().toISOString() }) });
}
export async function delLiveKey(uid: string) {
  await rest(`/rest/v1/live_key?user_id=eq.${uid}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
}
// 앱이 볼 수 있는 상태 표시(kv.livesrv)
export async function markLive(uid: string, v: Record<string, unknown>) {
  for (let i = 0; i < 4; i += 1) {
    const kv = await loadKv(uid);
    if (await saveKv(uid, kv, { livesrv: { ...v, at: Date.now() } })) return;
  }
}
// 오토 끄기(텔레그램 /stop · 키 지움): run만 바꿈
export async function stopRun(uid: string, why: string, onlyLiveServer = false) {
  for (let i = 0; i < 4; i += 1) {
    const kv = await loadKv(uid);
    const run = kv.run ? kv.run.value as any : null;
    if (!run || !run.on) return false;
    if (onlyLiveServer && !(run.env === 'live' && run.runner === 'server')) return false;
    const logs = [{ t: Date.now(), kind: 'info', sym: null, text: `오토 모드 멈춤 — ${why}. 열린 포지션은 바이비트에 걸린 익절·손절대로 유지돼요` }, ...((kv.logs && kv.logs.value) || [])].slice(0, 300);
    if (await saveKv(uid, kv, { run: { ...run, on: false }, logs })) return true;
  }
  return false;
}

// 서버가 내는 실전 주문 안전장치
export function guardClient(client: any, S: any, maxLev = MAX_LEV) {
  const levs: Record<string, number> = {};
  const chk = (sym: string) => { if (!ALLOWED.includes(sym)) throw new Error(`서버 안전장치: ${sym}은 허용 안 된 코인이에요`); };
  return {
    ...client,
    async setLeverage(sym: string, lev: number) { chk(sym); const l = Math.min(Math.max(1, Number(lev) || 1), maxLev); levs[sym] = l; return client.setLeverage(sym, l); },
    async marketOrder(o: any) {
      chk(o.symbol);
      if (!o.reduceOnly) {
        const px = (S.tickers[o.symbol] || {}).last;
        const eq = S.wallet ? S.wallet.equity : 0;
        const p = (S.positions || []).find((x: any) => x.symbol === o.symbol);
        const lev = levs[o.symbol] || (p && p.lev) || 1;
        if (lev > maxLev) throw new Error(`서버 안전장치: 레버리지 ${lev}배는 ${maxLev}배를 넘어요`);
        const margin = (Number(o.qty) * px) / lev;
        if (!px || !eq || margin > eq * MAX_MARGIN) throw new Error(`서버 안전장치: 한 번 증거금 ${fmtN(margin)} USDT가 잔고의 50%(${fmtN(eq * MAX_MARGIN)})를 넘어요`);
      }
      return client.marketOrder(o);
    },
  };
}

// 텔레그램: 같은 알림은 한 번만(기기가 보낸 것과도 겹치지 않게 같은 이름표)
export async function tgOnce(uid: string, n: any, kind: string, key: string, text: string) {
  if (!n || !n.tg_chat) return;
  const op = n.opts || {};
  if (kind === 'open' ? op.open === false : op.close === false) return;
  const fresh = await getNotify(uid);
  const sent: string[] = Array.isArray(fresh && fresh.sent) ? fresh.sent : [];
  if (sent.includes(key)) return;
  await putNotify(uid, { sent: [...sent, key].slice(-200) });
  await tgSend(n, text);
}

const mergeBy = (a: any[], b: any[], key: (x: any) => string, sort: (x: any, y: any) => number, cap: number) => {
  const m = new Map<string, any>();
  for (const x of [...(a || []), ...(b || [])]) m.set(key(x), x);
  return [...m.values()].sort(sort).slice(0, cap);
};

// 1분마다: 실전 계좌 살피기(알림·기록) + 서버가 돌리는 실전 오토
export async function processLive(uid: string, M: any, makeCtx: (S: any, M: any) => any) {
  const row = await getLiveKey(uid);
  if (!row || !row.enabled) return null;
  let creds;
  try { creds = await openServer(row); } catch { await setLiveEnabled(uid, false); await markLive(uid, { on: false, hint: row.hint, err: '서버에 맡긴 키를 풀 수 없어요 — 앱에서 다시 맡겨주세요' }); return { error: 'key' }; }
  const key = M.bybit.keyFrom ? await M.bybit.keyFrom(creds.apiKey, creds.secret, 'live') : await M.bybit.connectKey(creds.apiKey, creds.secret, 'live');
  const n = await getNotify(uid);
  const { state, engine, strategy } = M;
  let before = await loadKv(uid);
  const vals: Record<string, any> = {};
  for (const [k, r] of Object.entries(before)) vals[k] = (r as any).value;
  const S = await prime(vals, M);
  S.mode = 'live'; S.key = key;
  S.client = guardClient(M.bybit.createClient(key), S, (M.strategy.LIMITS && M.strategy.LIMITS.maxLev) || MAX_LEV); // 상한은 앱 코드(strategy.LIMITS)를 따라감
  const refresh = async () => { S.wallet = await S.client.wallet(); S.positions = await S.client.positions(); };
  await refresh();
  // 하루 손실 한도(한국 시간 자정마다 기준 잔고 새로)
  const day = kstDay(Date.now());
  let g = vals.liveguard && vals.liveguard.day === day ? vals.liveguard : { day, start: S.wallet.equity };
  const run = S.run && S.run.on && S.run.env === 'live' && S.run.runner === 'server' ? S.run : null;
  let note: any = { watch: true };
  if (run) {
    if (S.wallet.equity <= g.start * (1 - DAY_LOSS)) {
      await engine.stop(`하루 손실 한도(50%) — 오늘 시작 ${fmtN(g.start)} → 지금 ${fmtN(S.wallet.equity)} USDT`);
      if (n && n.tg_chat) await tgSend(n, `🛑 [실전] 하루 손실 한도 50%에 닿아 오토를 멈췄어요 · 오늘 시작 ${fmtN(g.start)} → 지금 ${fmtN(S.wallet.equity)} USDT`);
      note = { stopped: 'dayloss' };
    } else {
      const syms = [...new Set([...run.symbols, ...S.positions.map((p: any) => p.symbol)])].filter((x) => ALLOWED.includes(x));
      await fillTickers(syms, M);
      const ctx = makeCtx(S, M);
      await Promise.all(run.symbols.map(async (sym: string) => { try { await ctx.prep(sym); } catch { /* 이번엔 건너뜀 */ } }));
      engine.init({ refresh, meetingFor: ctx.meetingFor, barsFor: ctx.barsFor, officePlan: ctx.officePlan }, false);
      try { await engine.serverTick(); } catch (e) { await state.log('err', null, `[서버 실전] ${String(e && e.message || e)}`); }
      await refresh();
      note = { auto: true };
    }
  }
  // 실전 진입·종료 알아채기 → 텔레그램 · 끝난 거래 기록
  const prev = vals.livepos || null;
  const now: Record<string, any> = {};
  // seenAt: 서버가 이 포지션을 처음 본 때(바이비트 createdTime은 예전 값일 때가 있어 종료 기록 찾기에 못 씀)
  for (const p of S.positions) {
    const o = prev && prev[p.symbol];
    const seenAt = o && !o.gone && o.side === p.side && o.seenAt ? o.seenAt : Date.now();
    now[p.symbol] = { side: p.side, size: p.size, avg: p.avg, lev: p.lev, tp: p.tp || 0, sl: p.sl || 0, liq: p.liq || 0, openedAt: p.openedAt || 0, im: p.im || 0, seenAt };
  }
  let hist: any[] = [];
  try { hist = await S.client.closedPnl(50); } catch { /* 다음에 */ }
  const srcOf = (x: any) => state.srcOf(x);
  try { if (hist.length) await putTrades(hist.map((h: any) => ({ user_id: uid, mode: 'live', sym: h.symbol, at: Math.round(h.at), side: h.side, pnl: h.pnl, roe: h.qty && h.entry && h.lev ? (h.pnl / (h.qty * h.entry / h.lev)) * 100 : null, reason: null, src: srcOf({ symbol: h.symbol, at: h.at }), lev: h.lev, entry: h.entry, exit: h.exit, qty: h.qty, opened_at: null }))); } catch { /* 다음에 */ }
  if (prev && n && n.tg_chat) {
    const short = strategy.short;
    for (const [sym, o] of Object.entries(prev) as [string, any][]) {
      const c = now[sym];
      const full = !c || c.side !== o.side;
      if (!full && !(c.size < o.size * 0.999)) continue;
      const since = Math.max(o.seenAt || 0, Date.now() - 3 * 86400e3) - 60e3;
      const h = hist.find((x: any) => x.symbol === sym && x.at >= since);
      // 바이비트 종료 기록이 아직 안 왔으면 다음 처리 때 다시(최대 3번) — 엉뚱한 예전 기록을 쓰지 않게
      if (!h && full && !c && (o.gone || 0) < 3) { now[sym] = { ...o, gone: (o.gone || 0) + 1 }; continue; }
      let reason = '';
      if (h) {
        const near = (a: number, b: number) => a && b && Math.abs(a / b - 1) < 0.003;
        reason = near(h.exit, o.liq) ? '청산' : near(h.exit, o.tp) ? '익절' : near(h.exit, o.sl) ? '손절' : '';
      }
      const icon = reason === '청산' ? '💥' : h ? (h.pnl >= 0 ? '🟢' : '🔴') : '🔔';
      const roe = h && h.qty && h.entry && h.lev ? (h.pnl / (h.qty * h.entry / h.lev)) * 100 : NaN;
      const txt = `${icon} [실전] ${short(sym)} ${o.side === 'long' ? '롱' : '숏'} ${full ? '포지션이 닫혔어요' : '일부가 닫혔어요'}${reason ? ` · ${reason}` : ''}${h ? ` · 손익 ${sgn(h.pnl)} USDT${Number.isFinite(roe) ? ` (${sgn(roe, 1)}%)` : ''}` : ''}`;
      await tgOnce(uid, n, 'close', `close|${sym}|${h ? h.at : o.openedAt}|${full ? 'f' : o.size}`, txt);
    }
    for (const [sym, c] of Object.entries(now) as [string, any][]) {
      if (c.gone) continue;
      const o = prev[sym] && !prev[sym].gone ? prev[sym] : null;
      const add = o && o.side === c.side && c.size > o.size * 1.001;
      if (o && o.side === c.side && !add) continue;
      const src = srcOf({ symbol: sym, openedAt: c.openedAt, at: Date.now() });
      const txt = `${add ? '➕' : '🔔'} [실전] ${short(sym)} ${c.side === 'long' ? '롱' : '숏'} ${add ? '추가 진입' : '진입'} · ${c.lev}배 · 증거금 ${fmtN(c.im || (c.size * c.avg) / c.lev)} USDT · ${SRC[src] || '수동'}${c.tp ? ` · 익절 ${c.tp}` : ''}${c.sl ? ` · 손절 ${c.sl}` : ''}`;
      await tgOnce(uid, n, 'open', `open|${sym}|${c.seenAt}|${c.size}`, txt);
    }
  }
  // 저장: 실전 오토는 서버가 주인이라 겹치면 최신 기록과 합쳐서(주문을 다시 내지 않음)
  const snap = await snapshot(M);
  const after: Record<string, any> = { run: snap.run, logs: snap.logs, tags: snap.tags, meets: snap.meets, livepos: now, liveguard: g };
  for (let i = 0; i < 5; i += 1) {
    if (await saveKv(uid, before, after)) break;
    const fresh = await loadKv(uid);
    const fv = (k: string) => (fresh[k] ? (fresh[k] as any).value : null);
    after.logs = mergeBy(fv('logs'), after.logs, (x) => `${x.t}|${x.text}`, (a, b) => b.t - a.t, 300);
    after.tags = mergeBy(fv('tags'), after.tags, (x) => `${x.sym}|${x.at}`, (a, b) => a.at - b.at, 3000);
    const fm = fv('meets') || {};
    for (const [sym, m] of Object.entries(fm) as [string, any][]) if (!after.meets[sym] || (m.decidedAt || 0) > (after.meets[sym].decidedAt || 0)) after.meets[sym] = m;
    const fr = fv('run');
    if (fr && after.run && fr.startedAt !== after.run.startedAt) delete after.run; // 그사이 새로 켰으면 그쪽이 맞음
    else if (fr && after.run && fr.on === false) after.run.on = false; // 그사이 끄라고 했으면 끔
    before = fresh;
  }
  return note;
}

// 텔레그램 명령: /stop(오토 멈춤 + 서버 실전 키 쓰기 중지) · /status · /help
export async function tgCommands(uid: string, M: any) {
  const n = await getNotify(uid);
  if (!n || !n.tg_token || !n.tg_chat) return;
  const first = n.tg_offset === null || n.tg_offset === undefined;
  let ups: any[] = [];
  try {
    const r = await fetch(`https://api.telegram.org/bot${n.tg_token}/getUpdates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offset: first ? -1 : Number(n.tg_offset) + 1, timeout: 0, allowed_updates: ['message'] }), signal: AbortSignal.timeout(6000) });
    const j = await r.json(); ups = j.ok ? j.result : [];
  } catch { return; }
  if (!ups.length) { if (first) await putNotify(uid, { tg_offset: 0 }); return; }
  await putNotify(uid, { tg_offset: Math.max(...ups.map((u: any) => u.update_id)) });
  if (first) return; // 처음엔 예전 메시지는 무시하고 위치만 기억
  for (const u of ups) {
    const msg = u.message;
    if (!msg || String(msg.chat && msg.chat.id) !== String(n.tg_chat)) continue;
    const cmd = String(msg.text || '').trim().split(/[\s@]/)[0].toLowerCase();
    if (cmd === '/stop') {
      const stopped = await stopRun(uid, '텔레그램 /stop');
      const row = await getLiveKey(uid);
      if (row && row.enabled) { await setLiveEnabled(uid, false); await markLive(uid, { on: false, hint: row.hint, paused: true }); }
      await tgSend(n, `⏹ ${stopped ? '오토를 멈췄어요' : '돌고 있는 오토는 없어요'}${row ? ' · 서버가 실전 키를 더는 쓰지 않아요(앱의 실전 바이비트 연결 화면에서 다시 켤 수 있어요)' : ''}. 열린 포지션은 바이비트에 걸린 익절·손절대로 유지돼요.`);
    } else if (cmd === '/status') {
      const kv = await loadKv(uid);
      const run = kv.run ? kv.run.value as any : null;
      const paper = kv.paper ? kv.paper.value as any : null;
      const row = await getLiveKey(uid);
      const lp = kv.livepos ? Object.keys(kv.livepos.value || {}) : [];
      await tgSend(n, `📋 오토 ${run && run.on ? `켜짐(${run.env === 'live' ? '실전' : '모의'}${run.runner === 'server' || run.env !== 'live' ? '·서버' : '·기기'})` : '꺼짐'}\n[모의] 잔고 ${fmtN(paper ? paper.balance : 0)} USDT · 포지션 ${paper ? Object.keys(paper.pos || {}).length : 0}개\n[실전] 서버 ${row ? (row.enabled ? '맡김' : '멈춤') : '안 맡김'}${row && row.enabled ? ` · 포지션 ${lp.length}개(${lp.map((s) => M.strategy.short(s)).join('·') || '-'})` : ''}`);
    } else if (cmd === '/help' || cmd === '/start') {
      await tgSend(n, '명령: /stop — 오토를 멈추고 서버의 실전 키 사용 중지 · /status — 지금 상태');
    }
  }
}
