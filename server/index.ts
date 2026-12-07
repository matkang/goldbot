// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 골드데스크 서버 — /gd/tick(1분마다, 크론) · /gd/watch(15초마다) · /gd/act(앱 명령, 로그인 필요) · /gd/health
// 로그인은 Supabase Auth(Google · 예전 이메일 계정). 가입 순서로 앞의 N명(자리)만 서버를 씀 — core.ts seats()
import { rest, secret, mods, modsErr, verBackup, loadCommit, withUser, fillTickers, json, cors, saveKv, loadKv, KEYS, userFromJwt, adminDeleteUser, adminCreateUser, seats, seated, hasSeat, forgetSeats, putSecret, tickHealth, code, getNotify, putNotify, tgCall, tgSend, syncPaperTrades, putTrades, brakeAlert, news } from './core.ts';
import { processLive, watchLive, liveClient, tgCommands, putLiveKey, delLiveKey, setLiveEnabled, getLiveKey, markLive, stopRun, setKv, MAX_LEV } from './live.ts';
// 1분마다(pg_cron → pg_net) 불림: 모의 포지션 익절·손절·청산 감시 + 오토 모드 판단. 폰·패드가 꺼져 있어도 돈다.


let fngCache: { at: number; v: unknown } | null = null;

async function fearGreed() {
  if (fngCache && Date.now() - fngCache.at < 30 * 60e3) return fngCache.v;
  const r = await fetch('https://api.alternative.me/fng/?limit=1', { signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  fngCache = { at: Date.now(), v: { value: +j.data[0].value, label: j.data[0].value_classification } };
  return fngCache.v;
}
// 프로 '뉴스 반영'을 켠 사람만 회의에 뉴스를 넘김(끄면 undefined → 예전과 똑같은 판정). 못 받으면 null → 이번 판정엔 뉴스 빼고
const newsOn = (S: any) => !!(S.settings && S.settings.pro && S.settings.pro.news);
const newsArg = (S: any, sym: string) => (newsOn(S) ? news(sym).then((r: any) => r.items || []).catch(() => null) : Promise.resolve(undefined));

const fmtN = (v: number, d = 2) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '-');
const sgn = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${fmtN(v, d)}`;
const SRC: Record<string, string> = { rule: '규칙', office: '회의', manual: '수동' };
const kstDay = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

// 이번 처리 전후 모의 계좌를 비교해 텔레그램 알림 문장 만들기
function events(before: any, after: any, srcOf: (x: any) => string, short: (s: string) => string, logs: any[], runBefore: any, runAfter: any) {
  const out: string[] = [];
  const b = (before && before.pos) || {};
  const a = (after && after.pos) || {};
  const lastAt = before && before.hist && before.hist[0] ? before.hist[0].at : 0;
  for (const h of ((after && after.hist) || []).filter((x: any) => x.at > lastAt).reverse()) {
    const icon = h.reason === '청산' ? '💥' : h.pnl >= 0 ? '🟢' : '🔴';
    out.push(`${icon} [모의] ${short(h.symbol)} ${h.side === 'long' ? '롱' : '숏'} ${h.reason || '종료'} · 손익 ${sgn(h.pnl)} USDT (${sgn(h.roe, 1)}%) · ${SRC[srcOf({ symbol: h.symbol, openedAt: h.openedAt, at: h.at })] || '수동'}`);
  }
  for (const [sym, p] of Object.entries(a) as [string, any][]) {
    const o = b[sym];
    const im = (p.size * p.avg) / p.lev;
    if (!o || o.side !== p.side) out.push(`🔔 [모의] ${short(sym)} ${p.side === 'long' ? '롱' : '숏'} 진입 · ${p.lev}배 · 증거금 ${fmtN(im)} USDT · ${SRC[srcOf({ symbol: sym, openedAt: p.openedAt, at: Date.now() })] || '수동'}${p.tp ? ` · 익절 ${p.tp}` : ''}${p.sl ? ` · 손절 ${p.sl}` : ''}`);
    else if (p.size > o.size * 1.001) out.push(`➕ [모의] ${short(sym)} ${p.side === 'long' ? '롱' : '숏'} 추가 진입 · 증거금 합계 ${fmtN(im)} USDT`);
  }
  return out;
}

// 오토 시작·멈춤 알림: 마지막으로 알린 상태(notify.last_run = 켜진 오토의 시작 시각, 꺼짐 0)와 비교 → 앱에서 켜든 서버가 멈추든 한 번씩만
const TFN: Record<string, string> = { 1: '1분', 5: '5분', 15: '15분', 60: '1시간' };
async function runAlert(uid: string, n: any, run: any, logs: any[], settings: any, short: (s: string) => string) {
  const cur = run && run.on ? (Number(run.startedAt) || 1) : 0;
  const last = n.last_run === null || n.last_run === undefined ? null : Number(n.last_run);
  if (last === cur) return;
  await putNotify(uid, { last_run: cur });
  if (last === null) return; // 처음엔 지금 상태만 기록
  const o = n.opts || {};
  if (cur) {
    if (o.open === false) return;
    const a = (settings && settings.auto) || {};
    const src = a.source || 'rule';
    const how = src === 'rule' ? `규칙 ${TFN[a.tf || '5']}봉` : src === 'office' ? `회의 ${TFN[a.tf || '5']}마다` : `규칙 ${TFN[a.tf || '5']}봉 + 회의 ${TFN[a.officeTf || '15']}마다`;
    const hours = Math.round(((Number(run.until) || 0) - (Number(run.startedAt) || 0)) / 3600e3);
    const add = (a.addMax ?? 3) > 0 ? ` · 같은 방향 추가 매수 최대 ${a.addMax ?? 3}회(${a.addGapMin ?? 15}분 간격)` : '';
    await tgSend(n, `▶ ${run.env === 'live' ? '[실전] ' : '[모의] '}오토 모드 시작 — ${(run.symbols || []).map(short).join('·')} · ${how} · 최대 ${run.maxTrades}회 · ${Number(run.until) > 0 ? `${hours}시간` : '끄기 전까지 계속'}${add}`);
  } else {
    if (o.close === false) return;
    const why = ((logs || []).find((l: any) => /오토 모드 멈춤/.test(l.text)) || {}).text || '오토 모드 멈춤';
    await tgSend(n, `⏹ ${run && run.env === 'live' ? '[실전] ' : ''}${why}`);
  }
}

async function dailySummary(uid: string, n: any, st: any, run: any) {
  const now = Date.now();
  const today = kstDay(now);
  const hourKst = new Date(now + 9 * 3600e3).getUTCHours();
  if (hourKst < 9 || n.last_daily === today) return;
  const ystart = Date.parse(`${kstDay(now - 86400e3)}T00:00:00+09:00`);
  const yend = ystart + 86400e3;
  const rows = await rest(`/rest/v1/trades?user_id=eq.${uid}&at=gte.${ystart}&at=lt.${yend}&select=pnl,mode`);
  const line = (rs: any[]) => { const c = rs.length; const w = rs.filter((r: any) => r.pnl > 0).length; const p = rs.reduce((s: number, r: any) => s + Number(r.pnl), 0); return `거래 ${c}회${c ? ` · 승 ${w} 패 ${c - w} (${Math.round((w / c) * 100)}%)` : ''} · 손익 ${sgn(p)} USDT`; };
  const pr = rows.filter((r: any) => r.mode === 'paper'); const lr = rows.filter((r: any) => r.mode === 'live');
  const pos = st && st.pos ? Object.keys(st.pos).length : 0;
  await tgSend(n, `📊 어제(${kstDay(ystart).slice(5).replace('-', '/')}) 성적\n[모의] ${line(pr)}\n잔고 ${fmtN(st ? st.balance : 0)} USDT · 열린 포지션 ${pos}개 · 오토 ${run && run.on && (run.env || 'paper') === 'paper' ? '켜짐' : '꺼짐'}${lr.length ? `\n[실전] ${line(lr)}` : ''}`);
  await putNotify(uid, { last_daily: today });
}

async function processUser(uid: string) {
  const t0 = Date.now();
  const M = await mods();
  const { state, paper, engine, analysis, strategy, market } = M;
  const kv0 = await loadKv(uid);
  const paperBefore = kv0.paper ? structuredClone(kv0.paper.value) : null;
  const runBefore = kv0.run ? kv0.run.value : null;
  const closedOnly = (bars: any[], ms: number) => bars.filter((b) => b.t + ms <= Date.now());
  const TF: Record<string, number> = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3, 240: 14400e3 };
  let note = '';
  const { result } = await withUser(uid, async (S) => {
    const st = paper.state();
    st.chk = st.chk || {};
    const run = S.run && S.run.on && (S.run.env || 'paper') === 'paper' ? S.run : null;
    const syms = [...new Set([...Object.keys(st.pos), ...(run ? run.symbols : [])])];
    if (!syms.length) return { idle: true };
    await fillTickers(syms, M);

    // ① 지난 1분 동안의 고가·저가로 익절·손절·청산 확인(1분봉) → 그다음 지금 가격
    for (const sym of Object.keys(st.pos)) {
      const p = st.pos[sym];
      const from = Math.max(st.chk[sym] || 0, Math.ceil((p.openedAt || 0) / 60e3) * 60e3);
      try {
        const bars = (await market.klinesRange(sym, '1', from, Date.now(), 200)).filter((b: any) => b.t >= from);
        for (const b of bars) {
          if (!st.pos[sym]) break;
          const long = st.pos[sym].side === 'long';
          paper.onPrice(sym, long ? b.l : b.h); // 불리한 쪽 먼저(보수적)
          if (st.pos[sym]) paper.onPrice(sym, long ? b.h : b.l);
          st.chk[sym] = b.t; // 진행 중인 1분봉은 다음 번에 다시 봄
        }
      } catch { /* 다음 번에 */ }
      const tk = S.tickers[sym];
      if (st.pos[sym] && tk && tk.last) paper.onPrice(sym, tk.last);
    }
    for (const sym of Object.keys(st.chk)) if (!st.pos[sym]) delete st.chk[sym];

    // ② 오토 모드
    if (!run) return { fills: true };
    const cfg = S.settings.auto;
    await Promise.all(run.symbols.map(async (sym: string) => {
      try {
        const b5 = closedOnly(await market.klines(sym, '5', 400), 300e3);
        S.bars[sym] = b5;
        S.analysis[sym] = strategy.analyze(b5, cfg);
      } catch { /* 이 종목은 이번에 건너뜀 */ }
    }));
    const barsFor = async (sym: string, tf: string) => closedOnly(await market.klines(sym, tf, tf === '60' ? 1000 : 400), TF[tf]);
    const meetingFor = async (sym: string) => {
      const [b15, b60, oi, ratio, fng, nws] = await Promise.all([
        barsFor(sym, '15'), barsFor(sym, '60'),
        market.openInterest(sym).catch(() => null), market.accountRatio(sym).catch(() => null), Promise.resolve(null), newsArg(S, sym),
      ]);
      const m = analysis.meeting(sym, { b5: S.bars[sym], b15, b60, oi, ratio, fng, ticker: S.tickers[sym] || {}, news: nws, newsOn: newsOn(S) }, cfg);
      if (m) await state.saveMeet(m);
      return m;
    };
    const officePlan = (m: any) => {
      const t = S.tickers[m.sym];
      const px = (t && t.last) || m.plan.entry;
      const slPct = Math.abs(m.plan.sl / m.plan.entry - 1);
      const tpPct = Math.abs(m.plan.tp / m.plan.entry - 1);
      const dir = m.final === 'long' ? 1 : -1;
      return { px, sl: px * (1 - dir * slPct), tp: px * (1 + dir * tpPct), moved: ((px / m.plan.entry) - 1) * 100 * dir, slPct: slPct * 100 };
    };
    const refresh = async () => { S.wallet = await S.client.wallet(); S.positions = await S.client.positions(); };
    await refresh();
    engine.init({ refresh, meetingFor, barsFor, officePlan }, false);
    await engine.serverTick();
    return { auto: true };
  }, () => ({}), M);
  note = JSON.stringify(result);
  // 끝난 거래 기록 · 텔레그램
  const st2 = paper.state();
  const srcOf = (x: any) => state.srcOf(x);
  try { await syncPaperTrades(uid, st2, srcOf); } catch { /* 다음 번에 */ }
  try {
    const n = await getNotify(uid);
    if (n && n.tg_token && n.tg_chat) {
      const o = n.opts || {};
      const ev = events(paperBefore, st2, srcOf, strategy.short, state.S.logs || [], runBefore, state.S.run)
        .filter((t) => (t.startsWith('🔔') || t.startsWith('➕') ? o.open !== false : o.close !== false));
      for (const t of ev) await tgSend(n, t);
      await runAlert(uid, n, state.S.run, state.S.logs || [], state.S.settings, strategy.short);
      await brakeAlert(uid, n, state.S.run, state.S.logs || []);
      if (n.down_alert_at) { await tgSend(n, '✅ 골드데스크 서버가 다시 정상으로 돌아가요'); await putNotify(uid, { down_alert_at: null }); }
      if (o.daily !== false) await dailySummary(uid, n, st2, state.S.run);
    }
  } catch { /* 알림 실패는 매매에 영향 없음 */ }
  // 서버가 살아 있다는 표시(앱 화면에 '서버 마지막 처리'로 보임)
  const kv = await loadKv(uid);
  await saveKv(uid, kv, { beat: { at: Date.now(), ms: Date.now() - t0, note } });
  return result;
}


// 오토 판단에 필요한 것들(5분봉 분석 · 봉 받기 · 회의 · 회의 손절·목표를 지금 가격에 맞추기) — 실전 서버 오토용
function makeCtx(S: any, M: any) {
  const { market, strategy, analysis, state } = M;
  const closedOnly = (bars: any[], ms: number) => bars.filter((b) => b.t + ms <= Date.now());
  const TF: Record<string, number> = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3, 240: 14400e3 };
  const cfg = S.settings.auto;
  const prep = async (sym: string) => { const b5 = closedOnly(await market.klines(sym, '5', 400), 300e3); S.bars[sym] = b5; S.analysis[sym] = strategy.analyze(b5, cfg); };
  const barsFor = async (sym: string, tf: string) => closedOnly(await market.klines(sym, tf, tf === '60' ? 1000 : 400), TF[tf]);
  const meetingFor = async (sym: string) => {
    const [b15, b60, oi, ratio, fng, nws] = await Promise.all([
      barsFor(sym, '15'), barsFor(sym, '60'),
      market.openInterest(sym).catch(() => null), market.accountRatio(sym).catch(() => null), Promise.resolve(null), newsArg(S, sym),
    ]);
    const m = analysis.meeting(sym, { b5: S.bars[sym], b15, b60, oi, ratio, fng, ticker: S.tickers[sym] || {}, news: nws, newsOn: newsOn(S) }, cfg);
    if (m) await state.saveMeet(m);
    return m;
  };
  const officePlan = (m: any) => {
    const t = S.tickers[m.sym];
    const px = (t && t.last) || m.plan.entry;
    const slPct = Math.abs(m.plan.sl / m.plan.entry - 1);
    const tpPct = Math.abs(m.plan.tp / m.plan.entry - 1);
    const dir = m.final === 'long' ? 1 : -1;
    return { px, sl: px * (1 - dir * slPct), tp: px * (1 + dir * tpPct), moved: ((px / m.plan.entry) - 1) * 100 * dir, slPct: slPct * 100 };
  };
  return { prep, barsFor, meetingFor, officePlan };
}

// 한 번에 처리할 시간(크론 요청은 55초에 끊김): 실전 키를 맡긴 사람부터, 나머지는 매분 순서를 돌려 공평하게.
// 시간이 모자라면 남은 사람은 다음 분에(진짜 돈이 걸린 실전이 먼저)
const TICK_BUDGET = 42e3;
const SLOW_MS = 35e3; // 1분 처리가 이보다 길거나 밀린 사람이 생기면 관리자에게 알림(1시간에 한 번)
const FAIL_ALERT = 5; // 같은 사람이 5분 연속 오류면 그 사람과 관리자에게 알림(6시간에 한 번)
type TickStat = { at?: number; ms?: number; users?: number; skipped?: number; slowAt?: number; fails?: Record<string, { n: number; first: number; msg: string; alertAt?: number }> };
async function readStat(): Promise<TickStat> {
  try { return JSON.parse((await secret('tick_stat')) || '{}') || {}; } catch { return {}; }
}
async function ownerNotify(seat: any) {
  return seat && seat.owner ? await getNotify(seat.owner) : null;
}
// 텔레그램 /admin (관리자만): 가입자·자리·실전 키·서버 처리 시간·오류 중인 사람·앱 버전·백업
async function adminReport() {
  const s = await seats(true);
  const st = await readStat();
  const lk = (await rest('/rest/v1/live_key?select=user_id,enabled')) as any[];
  const runs = (await rest('/rest/v1/kv?key=eq.run&select=user_id,value')) as any[];
  const on = runs.filter((r) => r.value && r.value.on && seated(s, r.user_id));
  const M = await mods();
  const fails = Object.entries(st.fails || {});
  const ago = st.at ? Math.round((Date.now() - st.at) / 1000) : null;
  return [
    '🛠 [관리자] 골드데스크 서버',
    `👥 가입 ${s.total ?? '?'}명 · 자리 ${s.cap}명${s.total !== null && s.total > s.cap ? ` (자리 없는 사람 ${s.total - s.cap}명)` : ''}${s.err ? ` · 목록 오류: ${s.err}` : ''}`,
    `🤖 오토 켜짐 ${on.length}명(실전 ${on.filter((r) => r.value.env === 'live').length}) · 서버에 실전 키 ${lk.filter((r) => r.enabled).length}명${lk.some((r) => !r.enabled) ? ` (멈춤 ${lk.filter((r) => !r.enabled).length})` : ''}`,
    `⏱ 마지막 1분 처리 ${st.ms !== undefined ? `${(st.ms / 1000).toFixed(1)}초` : '-'} · ${st.users ?? 0}명${st.skipped ? ` · 밀림 ${st.skipped}명` : ''}${ago !== null ? ` (${ago}초 전)` : ''}`,
    fails.length ? `⚠ 오류 중 ${fails.length}명: ${fails.map(([u, f]) => `${u.slice(0, 8)} ${f.n}분째`).join(', ')}` : '✅ 오류 중인 사람 없음',
    `📦 앱 코드 ${M.commit.slice(0, 7)}(${M.how})${code.good === M.commit ? ' · 잘 도는 버전' : ''}${modsErr ? ` · 오류 ${modsErr}` : ''}${verBackup ? ` · 백업 ${verBackup.result}` : ''}`,
    ...(code.rolled ? [`↩ 자동 되돌림: ${code.rolled.bad.slice(0, 7)} → ${code.rolled.to.slice(0, 7)} (${Math.round((Date.now() - code.rolled.at) / 60e3)}분 전)`] : []),
    '자리 늘리기: Supabase SQL에서 update public.app_secret set value=\'30\' where key=\'max_users\';',
  ].join('\n');
}
// 같은 사람 처리에서 오류가 계속 나면: 그 사람 텔레그램 + 관리자 텔레그램
async function failAlert(uid: string, f: { n: number; msg: string }, seat: any) {
  const n = await getNotify(uid);
  await tgSend(n, `⚠ 골드데스크 서버가 내 계정을 처리하다 ${f.n}분째 오류가 나요: ${f.msg}\n계속되면 앱을 열어 확인해 주세요. 열린 실전 포지션은 바이비트에 걸린 익절·손절대로 유지돼요.`);
  if (seat.owner && seat.owner !== uid) await tgSend(await ownerNotify(seat), `⚠ [관리자] 사용자 ${uid.slice(0, 8)} 처리 오류 ${f.n}분째: ${f.msg}`);
}
const rotate = <T,>(a: T[], k: number) => (a.length ? [...a.slice(k % a.length), ...a.slice(0, k % a.length)] : a);
async function tickHandler(req: Request) {
  const key = req.headers.get('x-cron-key');
  if (!key || key !== (await secret('cron'))) return json({ error: 'forbidden' }, 403);
  const t0 = Date.now();
  const rows = await rest('/rest/v1/kv?key=in.(paper,run)&select=user_id');
  const seat = await seats();
  const all = [...new Set(rows.map((r: any) => r.user_id))].filter((u) => seated(seat, u as string)) as string[];
  const liveRows = await rest('/rest/v1/live_key?enabled=eq.true&select=user_id');
  const liveSet = new Set(liveRows.map((r: any) => r.user_id).filter((u: string) => seated(seat, u)));
  const slot = Math.floor(Date.now() / 60e3);
  const users = [...rotate([...liveSet] as string[], slot), ...rotate(all.filter((u) => !liveSet.has(u)), slot)];
  const out: Record<string, unknown> = {};
  const st0 = await readStat();
  const fails = { ...(st0.fails || {}) };
  let skipped = 0;
  let okN = 0;
  let errN = 0;
  let lastErr = '';
  for (const uid of users) {
    if (Date.now() - t0 > TICK_BUDGET) { out[uid] = { skipped: '시간 모자람 — 다음 분에' }; skipped += 1; continue; }
    const r: Record<string, any> = {};
    try { await tgCommands(uid, await mods(), uid === seat.owner ? { admin: adminReport } : {}); } catch (e) { r.tg = String(e && (e as Error).message || e); }
    try { r.paper = await processUser(uid); } catch (e) { r.paper = { error: String(e && (e as Error).message || e) }; }
    if (liveSet.has(uid)) { try { r.live = await processLive(uid, await mods(), makeCtx); } catch (e) { r.live = { error: String(e && (e as Error).message || e) }; } }
    out[uid] = r;
    // 연속 오류 세기(키 문제 'key'·'auth'는 live.ts가 따로 알림)
    const err = (r.paper && r.paper.error) || (r.live && r.live.error && !['key', 'auth'].includes(r.live.error) ? r.live.error : null) || (r.live && r.live.engineErr) || null;
    if (err) { errN += 1; lastErr = String(err); } else okN += 1;
    if (err) {
      const f = fails[uid] || { n: 0, first: Date.now(), msg: '' };
      f.n += 1; f.msg = String(err).slice(0, 200);
      fails[uid] = f;
      if (f.n >= FAIL_ALERT && (!f.alertAt || Date.now() - f.alertAt > 6 * 3600e3)) { f.alertAt = Date.now(); try { await failAlert(uid, f, seat); } catch { /* 알림 실패는 무시 */ } }
    } else delete fails[uid];
  }
  for (const u of Object.keys(fails)) if (!users.includes(u)) delete fails[u];
  // 새 버전 안전장치: 이번 1분 처리가 모두 오류면 셈 → 5번 연속이면 마지막으로 잘 돌던 버전으로 되돌리고 관리자에게 알림
  try {
    const rb = await tickHealth(okN > 0, errN > 0 && okN === 0, lastErr);
    if (rb) await tgSend(await ownerNotify(seat), `↩ [관리자] 새 앱 코드(${rb.bad.slice(0, 7)})에서 1분 처리가 5번 연속 모두 오류라 잘 돌던 버전(${rb.to.slice(0, 7)})으로 서버를 되돌렸어요.\n오류: ${rb.why}\n앱 화면은 그대로예요. 고친 커밋을 다시 올리면(server.json) 서버가 그걸 따라가요.`);
  } catch { /* 무시 */ }
  const ms = Date.now() - t0;
  const st: TickStat = { at: Date.now(), ms, users: users.length, skipped, slowAt: st0.slowAt, fails };
  if ((ms > SLOW_MS || skipped) && (!st0.slowAt || Date.now() - st0.slowAt > 3600e3)) {
    st.slowAt = Date.now();
    try { await tgSend(await ownerNotify(seat), `🐢 [관리자] 서버 1분 처리가 ${(ms / 1000).toFixed(1)}초 걸렸어요(${users.length}명${skipped ? ` · ${skipped}명은 다음 분으로 밀림` : ''}). 계속되면 자리(max_users)를 줄이거나 오토 쓰는 사람을 확인해 주세요. /admin 으로 상태를 볼 수 있어요.`); } catch { /* 무시 */ }
  }
  try { await putSecret('tick_stat', JSON.stringify(st)); } catch { /* 다음 분에 */ }
  return json({ ok: true, users: users.length, ms, skipped, out, region: Deno.env.get('SB_REGION') || null, commit: (await mods()).commit });
}

// 15초마다(크론): 실전 포지션만 가볍게 살펴 진입·종료를 바로 텔레그램으로
async function watchHandler(req: Request) {
  const key = req.headers.get('x-cron-key');
  if (!key || key !== (await secret('cron'))) return json({ error: 'forbidden' }, 403);
  const rows = (await rest('/rest/v1/live_key?enabled=eq.true&select=user_id')) as any[];
  const seat = await seats();
  const M = await mods();
  const out: Record<string, unknown> = {};
  for (const r of rows.filter((x) => seated(seat, x.user_id))) {
    try { out[r.user_id] = await watchLive(r.user_id, M, await liveClient(r.user_id, M)); } catch (e) { out[r.user_id] = { error: String((e as Error).message || e) }; }
  }
  return json({ ok: true, out });
}

// 앱이 서버에 보내는 명령: 모의 주문·익절손절·초기화, 오토 켜기/끄기, 설정 저장, 회의·기록 합치기, 처음 올리기


const mergeBy = (a: any[], b: any[], key: (x: any) => string, sort: (x: any, y: any) => number, cap: number) => {
  const m = new Map<string, any>();
  for (const x of [...(a || []), ...(b || [])]) m.set(key(x), x);
  return [...m.values()].sort(sort).slice(0, cap);
};

async function actHandler(req: Request) {
  const user = await userFromJwt(req.headers.get('authorization'));
  if (!user) return json({ error: '로그인이 필요해요' }, 401);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: '잘못된 요청' }, 400); }
  const uid = user.id;
  const ops: any[] = Array.isArray(body.ops) ? body.ops : [];
  // 계정 삭제(자리가 없어도 할 수 있음): 서버에 맡긴 실전 키부터 지워 더는 주문이 안 나가게 → 계정 지움(모든 표가 같이 지워짐)
  if (ops.length === 1 && ops[0].op === 'deleteMe') {
    if (ops[0].confirm !== 'DELETE') return json({ error: '확인 값이 없어요' }, 400);
    const seat = await seats(true);
    if (!seat.ids) return json({ error: '지금은 확인이 안 돼요 — 잠시 뒤 다시 해주세요' }, 503);
    if (uid === seat.owner) return json({ error: '관리자 계정은 앱에서 지울 수 없어요' }, 403);
    try {
      await rest(`/rest/v1/live_key?user_id=eq.${uid}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await adminDeleteUser(uid);
      forgetSeats();
      return json({ ok: true, deleted: true });
    } catch (e) { return json({ error: String((e as Error).message || e) }, 400); }
  }
  // 자리(인원 상한) 확인 — 자리가 없으면 서버 기능을 못 씀(앱은 이 기기에서만 쓰기로)
  if (!(await hasSeat(uid))) {
    const seat = await seats();
    return json({ error: `지금은 24시간 서버 자리가 다 찼어요(최대 ${seat.cap}명) — 로그인 없이 이 기기에서 계속 쓸 수 있어요`, code: 'full' }, 403);
  }
  try {
    // 텔레그램 · 실전 거래 기록(앱이 바이비트에서 받아 올림)
    const tgOut: Record<string, unknown> = {};
    for (const o of ops) {
      if (o.op === 'tgSetup') {
        const token = String(o.token || '').trim();
        if (!/^\d+:[\w-]{20,}$/.test(token)) throw new Error('봇 토큰 모양이 아니에요(숫자:영문 섞인 긴 값)');
        const me = await tgCall(token, 'getMe');
        const ups = await tgCall(token, 'getUpdates', { limit: 50 });
        const msg = [...ups].reverse().find((u: any) => u.message && u.message.chat && u.message.chat.type === 'private');
        if (!msg) throw new Error(`텔레그램에서 @${me.username} 봇에게 아무 말이나 먼저 보내고 다시 눌러주세요`);
        await putNotify(uid, { tg_token: token, tg_chat: String(msg.message.chat.id), bot: me.username, down_alert_at: null });
        await tgSend({ tg_token: token, tg_chat: String(msg.message.chat.id) }, '✅ 골드데스크 알림이 연결됐어요. 진입·익절·손절·청산, 매일 아침 9시 어제 성적, 서버 이상을 여기로 보내드려요.');
        tgOut.tg = { on: true, bot: me.username };
      } else if (o.op === 'tgOff') {
        await putNotify(uid, { tg_token: null, tg_chat: null, bot: null });
        tgOut.tg = { on: false };
      } else if (o.op === 'tgOpts') {
        const n = await getNotify(uid);
        await putNotify(uid, { opts: { ...((n && n.opts) || {}), ...(o.opts || {}) } });
      } else if (o.op === 'tgTest') {
        const n = await getNotify(uid);
        if (!n || !n.tg_chat) throw new Error('텔레그램이 연결돼 있지 않아요');
        await tgSend(n, '🔔 골드데스크 알림 시험이에요');
      } else if (o.op === 'tgEvent' && typeof o.key === 'string' && typeof o.text === 'string') {
        // 실전 진입·종료(기기가 알아챔) → 텔레그램. 여러 기기가 같은 걸 보내도 한 번만
        // 서버가 실전 키를 맡고 있으면 실전 알림은 서버 감시(15초)만 보냄 — 오래 꺼져 있던 기기가 예전 변화를 보내는 것 막음
        const lk = /^(open|close)\|/.test(o.key) ? await getLiveKey(uid) : null;
        const n = lk && lk.enabled ? null : await getNotify(uid);
        if (n && n.tg_chat) {
          const op = n.opts || {};
          const allow = o.kind === 'open' ? op.open !== false : op.close !== false;
          const sent: string[] = Array.isArray(n.sent) ? n.sent : [];
          if (allow && !sent.includes(o.key)) {
            await putNotify(uid, { sent: [...sent, o.key].slice(-200) });
            await tgSend(n, o.text.slice(0, 600));
          }
        }
      } else if (o.op === 'liveKeyPut') {
        // 실전 키를 서버에 맡김: 바이비트로 권한 확인(출금 권한·읽기 전용 거부) → 서버 열쇠로 잠가 보관
        const MM = await mods();
        const k = await MM.bybit.connectKey(String(o.apiKey || ''), String(o.secret || ''), 'live');
        await putLiveKey(uid, k.apiKey, String(o.secret).trim());
        await setKv(uid, 'keyinfo', {}); // 새 키 → 만료일·실패 횟수 새로(다음 처리 때 바로 확인)
        const hint = `${k.apiKey.slice(0, 4)}••••${k.apiKey.slice(-3)}`;
        await markLive(uid, { on: true, hint });
        const n = await getNotify(uid);
        if (n && n.tg_chat) await tgSend(n, `☁ [실전] 키(${hint})를 서버에 맡겼어요 — 이제 앱을 꺼도 실전 오토·알림이 돌아요. 안전장치: BTC·ETH·SOL·XRP·DOGE만 · 레버리지 ${(MM.strategy.LIMITS && MM.strategy.LIMITS.maxLev) || MAX_LEV}배까지 · 한 번 증거금 잔고의 50%까지 · 하루 손실 50%면 멈춤. 급하면 여기에 /stop`);
        tgOut.live = { on: true, hint };
      } else if (o.op === 'liveKeyDel') {
        await stopRun(uid, '서버에 맡긴 실전 키를 지움', true);
        await delLiveKey(uid);
        await markLive(uid, { on: false });
        tgOut.live = { on: false };
      } else if (o.op === 'liveNow') {
        // 앱이 실전 포지션이 바뀐 걸 봤을 때: 서버가 바로 살펴 알림(다음 감시를 기다리지 않음)
        const MM = await mods();
        tgOut.watch = await watchLive(uid, MM, await liveClient(uid, MM));
      } else if (o.op === 'liveKeyOn') {
        const row = await getLiveKey(uid);
        if (!row) throw new Error('서버에 맡긴 키가 없어요');
        await setLiveEnabled(uid, true);
        await markLive(uid, { on: true, hint: row.hint });
        tgOut.live = { on: true, hint: row.hint };
      } else if (o.op === 'tgStatus') {
        const n = await getNotify(uid);
        tgOut.tg = n && n.tg_chat ? { on: true, bot: n.bot, opts: n.opts } : { on: false };
      } else if (o.op === 'trades' && o.mode === 'live' && Array.isArray(o.items)) {
        await putTrades(o.items.filter((x: any) => x && x.symbol && x.at).slice(0, 1000).map((x: any) => ({
          user_id: uid, mode: 'live', sym: x.symbol, at: Math.round(x.at), side: x.side, pnl: Number(x.pnl) || 0, roe: Number.isFinite(x.roe) ? x.roe : null,
          reason: x.reason || null, src: x.src || null, lev: x.lev || null, entry: x.entry || null, exit: x.exit || null, qty: x.qty || null, opened_at: null,
        })));
      }
    }
    if (ops.length && ops.every((o) => /^tg|^trades$|^live/.test(o.op))) return json({ ok: true, results: [], ...tgOut });
    // 처음 올리기: 이 기기 데이터로 서버를 채움(덮어씀)
    const imp = ops.find((o) => o.op === 'import');
    if (imp) {
      const before = await loadKv(uid);
      const after: Record<string, unknown> = {};
      for (const k of KEYS) if (imp.data[k] !== undefined && imp.data[k] !== null) after[k] = imp.data[k];
      if (!(await saveKv(uid, before, after))) return json({ error: '저장 충돌 — 다시 해주세요' }, 409);
    }
    const syms = [...new Set(ops.filter((o) => o.op === 'paper' && o.args && o.args.symbol).map((o) => o.args.symbol))] as string[];
    const results: unknown[] = [];
    const set: Record<string, unknown> = {};
    const MM = await mods(); // 이 명령 처리하는 동안은 같은 앱 코드
    await withUser(uid, async (S, vals) => {
      results.length = 0;
      if (syms.length) await fillTickers(syms, MM);
      for (const o of ops) {
        if (o.op === 'paper') {
          const fn = o.fn;
          if (!['marketOrder', 'setTpSl', 'setLeverage', 'reset'].includes(fn)) throw new Error('알 수 없는 주문');
          if (fn === 'reset') { const { paper } = MM; await paper.reset(o.args.start || 10000); const st0 = paper.state(); if (!st0.since) st0.since = Date.now(); results.push({}); continue; }
          if (fn === 'setTpSl') results.push(await S.client.setTpSl(o.args.symbol, o.args.tpsl || {}));
          else if (fn === 'setLeverage') results.push(await S.client.setLeverage(o.args.symbol, o.args.lev));
          else results.push(await S.client.marketOrder(o.args));
        } else if (o.op === 'set' && ['settings', 'prefs'].includes(o.key)) {
          set[o.key] = o.value;
        } else if (o.op === 'run') {
          const cur = S.run;
          const v = o.value;
          // 끄기는 지금 서버 상태에서 on만 끔(그사이 서버가 바꾼 매매 기록은 살림), 새로 켜기는 통째로
          if (v && cur && v.startedAt === cur.startedAt && v.on === false) cur.on = false;
          else S.run = v;
        } else if (o.op === 'meets') {
          for (const [sym, m] of Object.entries(o.value || {}) as [string, any][]) {
            const c = S.meets[sym];
            if (!c || (m.decidedAt || 0) > (c.decidedAt || 0)) S.meets[sym] = m;
          }
        } else if (o.op === 'tags') {
          S.tags = mergeBy(S.tags, o.value, (x) => `${x.sym}|${x.at}`, (a, b) => a.at - b.at, 3000);
        } else if (o.op === 'logs') {
          S.logs = mergeBy(S.logs, o.value, (x) => `${x.t}|${x.text}`, (a, b) => b.t - a.t, 300);
        }
      }
    }, () => set, MM);
    try { await syncPaperTrades(uid, MM.paper.state(), (x: any) => MM.state.srcOf(x)); } catch { /* 다음 처리 때 */ }
    if (ops.some((o) => o.op === 'run')) {
      try { const n = await getNotify(uid); if (n && n.tg_token && n.tg_chat) await runAlert(uid, n, MM.state.S.run, MM.state.S.logs || [], MM.state.S.settings, MM.strategy.short); } catch { /* 알림 실패는 무시 */ }
    }
    const kv = await loadKv(uid);
    return json({ ok: true, results, kv, ...tgOut });
  } catch (e) {
    return json({ error: String((e as Error).message || e), code: (e as any).code }, 400);
  }
}

// 예전 '이메일로 계정 만들기'는 닫음 — 새 사람은 앱 첫 화면의 'Google로 시작하기'로
// 골드데스크는 Google 로그인 대신 이메일+비밀번호로 가입(서버가 바로 확인된 계정으로 만듦 · 자리는 seats()가 앞의 N명만)
async function signupHandler(req: Request) {
  if (req.method !== 'POST') return json({ error: 'POST만' }, 405);
  let b: any = {}; try { b = await req.json(); } catch { /* 빈 요청 */ }
  const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: '이메일 주소를 확인해 주세요' }, 400);
  if (password.length < 8) return json({ error: '비밀번호는 8자 이상이에요' }, 400);
  try { await adminCreateUser(email, password); forgetSeats(); return json({ ok: true }); } catch (e) {
    return json({ error: /already|exists|registered/i.test(String((e as Error).message)) ? '이미 가입된 이메일이에요 — 로그인해 주세요' : '가입이 안 됐어요. 잠시 뒤 다시 해 주세요' }, 400);
  }
}

// 앱 모듈(상태 S·모의 계좌)은 한 프로그램 안에서 하나뿐이라, 1분 처리와 앱 명령이 동시에 돌면 서로의 상태를 덮어씀
// (예: 실전 처리 중에 앱 명령이 모의 계좌를 올려 실전 알림에 모의 숫자가 섞임) → 한 번에 하나씩 차례로
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (path.endsWith('/tick')) return serial(() => tickHandler(req));
  if (path.endsWith('/act')) return serial(() => actHandler(req));
  if (path.endsWith('/watch')) return serial(() => watchHandler(req));
  if (path.endsWith('/signup')) return signupHandler(req);
  if (path.endsWith('/news')) { // 회의 '분석 근거'의 뉴스(로그인 없이도 · 종목마다 10분 보관)
    const sym = new URL(req.url).searchParams.get('sym') || 'XAUUSDT';
    try { return json({ ok: true, ...(await news(sym)) }); } catch (e) { return json({ ok: false, items: [], error: String((e as Error).message || e) }); }
  }
  if (path.endsWith('/health')) {
    const tryC = new URL(req.url).searchParams.get('try'); // 진단: 다른 커밋 앱 코드를 받아 실행만 해 봄(상태는 안 바꿈)
    if (tryC && /^[0-9a-f]{40}$/.test(tryC)) { try { const R = await loadCommit(tryC); return json({ ok: true, tried: tryC, engineFns: Object.keys(R.engine).length }); } catch (e) { return json({ ok: false, tried: tryC, error: String((e as Error).message || e) }); } }
    const { engine, commit, how } = await mods(); return json({ ok: true, commit, how, modsErr, backup: verBackup, good: code.good || null, rolled: code.rolled, region: Deno.env.get('SB_REGION') || null, serverTick: typeof engine.serverTick === 'function' }); }
  return json({ error: 'not found' }, 404);
});
