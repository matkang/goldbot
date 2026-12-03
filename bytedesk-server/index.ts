// @ts-nocheck — 앱 JS 모듈을 그대로 쓰는 서버라 타입 검사는 끔
// 바이트데스크 서버 — /bd/tick(1분마다, 크론) · /bd/act(앱 명령, 로그인 필요) · /bd/signup(계정 만들기) · /bd/health
import { rest, secret, mods, withUser, fillTickers, json, cors, saveKv, loadKv, KEYS, userFromJwt, adminUsers, adminCreateUser } from './core.ts';
// 1분마다(pg_cron → pg_net) 불림: 모의 포지션 익절·손절·청산 감시 + 오토 모드 판단. 폰·패드가 꺼져 있어도 돈다.


let fngCache: { at: number; v: unknown } | null = null;

async function fearGreed() {
  if (fngCache && Date.now() - fngCache.at < 30 * 60e3) return fngCache.v;
  const r = await fetch('https://api.alternative.me/fng/?limit=1', { signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  fngCache = { at: Date.now(), v: { value: +j.data[0].value, label: j.data[0].value_classification } };
  return fngCache.v;
}

async function processUser(uid: string) {
  const t0 = Date.now();
  const { state, paper, engine, analysis, strategy, market } = await mods();
  const closedOnly = (bars: any[], ms: number) => bars.filter((b) => b.t + ms <= Date.now());
  const TF: Record<string, number> = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3, 240: 14400e3 };
  let note = '';
  const { result } = await withUser(uid, async (S) => {
    const st = paper.state();
    st.chk = st.chk || {};
    const run = S.run && S.run.on && (S.run.env || 'paper') === 'paper' ? S.run : null;
    const syms = [...new Set([...Object.keys(st.pos), ...(run ? run.symbols : [])])];
    if (!syms.length) return { idle: true };
    await fillTickers(syms);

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
      } catch { /* 이 코인은 이번에 건너뜀 */ }
    }));
    const barsFor = async (sym: string, tf: string) => closedOnly(await market.klines(sym, tf, tf === '60' ? 1000 : 400), TF[tf]);
    const meetingFor = async (sym: string) => {
      const [b15, b60, oi, ratio, fng] = await Promise.all([
        barsFor(sym, '15'), barsFor(sym, '60'),
        market.openInterest(sym).catch(() => null), market.accountRatio(sym).catch(() => null), fearGreed().catch(() => null),
      ]);
      const m = analysis.meeting(sym, { b5: S.bars[sym], b15, b60, oi, ratio, fng, ticker: S.tickers[sym] || {} }, cfg);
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
  }, () => ({}));
  note = JSON.stringify(result);
  // 서버가 살아 있다는 표시(앱 화면에 '서버 마지막 처리'로 보임)
  const kv = await loadKv(uid);
  await saveKv(uid, kv, { beat: { at: Date.now(), ms: Date.now() - t0, note } });
  return result;
}


async function tickHandler(req: Request) {
  const key = req.headers.get('x-cron-key');
  if (!key || key !== (await secret('cron'))) return json({ error: 'forbidden' }, 403);
  const rows = await rest('/rest/v1/kv?key=in.(paper,run)&select=user_id');
  const users = [...new Set(rows.map((r: any) => r.user_id))] as string[];
  const out: Record<string, unknown> = {};
  for (const uid of users) {
    try { out[uid] = await processUser(uid); } catch (e) { out[uid] = { error: String(e && (e as Error).message || e) }; }
  }
  return json({ ok: true, users: users.length, out, region: Deno.env.get('SB_REGION') || null });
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
  try {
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
    await withUser(uid, async (S, vals) => {
      results.length = 0;
      if (syms.length) await fillTickers(syms);
      for (const o of ops) {
        if (o.op === 'paper') {
          const fn = o.fn;
          if (!['marketOrder', 'setTpSl', 'setLeverage', 'reset'].includes(fn)) throw new Error('알 수 없는 주문');
          if (fn === 'reset') { const { paper } = await mods(); await paper.reset(o.args.start || 10000); results.push({}); continue; }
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
    }, () => set);
    const kv = await loadKv(uid);
    return json({ ok: true, results, kv });
  } catch (e) {
    return json({ error: String((e as Error).message || e), code: (e as any).code }, 400);
  }
}

// 계정 만들기(한 명만): 이메일 확인 메일 없이 바로 쓸 수 있게 서버가 만들어 줌

async function signupHandler(req: Request) {
  try {
    const { email, password } = await req.json();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: '이메일을 확인하세요' }, 400);
    if (!password || String(password).length < 8) return json({ error: '비밀번호는 8자 이상이에요' }, 400);
    if ((await adminUsers()).length) return json({ error: '이미 계정이 있어요 — 로그인하세요(이 서버는 한 명만 써요)' }, 403);
    await adminCreateUser(String(email).trim().toLowerCase(), String(password));
    return json({ ok: true });
  } catch (e) { return json({ error: String((e as Error).message || e) }, 400); }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (path.endsWith('/tick')) return tickHandler(req);
  if (path.endsWith('/act')) return actHandler(req);
  if (path.endsWith('/signup')) return signupHandler(req);
  if (path.endsWith('/health')) { const { engine } = await mods(); return json({ ok: true, region: Deno.env.get('SB_REGION') || null, serverTick: typeof engine.serverTick === 'function' }); }
  return json({ error: 'not found' }, 404);
});
