// 회의 백테스트용 과거 데이터 받기(바이비트 공개 API) → tests/bt_data/<SYM>.json
// 사용: node office_bt_fetch.mjs [일수=60]
import { writeFileSync, mkdirSync } from 'node:fs';

const DAYS = Number(process.argv[2]) || 60;
const SYMS = ['XAUUSDT', 'XAGUSDT', 'CLUSDT']; // 금·은·원유
const BASE = 'https://api.bybit.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, q) {
  const u = `${BASE}${path}?${new URLSearchParams(q)}`;
  for (let k = 0; k < 4; k++) {
    try {
      const r = await fetch(u);
      const j = await r.json();
      if (j.retCode === 0) return j.result;
      throw new Error(`${j.retCode} ${j.retMsg}`);
    } catch (e) { if (k === 3) throw e; await sleep(1000 * (k + 1)); }
  }
}

async function klines(sym, iv, start) {
  const ms = iv * 60e3;
  const out = new Map();
  let end = Date.now();
  while (end > start) {
    const r = await get('/v5/market/kline', { category: 'linear', symbol: sym, interval: String(iv), limit: '1000', end: String(end) });
    if (!r.list.length) break;
    for (const k of r.list) out.set(+k[0], { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], to: +k[6] });
    end = Math.min(...r.list.map((k) => +k[0])) - ms;
    await sleep(120);
  }
  const now = Date.now();
  return [...out.values()].filter((b) => b.t >= start - 300 * ms && b.t + ms <= now).sort((a, b) => a.t - b.t); // 닫힌 봉만
}

async function series(path, q, key, start, map) {
  const out = new Map();
  let end = Date.now();
  while (end > start) {
    const r = await get(path, { ...q, endTime: String(end) });
    const list = r.list || [];
    if (!list.length) break;
    for (const x of list) { const v = map(x); out.set(v.t, v); }
    const mn = Math.min(...list.map((x) => +x[key]));
    if (mn >= end) break;
    end = mn - 1;
    await sleep(120);
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

mkdirSync(new URL('./bt_data/', import.meta.url), { recursive: true });
const start = Date.now() - DAYS * 86400e3;
for (const sym of SYMS) {
  const k5 = await klines(sym, 5, start);
  const k15 = await klines(sym, 15, start);
  const k60 = await klines(sym, 60, start);
  const oi = await series('/v5/market/open-interest', { category: 'linear', symbol: sym, intervalTime: '1h', limit: '200' }, 'timestamp', start - 30 * 3600e3, (x) => ({ t: +x.timestamp, oi: +x.openInterest }));
  const ls = await series('/v5/market/account-ratio', { category: 'linear', symbol: sym, period: '1h', limit: '500' }, 'timestamp', start - 30 * 3600e3, (x) => ({ t: +x.timestamp, buy: +x.buyRatio, sell: +x.sellRatio }));
  const fr = await series('/v5/market/funding/history', { category: 'linear', symbol: sym, limit: '200' }, 'fundingRateTimestamp', start - 86400e3, (x) => ({ t: +x.fundingRateTimestamp, rate: +x.fundingRate }));
  writeFileSync(new URL(`./bt_data/${sym}.json`, import.meta.url), JSON.stringify({ sym, k5, k15, k60, oi, ls, fr }));
  console.log(sym, '5분', k5.length, '15분', k15.length, '1시간', k60.length, 'OI', oi.length, '롱숏', ls.length, '펀딩', fr.length);
}
