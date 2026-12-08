/**
 * 수입식품정보마루(impfood.mfds.go.kr) 일반통계: 대표품목별 × 수출국별 수입중량(kg)·금액($)
 * - 건강기능식품(7), 식품첨가물(5)을 최근 12개월 월별로 받음 (월 1회 요청 × 12개월 × 2구분)
 * - 결과: data/impfood.json
 *   { updatedAt, from, to, items: { "품목명": { "국가": { kg, usd, kgUsd, m: { "YYYYMM": [kg, usd|null] } } } } }
 *   kgUsd = 금액이 공개된 중량만의 합 (kg당 단가 계산용)
 * 실행: node scripts/update-impfood.js   (xlsx 패키지 필요: npm i xlsx@0.18.5 --no-save)
 */
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");

const BASE = "https://impfood.mfds.go.kr/CFDDD01F01";
const OUT = path.join(__dirname, "..", "data", "impfood.json");
const SE = { "7": "건강기능식품", "5": "식품첨가물" };
const MONTHS = Math.max(1, Math.min(24, parseInt(process.env.IMPFOOD_MONTHS || "12", 10) || 12));
const UA = "Mozilla/5.0 (compatible; import-stats-collector)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, "0");
let cookie = "";

async function session() {
  const r = await fetch(BASE, { headers: { "User-Agent": UA } });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
  cookie = sc.filter(Boolean).map((c) => c.split(";")[0]).join("; ");
  await r.arrayBuffer();
}
async function excel(params, tries) {
  tries = tries || 3;
  for (let i = 1; ; i++) {
    try {
      const qs = new URLSearchParams(params).toString();
      const r = await fetch(BASE + "/getExcelFile?" + qs, { headers: { "User-Agent": UA, Cookie: cookie } });
      const buf = Buffer.from(await r.arrayBuffer());
      if (!r.ok || buf.length < 100 || buf[0] !== 0x50) throw new Error("HTTP " + r.status + " / " + buf.length + "B");
      return XLSX.utils.sheet_to_json(XLSX.read(buf, { type: "buffer" }).Sheets[XLSX.read(buf, { type: "buffer" }).SheetNames[0]], { header: 1, defval: "" });
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(2000 * i); await session();
    }
  }
}
const num = (v) => { const s = String(v).replace(/,/g, "").trim(); if (!s || s === "-") return null; const n = Number(s); return isFinite(n) ? n : null; };

(async function main() {
  await session();
  const now = new Date(Date.now() + 9 * 3600e3);
  const months = [];
  for (let k = 1; k <= MONTHS; k++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)); months.push([d.getUTCFullYear(), d.getUTCMonth() + 1]); }
  // 이번 달(진행 중)도 포함
  months.unshift([now.getUTCFullYear(), now.getUTCMonth() + 1]);
  const items = {};
  let ok = 0, fail = 0;
  for (const [y, m] of months) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), ym = y + pad(m);
    for (const se of Object.keys(SE)) {
      try {
        const rows = await excel({
          statsTypeF: "on", statsTypeG: "on", srchPrductSeCd: se, srchImpPrposCd: "", srchMnfNtncd: "", srchXportNtncd: "",
          srchRpsntItmCd: "", srchRpsntItmNm: "", srchStrtDate: `${y}-${pad(m)}-01`, srchEndDate: `${y}-${pad(m)}-${pad(last)}`,
          srchKg: "on", hidSrchTon: "N", hidSrchKg: "Y", page: "1"
        });
        const head = rows[0] || [];
        const iC = head.indexOf("수출국별"), iI = head.indexOf("대표품목별"), iK = head.findIndex((h) => /총 중량/.test(h)), iU = head.findIndex((h) => /총 금액/.test(h));
        if (iC < 0 || iI < 0 || iK < 0 || iU < 0) throw new Error("열 이름이 바뀜: " + JSON.stringify(head));
        let n = 0;
        for (const r of rows.slice(1)) {
          const cn = String(r[iC]).trim(), it = String(r[iI]).trim(), kg = num(r[iK]), usd = num(r[iU]);
          if (!cn || !it || !kg) continue;
          const c = ((items[it] = items[it] || {})[cn] = items[it][cn] || { kg: 0, usd: 0, kgUsd: 0, m: {}, se: SE[se] });
          c.kg += kg; if (usd != null) { c.usd += usd; c.kgUsd += kg; }
          const mm = (c.m[ym] = c.m[ym] || [0, null]); mm[0] += kg; if (usd != null) mm[1] = (mm[1] || 0) + usd;
          n++;
        }
        ok++; console.log(`  ${ym} ${SE[se]}: ${n}행`);
      } catch (e) { fail++; console.error(`  실패 ${ym} ${SE[se]}: ${e.message}`); }
      await sleep(800);
    }
  }
  if (!ok) { console.error("수입식품정보마루에서 하나도 받지 못했습니다"); process.exit(1); }
  // 합계는 전체 기간을 한 번에 조회한 값으로 덮어씀 (월별로 나누면 금액이 가려지는 달이 많아짐)
  const fy = months[months.length - 1], ly = months[0], lastD = new Date(Date.UTC(ly[0], ly[1], 0)).getUTCDate();
  for (const se of Object.keys(SE)) {
    try {
      const rows = await excel({
        statsTypeF: "on", statsTypeG: "on", srchPrductSeCd: se, srchImpPrposCd: "", srchMnfNtncd: "", srchXportNtncd: "",
        srchRpsntItmCd: "", srchRpsntItmNm: "", srchStrtDate: `${fy[0]}-${pad(fy[1])}-01`, srchEndDate: `${ly[0]}-${pad(ly[1])}-${pad(lastD)}`,
        srchKg: "on", hidSrchTon: "N", hidSrchKg: "Y", page: "1"
      });
      const head = rows[0] || [];
      const iC = head.indexOf("수출국별"), iI = head.indexOf("대표품목별"), iK = head.findIndex((h) => /총 중량/.test(h)), iU = head.findIndex((h) => /총 금액/.test(h));
      const seen = new Set(); let n = 0;
      for (const r of rows.slice(1)) {
        const cn = String(r[iC]).trim(), it = String(r[iI]).trim(), kg = num(r[iK]), usd = num(r[iU]);
        if (!cn || !it || !kg) continue;
        const c = ((items[it] = items[it] || {})[cn] = items[it][cn] || { kg: 0, usd: 0, kgUsd: 0, m: {}, se: SE[se] });
        const key = it + "|" + cn;
        if (!seen.has(key)) { seen.add(key); c.kg = 0; c.usd = 0; c.kgUsd = 0; }
        c.kg += kg; if (usd != null) { c.usd += usd; c.kgUsd += kg; }
        n++;
      }
      console.log(`  전체기간 ${SE[se]}: ${n}행`);
    } catch (e) { console.error(`  전체기간 실패 ${SE[se]}: ${e.message} (월별 합계를 씁니다)`); }
    await sleep(800);
  }
  for (const it of Object.keys(items)) for (const cn of Object.keys(items[it])) {
    const c = items[it][cn]; c.kg = Math.round(c.kg * 10) / 10; c.usd = Math.round(c.usd); c.kgUsd = Math.round(c.kgUsd * 10) / 10;
  }
  const out = { updatedAt: new Date().toISOString(), from: months[months.length - 1][0] + pad(months[months.length - 1][1]), to: months[0][0] + pad(months[0][1]), failed: fail, items };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`완료: 품목 ${Object.keys(items).length}개, 성공 ${ok} / 실패 ${fail}`);
})();
