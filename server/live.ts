// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 실전 24시간: 형이 맡긴 실전 키로 서버가 1분마다 실전 오토를 돌리고, 실전 진입·종료를 텔레그램으로 알림.
// 안전장치: 골드데스크 8개 종목만 · 레버리지 상한(앱 strategy.LIMITS) · 한 번 증거금 잔고의 50%까지 · 하루 손실 한도(설정 5~50%)면 멈춤 · 텔레그램 /stop
import { rest, loadKv, saveKv, prime, snapshot, getNotify, putNotify, tgSend, putTrades, fillTickers, sealServer, openServer } from './core.ts';

export const ALLOWED = ['XAUUSDT', 'XAGUSDT', 'CLUSDT', 'USDJPYUSDT', 'EURUSDUSDT', 'GBPUSDUSDT', 'SPYUSDT', 'QQQUSDT'];
export const MAX_LEV = 25;
export const MAX_MARGIN = 0.5;
export const DAY_LOSS = 0.5;
export const AUTH_FAIL = [10003, 33004]; // 바이비트: 키가 틀림(지워짐) · 키 만료
export const AUTH_FAIL_MAX = 3; // 3분 연속이면 멈춤(잠깐 오류로 멈추지 않게)
export const KEY_WARN_DAYS = 7;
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
// kv 한 칸 저장(겹치면 다시 읽어서)
export async function setKv(uid: string, key: string, value: unknown) {
  for (let i = 0; i < 4; i += 1) {
    const kv = await loadKv(uid);
    if (await saveKv(uid, kv, { [key]: value })) return;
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
  const chk = (sym: string) => { if (!ALLOWED.includes(sym)) throw new Error(`서버 안전장치: ${sym}은 허용 안 된 종목이에요`); };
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
  // 키 상태(kv.keyinfo): 만료일 · 인증 실패 횟수. 키가 만료·삭제되면 바이비트가 10003/33004로 거절함
  let ki: any = { ...(vals.keyinfo || {}) };
  try { await refresh(); } catch (e) {
    if (!AUTH_FAIL.includes(Number(e && e.code))) throw e;
    ki.fail = (ki.fail || 0) + 1;
    ki.failMsg = String(e.message || e).slice(0, 200);
    if (ki.fail >= AUTH_FAIL_MAX) {
      // 잠깐 오류가 아니라 몇 분째 계속 거절 → 서버 실전을 멈추고 알림(열린 포지션은 바이비트 익절·손절대로)
      await stopRun(uid, '바이비트 키가 만료됐거나 지워졌어요', true);
      await setLiveEnabled(uid, false);
      await markLive(uid, { on: false, hint: row.hint, err: '바이비트 키가 만료됐거나 지워졌어요 — 바이비트에서 새 키를 만들어 다시 맡겨주세요' });
      if (n && n.tg_chat) await tgSend(n, `🔑 [실전] 바이비트가 서버에 맡긴 키(${row.hint})를 계속 거절해요(${ki.failMsg}) — 키가 만료됐거나 지워진 것 같아요. 서버 실전 오토를 멈췄어요. 열린 포지션은 바이비트에 걸린 익절·손절대로 유지돼요. 바이비트에서 새 키를 만들어 앱 → 실전 바이비트 연결에서 다시 맡겨주세요.`);
      ki.fail = 0;
      ki.stoppedAt = Date.now();
    }
    await setKv(uid, 'keyinfo', ki);
    return { error: 'auth', fail: ki.fail };
  }
  if (ki.fail) { ki.fail = 0; delete ki.failMsg; }
  // 만료일은 6시간마다 확인 · 7일 안 남으면 하루 한 번 텔레그램
  if (!ki.chk || Date.now() - ki.chk > 6 * 3600e3) {
    try { const info = await S.client.keyInfo(); ki.expires = info && info.expiredAt ? (Date.parse(info.expiredAt) || null) : null; ki.chk = Date.now(); } catch { /* 다음에 */ }
  }
  if (ki.expires) {
    const left = Math.ceil((ki.expires - Date.now()) / 86400e3);
    const today = kstDay(Date.now());
    if (left <= KEY_WARN_DAYS && ki.warnDay !== today && n && n.tg_chat) {
      await tgSend(n, `⏰ [실전] 서버에 맡긴 바이비트 키(${row.hint})가 ${left <= 0 ? '오늘' : `${left}일 뒤`}(${kstDay(ki.expires)}) 만료돼요. 만료되면 서버 실전 오토가 멈춰요 — 바이비트에서 새 키를 만들어 앱 → 실전 바이비트 연결에서 다시 맡겨주세요.`);
      ki.warnDay = today;
    }
  }
  // 하루 손실 한도(한국 시간 자정마다 기준 새로): 잔고 변화가 아니라 '매매 손익'으로 셈
  //   = 오늘 끝난 거래 손익 + (지금 미실현 손익 − 기준 때 미실현 손익) → 출금·입금·이체는 손실로 안 셈
  const day = kstDay(Date.now());
  const uplNow = (S.positions || []).reduce((a: number, p: any) => a + (Number(p.upl) || 0), 0);
  let g = vals.liveguard && vals.liveguard.day === day && vals.liveguard.v === 2 ? vals.liveguard : { v: 2, day, at: Date.now(), start: S.wallet.equity, upl0: uplNow };
  let hist: any[] = [];
  try { hist = await S.client.closedPnl(100); } catch { /* 다음에 */ }
  const since = Math.max(Date.parse(`${day}T00:00:00+09:00`), g.at || 0);
  const dayPnl = hist.filter((h: any) => h.at >= since).reduce((a: number, h: any) => a + (Number(h.pnl) || 0), 0) + (uplNow - (g.upl0 || 0));
  const run = S.run && S.run.on && S.run.env === 'live' && S.run.runner === 'server' ? S.run : null;
  let note: any = { watch: true, dayPnl };
  // 한도는 사용자가 정한 값(설정 '하루 손실 한도', 5~50%) · 서버 상한 50%
  const lim = Math.min(DAY_LOSS, Math.max(0.05, (Number(S.settings.auto && S.settings.auto.dayLossPct) || DAY_LOSS * 100) / 100));
  const limTxt = `${Math.round(lim * 100)}%`;
  if (run) {
    if (dayPnl <= -g.start * lim) {
      await engine.stop(`하루 손실 한도(${limTxt}) — 오늘 매매 손익 ${sgn(dayPnl)} USDT(오늘 시작 잔고 ${fmtN(g.start)}의 ${limTxt} = ${fmtN(g.start * lim)})`);
      if (n && n.tg_chat) await tgSend(n, `🛑 [실전] 하루 손실 한도 ${limTxt}에 닿아 오토를 멈췄어요 · 오늘 매매 손익 ${sgn(dayPnl)} USDT(시작 잔고 ${fmtN(g.start)}의 ${limTxt}). 출금·입금은 손실로 안 쳐요`);
      note = { stopped: 'dayloss' };
    } else {
      const syms = [...new Set([...run.symbols, ...S.positions.map((p: any) => p.symbol)])].filter((x) => ALLOWED.includes(x));
      await fillTickers(syms, M);
      const ctx = makeCtx(S, M);
      await Promise.all(run.symbols.map(async (sym: string) => { try { await ctx.prep(sym); } catch { /* 이번엔 건너뜀 */ } }));
      engine.init({ refresh, meetingFor: ctx.meetingFor, barsFor: ctx.barsFor, officePlan: ctx.officePlan }, false);
      let engineErr = '';
      try { await engine.serverTick(); } catch (e) { engineErr = String(e && e.message || e); await state.log('err', null, `[서버 실전] ${engineErr}`); }
      await refresh();
      note = engineErr ? { auto: true, engineErr } : { auto: true };
    }
  }
  // 끝난 거래 기록(1분마다)
  try { if (hist.length) await putTrades(hist.map((h: any) => ({ user_id: uid, mode: 'live', sym: h.symbol, at: Math.round(h.at), side: h.side, pnl: h.pnl, roe: h.qty && h.entry && h.lev ? (h.pnl / (h.qty * h.entry / h.lev)) * 100 : null, reason: null, src: state.srcOf({ symbol: h.symbol, at: h.at }), lev: h.lev, entry: h.entry, exit: h.exit, qty: h.qty, opened_at: null }))); } catch { /* 다음에 */ }
  // 저장: 실전 오토는 서버가 주인이라 겹치면 최신 기록과 합쳐서(주문을 다시 내지 않음)
  const snap = await snapshot(M);
  const after: Record<string, any> = { run: snap.run, logs: snap.logs, tags: snap.tags, meets: snap.meets, liveguard: g, keyinfo: ki };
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
  // 진입·종료 알림은 오토가 주문한 바로 그 처리에서(다음 1분을 기다리지 않음)
  try { await watchLive(uid, M, S.client, S.positions, snap.tags); } catch { /* 15초 감시가 다시 봄 */ }
  return note;
}

// 오토가 붙인 꼬리표로 규칙/회의/수동 구분(실전 createdTime은 예전 값일 수 있어 서버가 처음 본 때 기준)
function srcFrom(tags: any[], sym: string, lo: number, hi: number) {
  let best: any = null;
  for (const t of tags || []) if (t.sym === sym && t.at >= lo && t.at <= hi && (!best || t.at > best.at)) best = t;
  return best ? best.src : 'manual';
}

// 실전 포지션 감시(15초마다 · 오토 처리 직후 · 앱이 바뀐 걸 봤을 때): 진입·추가·종료를 알아채 텔레그램으로.
// 여러 곳에서 동시에 돌아도 livepos를 저장(rev 확인)하는 데 성공한 쪽만 알림을 보냄 → 한 번만, 숫자는 실전 계좌 그대로
export async function liveClient(uid: string, M: any) {
  const row = await getLiveKey(uid);
  if (!row || !row.enabled) return null;
  const creds = await openServer(row);
  const key = M.bybit.keyFrom ? await M.bybit.keyFrom(creds.apiKey, creds.secret, 'live') : await M.bybit.connectKey(creds.apiKey, creds.secret, 'live');
  return M.bybit.createClient(key);
}
export async function watchLive(uid: string, M: any, client: any, positions?: any[], tagsNow?: any[]) {
  if (!client) return { idle: true };
  const pos = positions || await client.positions();
  const short = M.strategy.short;
  let hist: any[] | null = null;
  const getHist = async () => { if (hist === null) { try { hist = await client.closedPnl(50); } catch { hist = []; } } return hist; };
  for (let i = 0; i < 4; i += 1) {
    const kv = await loadKv(uid);
    const prev = kv.livepos ? (kv.livepos.value as any) : null;
    const tags = tagsNow || (kv.tags ? (kv.tags.value as any[]) : []);
    const t = Date.now();
    const now: Record<string, any> = {};
    for (const p of pos) {
      const o = prev && prev[p.symbol] && !prev[p.symbol].gone && prev[p.symbol].side === p.side ? prev[p.symbol] : null;
      const seenAt = o && o.seenAt ? o.seenAt : t;
      const szAt = o && Math.abs(o.size - p.size) <= o.size * 0.001 ? (o.szAt || seenAt) : t; // 크기가 마지막으로 바뀐 때
      now[p.symbol] = { side: p.side, size: p.size, avg: p.avg, lev: p.lev, tp: p.tp || 0, sl: p.sl || 0, liq: p.liq || 0, openedAt: p.openedAt || 0, im: p.im || 0, seenAt, szAt };
    }
    const msgs: { kind: string; key: string; text: string }[] = [];
    if (prev) {
      for (const [sym, o] of Object.entries(prev) as [string, any][]) {
        const c = now[sym];
        const full = !c || c.side !== o.side;
        if (!full && !(c.size < o.size * 0.999)) continue;
        // 이 포지션 크기가 마지막으로 바뀐 뒤의 종료 기록만(예전 기록으로 알리지 않음)
        const since = Math.max(o.szAt || o.seenAt || 0, t - 3 * 86400e3) - 30e3;
        const h = (await getHist()).find((x: any) => x.symbol === sym && x.at >= since);
        if (!h && full && !c && (o.gone || 0) < 8) { now[sym] = { ...o, gone: (o.gone || 0) + 1 }; continue; } // 기록이 몇 초 늦게 옴 → 다음 감시 때
        let reason = '';
        if (h) {
          const near = (a: number, b: number) => a && b && Math.abs(a / b - 1) < 0.003;
          reason = near(h.exit, o.liq) ? '청산' : near(h.exit, o.tp) ? '익절' : near(h.exit, o.sl) ? '손절' : '';
        }
        const icon = reason === '청산' ? '💥' : h ? (h.pnl >= 0 ? '🟢' : '🔴') : '🔔';
        const roe = h && h.qty && h.entry && h.lev ? (h.pnl / (h.qty * h.entry / h.lev)) * 100 : NaN;
        msgs.push({ kind: 'close', key: `close|${sym}|${h ? h.at : o.seenAt}|${full ? 'f' : o.size}`, text: `${icon} [실전] ${short(sym)} ${o.side === 'long' ? '롱' : '숏'} ${full ? '포지션이 닫혔어요' : `일부가 닫혔어요(${o.size}→${c.size})`}${reason ? ` · ${reason}` : ''}${h ? ` · 손익 ${sgn(h.pnl)} USDT${Number.isFinite(roe) ? ` (${sgn(roe, 1)}%)` : ''}` : ''}` });
      }
      for (const [sym, c] of Object.entries(now) as [string, any][]) {
        if (c.gone) continue;
        const o = prev[sym] && !prev[sym].gone ? prev[sym] : null;
        const add = o && o.side === c.side && c.size > o.size * 1.001;
        if (o && o.side === c.side && !add) continue;
        const src = add ? srcFrom(tags, sym, (o.szAt || o.seenAt) + 1, t + 5000) : srcFrom(tags, sym, t - 5 * 60e3, t + 5000);
        msgs.push({ kind: 'open', key: `open|${sym}|${c.seenAt}|${c.size}`, text: `${add ? '➕' : '🔔'} [실전] ${short(sym)} ${c.side === 'long' ? '롱' : '숏'} ${add ? `추가 진입(${o.size}→${c.size})` : '진입'} · ${c.lev}배 · 증거금 ${fmtN(c.im || (c.size * c.avg) / c.lev)} USDT · ${SRC[src] || '수동'}${c.tp ? ` · 익절 ${c.tp}` : ''}${c.sl ? ` · 손절 ${c.sl}` : ''}` });
      }
    }
    // 증거금·청산가는 시세 따라 조금씩 움직여서 비교에서 뺌(15초마다 쓸데없이 저장하지 않게)
    const sig = (m: any) => JSON.stringify(Object.keys(m || {}).sort().map((k) => { const x = m[k]; return [k, x.side, x.size, x.lev, x.tp, x.sl, x.seenAt, x.szAt, x.gone || 0]; }));
    if (prev && !msgs.length && sig(prev) === sig(now)) return { same: true };
    if (!(await saveKv(uid, kv, { livepos: now }))) continue; // 다른 곳이 먼저 저장 → 새로 읽어 다시
    if (msgs.length) {
      const n = await getNotify(uid);
      for (const m of msgs) await tgOnce(uid, n, m.kind, m.key, m.text);
      const h = await getHist();
      try { if (h.length) await putTrades(h.map((x: any) => ({ user_id: uid, mode: 'live', sym: x.symbol, at: Math.round(x.at), side: x.side, pnl: x.pnl, roe: x.qty && x.entry && x.lev ? (x.pnl / (x.qty * x.entry / x.lev)) * 100 : null, reason: null, src: srcFrom(tags, x.symbol, 0, x.at), lev: x.lev, entry: x.entry, exit: x.exit, qty: x.qty, opened_at: null }))); } catch { /* 다음에 */ }
    }
    return { events: msgs.length };
  }
  return { busy: true };
}

// 매일 아침 9시(한국 시간) '어제 성적' 텔레그램 — 모의·실전 따로 한 통씩, 같은 모양:
//   📊 [모의]/[실전] 어제(MM/DD) 성적
//   거래 N회 · 승 W 패 L (승률) · 손익
//   잔고 · 열린 포지션 · 오토 켜짐/꺼짐
// 실전 칸은 서버에 실전 키가 있거나 어제 실전 거래가 있을 때만. 잔고는 모의의 잔고와 같은 뜻(평가 손익 빼고 USDT)
const dayLine = (rs: any[]) => {
  const c = rs.length;
  const w = rs.filter((r: any) => Number(r.pnl) > 0).length;
  const p = rs.reduce((s: number, r: any) => s + (Number(r.pnl) || 0), 0);
  return `거래 ${c}회${c ? ` · 승 ${w} 패 ${c - w} (${Math.round((w / c) * 100)}%)` : ''} · 손익 ${sgn(p)} USDT`;
};
type DayPart = { tag: string; rows: any[]; bal: number | null; pos: number | null; auto: boolean };
export function dailyText(day: string, parts: DayPart[]) {
  // 모의·실전을 따로 한 통씩(같은 모양: 제목 · 거래 줄 · 잔고 줄)
  return parts.map((p) => {
    const st = p.bal === null && p.pos === null ? ['잔고·포지션 확인 못 함'] : [`잔고 ${p.bal === null ? '확인 못 함' : `${fmtN(p.bal)} USDT`}`, `열린 포지션 ${p.pos === null ? '?' : p.pos}개`];
    return [`📊 [${p.tag}] 어제(${day.slice(5).replace('-', '/')}) 성적`, dayLine(p.rows), [...st, `오토 ${p.auto ? '켜짐' : '꺼짐'}`].join(' · ')].join('\n');
  });
}
export async function dailySummary(uid: string, n: any, st: any, run: any, M: any, now = Date.now()) {
  const today = kstDay(now);
  const hourKst = new Date(now + 9 * 3600e3).getUTCHours();
  if (hourKst < 9 || n.last_daily === today) return false;
  const ystart = Date.parse(`${kstDay(now - 86400e3)}T00:00:00+09:00`);
  const rows = (await rest(`/rest/v1/trades?user_id=eq.${uid}&at=gte.${ystart}&at=lt.${ystart + 86400e3}&select=pnl,mode`)) || [];
  const lr = rows.filter((r: any) => r.mode === 'live');
  const parts: DayPart[] = [{
    tag: '모의', rows: rows.filter((r: any) => r.mode === 'paper'), bal: st ? Number(st.balance) || 0 : 0,
    pos: st && st.pos ? Object.keys(st.pos).length : 0, auto: !!(run && run.on && (run.env || 'paper') === 'paper'),
  }];
  let client: any = null;
  try { client = await liveClient(uid, M); } catch { /* 키를 못 풀면 잔고 없이 */ }
  if (client || lr.length) {
    let bal: number | null = null;
    let pos: number | null = null;
    if (client) {
      try { const w = await client.wallet(); bal = w.usdt || w.equity || 0; } catch { /* 확인 못 함 */ }
      try { pos = (await client.positions()).length; } catch { /* 확인 못 함 */ }
    }
    parts.push({ tag: '실전', rows: lr, bal, pos, auto: !!(run && run.on && run.env === 'live') });
  }
  for (const t of dailyText(kstDay(ystart), parts)) await tgSend(n, t); // 모의 먼저, 실전은 따로 한 통
  await putNotify(uid, { last_daily: today });
  return true;
}

// 텔레그램 명령: /stop(오토 멈춤 + 서버 실전 키 쓰기 중지) · /status · /help
export async function tgCommands(uid: string, M: any, extra: { admin?: () => Promise<string> } = {}) {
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
    } else if (cmd === '/admin' && extra.admin) {
      let t = '';
      try { t = await extra.admin(); } catch (e) { t = `관리자 보고를 못 만들었어요: ${String((e as Error).message || e)}`; }
      await tgSend(n, t);
    } else if (cmd === '/help' || cmd === '/start') {
      await tgSend(n, `명령: /stop — 오토를 멈추고 서버의 실전 키 사용 중지 · /status — 지금 상태${extra.admin ? ' · /admin — 관리자 보고(가입자·자리·서버 처리 시간)' : ''}`);
    }
  }
}
