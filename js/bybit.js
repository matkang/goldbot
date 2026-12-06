// 바이비트 V5 연결 — REST(서명) + 공개 WS(시세·봉) + 개인 WS(포지션·주문·잔고 변화).
// 모든 주문은 USDT 무기한(category=linear), 단방향 모드(positionIdx 0) 기준.
import * as store from './store.js';

export const ENVS = {
  live: {
    name: '실전',
    rest: 'https://api.bybit.com',
    pub: 'wss://stream.bybit.com/v5/public/linear',
    priv: 'wss://stream.bybit.com/v5/private',
    data: 'https://api.bybit.com',
  },
  demo: {
    name: '데모(모의)',
    rest: 'https://api-demo.bybit.com',
    pub: 'wss://stream.bybit.com/v5/public/linear',
    priv: 'wss://stream-demo.bybit.com/v5/private',
    data: 'https://api.bybit.com',
  },
  testnet: {
    name: '테스트넷',
    rest: 'https://api-testnet.bybit.com',
    pub: 'wss://stream-testnet.bybit.com/v5/public/linear',
    priv: 'wss://stream-testnet.bybit.com/v5/private',
    data: 'https://api-testnet.bybit.com',
  },
};

const RECV = '10000';
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export class BybitError extends Error {
  constructor(code, msg, path) {
    super(`${msg} (${code})`);
    this.code = code;
    this.path = path;
  }
}

// 네트워크/CORS 실패를 사람이 읽을 말로
export function explain(e) {
  if (e instanceof BybitError) {
    const m = {
      10003: 'API 키가 틀렸어요',
      10004: '서명이 틀렸어요 — 비밀 키를 다시 확인하세요',
      10005: '키 권한이 부족해요 — 계약(Contract) 주문 권한을 켜주세요',
      10002: '기기 시간이 맞지 않아요',
      10010: '이 IP는 키에 허용되지 않았어요 — 키의 IP 제한을 풀어주세요',
      110007: '잔고가 부족해요',
      110017: '줄일 포지션이 없어요',
      110094: '주문 금액이 최소 금액보다 작아요',
      10001: '요청 값이 틀렸어요',
    }[e.code];
    return m ? `${m} (${e.code})` : e.message;
  }
  if (e && e.name === 'TypeError') return '바이비트에 연결하지 못했어요 (네트워크 또는 접속 차단)';
  if (e && e.name === 'TimeoutError') return '바이비트 응답이 늦어요';
  return String((e && e.message) || e);
}

let clockOffset = 0;
export const now = () => Date.now() + clockOffset;

async function syncClock(base) {
  try {
    const r = await fetch(`${base}/v5/market/time`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    const server = Number(j.time || (j.result && Math.floor(Number(j.result.timeNano) / 1e6)));
    if (server) clockOffset = server - Date.now();
  } catch { /* 시계 맞추기 실패는 무시 */ }
}

// 바이비트 '요청이 너무 많아요'(10006): 잠깐 쉬고 다시(조회만 · 최대 2번). 서버는 다른 서비스와 같은 주소를 나눠 써서 가끔 걸림
export const RATE_LIMIT = 10006;
export const rateWait = (n) => new Promise((r) => setTimeout(r, 700 * (n + 1) + Math.random() * 500));
async function publicGet(base, path, params = {}, tries = 0) {
  const qs = new URLSearchParams(params).toString();
  const r = await fetch(`${base}${path}${qs ? `?${qs}` : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  if (j.retCode === RATE_LIMIT && tries < 2) { await rateWait(tries); return publicGet(base, path, params, tries + 1); }
  if (j.retCode !== 0) throw new BybitError(j.retCode, j.retMsg, path);
  return j.result;
}

// ── 공개 시세 ────────────────────────────────────────────────
export function createMarket(envKey) {
  const env = ENVS[envKey] || ENVS.live;
  const base = env.data;
  const instCache = new Map();
  return {
    async klines(symbol, interval = '5', limit = 300) {
      const r = await publicGet(base, '/v5/market/kline', { category: 'linear', symbol, interval, limit: String(limit) });
      // 최신이 앞 → 오래된 순으로 뒤집기
      return r.list.map((k) => ({ t: Number(k[0]), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).reverse();
    },
    // 기간 지정(백테스트용) — 최대 1000개, 오래된 → 최신
    async klinesRange(symbol, interval, start, end, limit = 1000) {
      const r = await publicGet(base, '/v5/market/kline', { category: 'linear', symbol, interval, start: String(start), end: String(end), limit: String(limit) });
      return r.list.map((k) => ({ t: Number(k[0]), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).reverse();
    },
    // 펀딩비 기록 — endTime 이전 200개, 오래된 → 최신
    async fundingHistory(symbol, endTime) {
      const r = await publicGet(base, '/v5/market/funding/history', { category: 'linear', symbol, endTime: String(endTime), limit: '200' });
      return r.list.map((x) => ({ t: +x.fundingRateTimestamp, rate: +x.fundingRate })).reverse();
    },
    async openInterest(symbol) {
      const r = await publicGet(base, '/v5/market/open-interest', { category: 'linear', symbol, intervalTime: '1h', limit: '25' });
      return r.list.map((x) => ({ t: +x.timestamp, oi: +x.openInterest })).reverse();
    },
    async accountRatio(symbol) {
      const r = await publicGet(base, '/v5/market/account-ratio', { category: 'linear', symbol, period: '1h', limit: '24' });
      return r.list.map((x) => ({ t: +x.timestamp, buy: +x.buyRatio, sell: +x.sellRatio })).reverse();
    },
    async ticker(symbol) {
      const r = await publicGet(base, '/v5/market/tickers', { category: 'linear', symbol });
      return r.list[0];
    },
    async instrument(symbol) {
      if (instCache.has(symbol)) return instCache.get(symbol);
      const r = await publicGet(base, '/v5/market/instruments-info', { category: 'linear', symbol });
      const i = r.list[0];
      if (!i) throw new Error(`${symbol} 종목이 없어요`);
      const info = {
        symbol,
        tick: i.priceFilter.tickSize,
        step: i.lotSizeFilter.qtyStep,
        minQty: +i.lotSizeFilter.minOrderQty,
        maxQty: +(i.lotSizeFilter.maxMktOrderQty || i.lotSizeFilter.maxOrderQty),
        minNotional: +(i.lotSizeFilter.minNotionalValue || 5),
        maxLev: +i.leverageFilter.maxLeverage,
      };
      instCache.set(symbol, info);
      return info;
    },
  };
}

// 소수 자리 맞추기 (step 문자열 기준 내림)
export function floorStep(value, step) {
  const s = String(step);
  const dec = s.includes('.') ? s.split('.')[1].replace(/0+$/, '').length : 0;
  const n = Math.floor(value / Number(step) + 1e-9) * Number(step);
  return n.toFixed(dec);
}
export function roundStep(value, step) {
  const s = String(step);
  const dec = s.includes('.') ? s.split('.')[1].replace(/0+$/, '').length : 0;
  return (Math.round(value / Number(step)) * Number(step)).toFixed(dec);
}

// ── 키 ───────────────────────────────────────────────────────
async function importSecret(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
async function sign(key, text) {
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

export async function loadKey() {
  const k = await store.get('bybitKey');
  if (!k || !k.apiKey || !k.hmac) return null;
  return k;
}

// ── 개인(서명) 클라이언트 ─────────────────────────────────────
export function createClient(key) {
  const env = ENVS[key.env] || ENVS.live;
  const base = env.rest;
  let synced = false;

  async function call(method, path, params = {}, retry = true, tries = 0) {
    if (!synced) { await syncClock(base); synced = true; }
    const ts = String(now());
    let qs = '';
    let body = '';
    if (method === 'GET') qs = new URLSearchParams(params).toString();
    else body = JSON.stringify(params);
    const sig = await sign(key.hmac, ts + key.apiKey + RECV + (method === 'GET' ? qs : body));
    const headers = {
      'X-BAPI-API-KEY': key.apiKey,
      'X-BAPI-TIMESTAMP': ts,
      'X-BAPI-SIGN': sig,
      'X-BAPI-RECV-WINDOW': RECV,
    };
    if (method !== 'GET') headers['Content-Type'] = 'application/json';
    const r = await fetch(`${base}${path}${qs ? `?${qs}` : ''}`, {
      method, headers, body: method === 'GET' ? undefined : body, cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    const j = await r.json();
    if (j.retCode === 10002 && retry) { // 시계 어긋남 → 한 번 다시
      await syncClock(base);
      return call(method, path, params, false, tries);
    }
    if (j.retCode === RATE_LIMIT && method === 'GET' && tries < 2) { await rateWait(tries); return call(method, path, params, retry, tries + 1); } // 조회만 다시(주문은 다음 처리 때)
    if (j.retCode !== 0) throw new BybitError(j.retCode, j.retMsg, path);
    return j.result;
  }

  return {
    env: key.env,
    async keyInfo() { return call('GET', '/v5/user/query-api'); },
    async wallet() {
      const r = await call('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' });
      const a = r.list[0] || {};
      const usdt = (a.coin || []).find((c) => c.coin === 'USDT') || {};
      return {
        equity: +a.totalEquity || 0,
        available: +(a.totalAvailableBalance || usdt.availableToWithdraw || 0),
        upl: +(usdt.unrealisedPnl || 0),
        usdt: +(usdt.walletBalance || 0),
      };
    },
    async positions() {
      const r = await call('GET', '/v5/position/list', { category: 'linear', settleCoin: 'USDT' });
      return r.list.filter((p) => +p.size > 0).map(normPos);
    },
    async setLeverage(symbol, lev) {
      try {
        await call('POST', '/v5/position/set-leverage', { category: 'linear', symbol, buyLeverage: String(lev), sellLeverage: String(lev) });
      } catch (e) {
        if (e.code !== 110043) throw e; // 110043 = 이미 그 배율
      }
    },
    async setMarginMode(mode) { // 'ISOLATED_MARGIN' | 'REGULAR_MARGIN'(교차)
      try { await call('POST', '/v5/account/set-margin-mode', { setMarginMode: mode }); } catch (e) { if (e.code !== 3400045) throw e; }
    },
    async marketOrder({ symbol, side, qty, reduceOnly = false, tp, sl, linkId }) {
      const p = { category: 'linear', symbol, side, orderType: 'Market', qty: String(qty), positionIdx: 0, reduceOnly };
      if (linkId) p.orderLinkId = linkId;
      if (tp) { p.takeProfit = String(tp); p.tpTriggerBy = 'MarkPrice'; }
      if (sl) { p.stopLoss = String(sl); p.slTriggerBy = 'MarkPrice'; }
      if (tp || sl) p.tpslMode = 'Full';
      return call('POST', '/v5/order/create', p);
    },
    async setTpSl(symbol, { tp, sl }) {
      const p = { category: 'linear', symbol, tpslMode: 'Full', positionIdx: 0 };
      if (tp !== undefined) { p.takeProfit = String(tp || 0); p.tpTriggerBy = 'MarkPrice'; }
      if (sl !== undefined) { p.stopLoss = String(sl || 0); p.slTriggerBy = 'MarkPrice'; }
      try { return await call('POST', '/v5/position/trading-stop', p); } catch (e) {
        if (e.code === 34040) return null; // 바뀐 것 없음
        throw e;
      }
    },
    async closedPnlRange(startTime, endTime, cursor = '') {
      const r = await call('GET', '/v5/position/closed-pnl', { category: 'linear', startTime: String(startTime), endTime: String(endTime), limit: '100', ...(cursor ? { cursor } : {}) });
      return {
        cursor: r.nextPageCursor || '',
        list: r.list.map((x) => ({ symbol: x.symbol, side: x.side === 'Buy' ? 'short' : 'long', qty: +x.qty, entry: +x.avgEntryPrice, exit: +x.avgExitPrice, pnl: +x.closedPnl, lev: +x.leverage, at: +x.updatedTime })),
      };
    },
    async closedPnl(limit = 50) {
      const r = await call('GET', '/v5/position/closed-pnl', { category: 'linear', limit: String(Math.min(100, limit)) });
      return r.list.map((x) => ({
        symbol: x.symbol, side: x.side === 'Buy' ? 'short' : 'long', // 닫는 주문 방향의 반대가 포지션 방향
        qty: +x.qty, entry: +x.avgEntryPrice, exit: +x.avgExitPrice, pnl: +x.closedPnl, lev: +x.leverage, at: +x.updatedTime,
      }));
    },
  };
}

export function normPos(p) {
  return {
    symbol: p.symbol,
    side: p.side === 'Buy' ? 'long' : 'short',
    size: +p.size,
    avg: +p.avgPrice,
    lev: +p.leverage,
    mark: +p.markPrice,
    liq: +p.liqPrice || 0,
    tp: +p.takeProfit || 0,
    sl: +p.stopLoss || 0,
    upl: +p.unrealisedPnl || 0,
    im: +(p.positionIM || p.positionBalance || 0),
    value: +p.positionValue || 0,
    idx: +p.positionIdx || 0,
    openedAt: +p.createdTime || 0,
  };
}

// 키 연결: 비밀 키 → 꺼낼 수 없는 CryptoKey → 권한 확인 → 저장
export async function connectKey(apiKey, secret, envKey) {
  apiKey = apiKey.trim();
  secret = secret.trim();
  if (!/^[A-Za-z0-9]{10,40}$/.test(apiKey)) throw new Error('API 키 모양이 아니에요');
  if (!/^[A-Za-z0-9]{20,60}$/.test(secret)) throw new Error('비밀 키(Secret) 모양이 아니에요 — 시스템 생성(HMAC) 키만 됩니다');
  const hmac = await importSecret(secret);
  const key = { apiKey, env: envKey, hmac, at: Date.now() };
  const client = createClient(key);
  const info = await client.keyInfo();
  const perms = info.permissions || {};
  const contract = [...(perms.ContractTrade || []), ...(perms.Derivatives || [])];
  const wallet = perms.Wallet || [];
  if (String(info.readOnly) === '1') throw new Error('읽기 전용 키예요 — 읽기·쓰기 키로 만들어주세요');
  if (wallet.some((w) => /Withdraw/i.test(w))) throw new Error('출금 권한이 켜진 키는 받지 않아요 — 출금 권한을 끄고 다시 만들어주세요');
  if (!contract.length) throw new Error('계약(Contract) 거래 권한이 없는 키예요');
  key.perms = { contract, ips: info.ips || [], expires: info.expiredAt || null };
  await store.set('bybitKey', key);
  return key;
}

// 서버용: 저장해 둔 키로 바로 주문 클라이언트 만들기(권한 확인은 맡길 때 connectKey로 이미 함)
export async function keyFrom(apiKey, secret, envKey = 'live') {
  return { apiKey: apiKey.trim(), env: envKey, hmac: await importSecret(secret.trim()), at: Date.now() };
}

export async function disconnectKey() {
  await store.del('bybitKey');
}

// ── WebSocket (자동 재연결 + 핑) ─────────────────────────────
function socket(url, { onOpen, onMessage, onState }) {
  let ws = null;
  let alive = true;
  let ping = null;
  let wait = 1000;
  function connect() {
    if (!alive) return;
    onState && onState('connecting');
    try { ws = new WebSocket(url); } catch { retry(); return; }
    ws.onopen = () => {
      wait = 1000;
      onState && onState('open');
      ping = setInterval(() => { try { ws.send(JSON.stringify({ op: 'ping' })); } catch { /* 무시 */ } }, 20000);
      onOpen && onOpen(ws);
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      onMessage(m, ws);
    };
    ws.onclose = () => { clearInterval(ping); if (!alive) return; onState && onState('closed'); retry(); };
    ws.onerror = () => { try { ws.close(); } catch { /* 무시 */ } };
  }
  function retry() {
    if (!alive) return;
    setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30000);
  }
  connect();
  return {
    send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); },
    close() { alive = false; clearInterval(ping); try { ws && ws.close(); } catch { /* 무시 */ } },
    reconnect() { try { ws && ws.close(); } catch { /* 무시 */ } },
    get ready() { return !!ws && ws.readyState === 1; },
  };
}

// 공개: 종목별 5분봉·시세 구독
export function createPublicStream(envKey, { onKline, onTicker, onState }) {
  const env = ENVS[envKey] || ENVS.live;
  const subs = new Set();
  const s = socket(env.pub, {
    onState,
    onOpen: (ws) => { if (subs.size) ws.send(JSON.stringify({ op: 'subscribe', args: [...subs] })); },
    onMessage: (m) => {
      if (!m.topic) return;
      if (m.topic.startsWith('kline.')) {
        const sym = m.topic.split('.')[2];
        for (const k of m.data) onKline && onKline(sym, { t: +k.start, o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: +k.volume, closed: !!k.confirm });
      } else if (m.topic.startsWith('tickers.')) {
        onTicker && onTicker(m.data.symbol, m.data, m.type);
      }
    },
  });
  return {
    watch(symbols, interval = '5') {
      const want = new Set(symbols.flatMap((x) => [`kline.${interval}.${x}`, `tickers.${x}`]));
      const add = [...want].filter((t) => !subs.has(t));
      const drop = [...subs].filter((t) => !want.has(t));
      drop.forEach((t) => subs.delete(t));
      add.forEach((t) => subs.add(t));
      if (drop.length) s.send({ op: 'unsubscribe', args: drop });
      if (add.length) s.send({ op: 'subscribe', args: add });
    },
    close: () => s.close(),
  };
}

// 개인: 포지션·주문·체결·잔고 변화 알림 (자세한 값은 REST로 다시 읽는다)
export function createPrivateStream(key, { onEvent, onState }) {
  const env = ENVS[key.env] || ENVS.live;
  const s = socket(env.priv, {
    onState,
    onOpen: async (ws) => {
      const expires = now() + 10000;
      const sig = await sign(key.hmac, `GET/realtime${expires}`);
      ws.send(JSON.stringify({ op: 'auth', args: [key.apiKey, expires, sig] }));
    },
    onMessage: (m, ws) => {
      if (m.op === 'auth') {
        if (m.success) ws.send(JSON.stringify({ op: 'subscribe', args: ['position.linear', 'order.linear', 'execution.linear', 'wallet'] }));
        else onState && onState('auth_fail');
        return;
      }
      if (m.topic) onEvent && onEvent(m.topic, m.data);
    },
  });
  return { close: () => s.close() };
}
