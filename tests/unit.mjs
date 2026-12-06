import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)
const B = new URL('../js/', import.meta.url).href;
const ind = await import(B + 'ind.js');
const st = await import(B + 'strategy.js');
const { floorStep, roundStep } = await import(B + 'bybit.js');

// RSI 알려진 값 (Wilder): 상승만 → 100
assert.equal(ind.rsi([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16], 14)[15], 100);
const bb = ind.bb([1,2,3,4,5], 5, 2); assert.ok(Math.abs(bb.mid[4]-3)<1e-9 && Math.abs(bb.up[4]-(3+2*Math.sqrt(2)))<1e-9);
assert.ok(Math.abs(ind.ema([1,2,3,4,5,6],3)[5]-5)<1e-9);

// 신호: 하락 후 반등 → 롱
const bars=[]; let p=100;
for(let i=0;i<120;i++){ p+= Math.sin(i/3)*0.3; bars.push({t:i*3e5,o:p,h:p+0.2,l:p-0.2,c:p}); }
for(let i=0;i<14;i++){ const o=p; p-=1.2; bars.push({t:(120+i)*3e5,o,h:o+0.1,l:p-0.5,c:p}); }
let a; const o=p; p+=6; bars.push({t:134*3e5,o,h:p+0.1,l:o-0.1,c:p});
a = st.analyze(bars);
console.log('rsi', a.rsi.toFixed(1), 'signal', a.signal);
assert.equal(a.signal && a.signal.side, 'long');

// 날씨
assert.ok(['clear','cloudy','storm'].includes(a.weather.tier));

// 익절가·손절가
assert.ok(Math.abs(st.tpPrice(100,'long',20,10)-100.5)<1e-9);
assert.ok(Math.abs(st.tpPrice(100,'short',10,10)-99)<1e-9);
assert.equal(st.autoSlPrice(100, 90, 90), 91);

// 진입 크기
const inst={step:'0.001',minQty:0.001,minNotional:5,maxQty:100,maxLev:100,tick:'0.1'};
const e=st.entryPlan({available:1000,price:50000,lev:20,pct:10,inst});
assert.equal(e.margin,100); assert.ok(Math.abs(e.qty-0.04)<1e-12); assert.equal(e.tooSmall,false);
assert.equal(st.entryPlan({available:3,price:50000,lev:20,pct:10,inst}).tooSmall,true);

// 추가 진입 판단
const cfg=st.DEFAULTS.auto;
const pos={side:'long',im:100,upl:-30};
assert.equal(st.dcaDue(pos,1,{rsi:50,price:1,bb25Lo:0,bb25Up:2},cfg),null);
assert.equal(st.dcaDue(pos,1,{rsi:30,price:1,bb25Lo:0,bb25Up:2},cfg).stage,2);
assert.equal(st.dcaDue({...pos,upl:-45},1,{rsi:50},cfg).stage,2); // 강제
assert.equal(st.dcaDue({...pos,upl:-45},2,{rsi:50,price:1,bb25Lo:0.5,bb25Up:2},cfg),null);
assert.equal(st.dcaDue({...pos,upl:-45},2,{rsi:50,price:0.4,bb25Lo:0.5,bb25Up:2},cfg).stage,3);
assert.equal(st.dcaDue({...pos,upl:-90},4,{rsi:10},cfg),null);

// 소수 자리
assert.equal(floorStep(0.04567,'0.001'),'0.045'); assert.equal(roundStep(65432.17,'0.1'),'65432.2'); assert.equal(floorStep(123.9,'1'),'123');
assert.equal(roundStep(0.123456,'0.00010'),'0.1235');

// 서명: 웹크립토 HMAC == node HMAC
const secret='XXXXXXXXXXabcdefghijklmnop12345';
const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
const msg='1658384314791XXXXXXXXXX5000category=option&symbol=BTC-29JUL22-25000-C';
const sig=[...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(msg)))].map(b=>b.toString(16).padStart(2,'0')).join('');
assert.equal(sig, createHmac('sha256',secret).update(msg).digest('hex'));
console.log('all unit tests passed');
