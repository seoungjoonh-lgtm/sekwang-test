/**
 * 수입식품 수입신고 데이터 + 예상수입가 매일 갱신 스크립트 (GitHub Actions에서 실행)
 *
 * 1) 식약처_수입식품 수입신고별 한글표시사항 API에서 건강기능식품·식품첨가물을 월 단위로 받음
 *    - 기본: 이번 달 + 지난달 (MONTHS 환경변수로 더 길게: 최초 1회 13)
 *    - data/mfds/list-YYYY-MM.json   목록 (화면 표 표시용)
 *    - data/mfds/label/YYYYMMDD.json 한글라벨 전문 (행 클릭 시 불러옴)
 * 2) 품목명으로 HS 6단위 추정(scripts/hs-rules.json) → 관세청_품목별 국가별 수출입실적 API로
 *    최근 12개월 국가별 수입중량·금액 집계 → data/trade.json
 * 3) USD→EUR 환율 → data/mfds/index.json
 *
 * 인증키: 환경변수 DATA_GO_KR_KEY (저장소 비밀값)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const KEY = process.env.DATA_GO_KR_KEY;
const RECHECK_ONLY = process.argv.includes("--recheck"); // 받기 없이 저장된 목록의 HS·완제품 표시만 다시 계산
if (!KEY && !RECHECK_ONLY) { console.error("DATA_GO_KR_KEY 환경변수가 없습니다"); process.exit(1); }
const MONTHS = Math.max(1, Math.min(36, parseInt(process.env.MONTHS || "2", 10) || 2));

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "data");
const MFDS = path.join(DATA, "mfds");
const LABEL = path.join(MFDS, "label");
const FOOD_API = "https://apis.data.go.kr/1471000/IprtFoodPrdtKoreanLabelingText/getIprtFoodPrdtKoreanLabelingText";
const TRADE_API = "https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList";
const SE = ["건강기능식품", "식품첨가물"];
const { isFinished } = require("./finished");
const RULES = JSON.parse(fs.readFileSync(path.join(__dirname, "hs-rules.json"), "utf8")).rules;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kst = (offsetDays) => new Date(Date.now() + 9 * 3600e3 - (offsetDays || 0) * 864e5);
const pad = (n) => String(n).padStart(2, "0");

async function get(url, tries) {
  tries = tries || 4;
  for (let i = 1; ; i++) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
      const r = await fetch(url, { signal: ctl.signal }); clearTimeout(t);
      const txt = await r.text();
      if (!r.ok) throw new Error("HTTP " + r.status + " " + txt.slice(0, 200));
      return txt;
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1500 * i);
    }
  }
}
function writeIfChanged(file, obj) {
  const s = JSON.stringify(obj);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === s) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, s);
  return true;
}
function hsOf(se, itm) {
  itm = String(itm || "");
  for (const r of RULES) {
    if (r.se && r.se !== se) continue;
    if (r.kw.some((k) => itm.indexOf(k) >= 0)) return r.hs;
  }
  return "";
}
const clean = (v) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());

/* ---------- 1) 식약처 수입신고 ---------- */
async function fetchFoodPage(se, start, end, pageNo, rows) {
  const url = FOOD_API + "?serviceKey=" + encodeURIComponent(KEY) + "&type=json&pageNo=" + pageNo + "&numOfRows=" + rows +
    "&dclPrductSeCdNm=" + encodeURIComponent(se) + "&procsDtmStart=" + start + "&procsDtmEnd=" + end;
  const j = JSON.parse(await get(url));
  if (j.header && j.header.resultCode !== "00") throw new Error("API " + j.header.resultCode + " " + j.header.resultMsg);
  const b = j.body || {};
  return { total: +b.totalCount || 0, items: (b.items || []).map((x) => x.item || x) };
}
async function fetchFoodMonth(ym) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = `${y}${pad(m)}01`, end = `${y}${pad(m)}${pad(last)}`;
  const out = [];
  for (const se of SE) {
    const ROWS = 100;
    const first = await fetchFoodPage(se, start, end, 1, ROWS);
    let items = first.items.slice();
    const pages = Math.ceil(first.total / ROWS);
    for (let p = 2; p <= pages; p += 3) {
      const batch = [];
      for (let q = p; q < p + 3 && q <= pages; q++) batch.push(fetchFoodPage(se, start, end, q, ROWS));
      for (const r of await Promise.all(batch)) items = items.concat(r.items);
      await sleep(200);
    }
    console.log(`  ${ym} ${se}: 전체 ${first.total}건, 받은 ${items.length}건`);
    if (items.length < first.total * 0.95) throw new Error(`${ym} ${se} 일부만 받음 (${items.length}/${first.total})`);
    items.forEach((i) => out.push({ se, i }));
  }
  return out;
}
function toRows(raw) {
  const seen = new Set(), rows = [], labels = {};
  for (const { se, i } of raw) {
    const rec = [se, clean(i.PROCS_DTM), clean(i.BSN_OFC_NAME), clean(i.PRDUCT_KOREAN_NM), clean(i.PRDUCT_NM),
      clean(i.ITM_NM), clean(i.OVSMNFST_NM), clean(i.XPORT_NTNCD_NM), clean(i.MNF_NTNCD_NM)];
    const label = i.KORLABEL == null ? "" : String(i.KORLABEL).replace(/\r\n?/g, "\n").trim();
    const id = crypto.createHash("sha1").update(rec.join("|") + "|" + label).digest("hex").slice(0, 12);
    if (seen.has(id)) continue; seen.add(id);
    // 행: [id, 구분(0 건기식/1 첨가물), 처리일자, 수입업체, 제품명, 제품명영문, 품목, 제조업소, 수출국, 제조국, HS6, 라벨유무, 완제품(1)]
    rows.push([id, se === SE[0] ? 0 : 1, rec[1], rec[2], rec[3], rec[4], rec[5], rec[6], rec[7], rec[8], hsOf(se, rec[5]), label ? 1 : 0, isFinished(rec[3], rec[4], label, rec[5]) ? 1 : 0]);
    if (label) { (labels[rec[1]] = labels[rec[1]] || {})[id] = label; }
  }
  rows.sort((a, b) => (a[2] < b[2] ? 1 : a[2] > b[2] ? -1 : 0));
  return { rows, labels };
}

function recheckLists() {
  const listFiles = fs.readdirSync(MFDS).filter((f) => /^list-\d{4}-\d{2}\.json$/.test(f)).sort().reverse();
  const hsSet = new Set(), counts = {};
  let changed = 0;
  for (const f of listFiles) {
    const rows = JSON.parse(fs.readFileSync(path.join(MFDS, f), "utf8"));
    const labels = {};
    rows.forEach((r) => {
      r[10] = hsOf(SE[r[1]], r[6]); if (r[10]) hsSet.add(r[10]);
      let lab = "";
      if (r[11]) {
        if (!(r[2] in labels)) { const lf = path.join(LABEL, r[2] + ".json"); labels[r[2]] = fs.existsSync(lf) ? JSON.parse(fs.readFileSync(lf, "utf8")) : {}; }
        lab = labels[r[2]][r[0]] || "";
      }
      r[12] = isFinished(r[4], r[5], lab, r[6]) ? 1 : 0;
    });
    if (writeIfChanged(path.join(MFDS, f), rows)) changed++;
    counts[f.slice(5, 12)] = rows.length;
  }
  return { listFiles, hsSet, counts, changed };
}

/* ---------- 2) 관세청 HS별 국가별 수입 ---------- */
async function fetchTrade(hs6, strt, end) {
  const url = TRADE_API + "?serviceKey=" + encodeURIComponent(KEY) + "&strtYymm=" + strt + "&endYymm=" + end + "&hsSgn=" + hs6;
  const xml = await get(url);
  const code = (xml.match(/<resultCode>(.*?)<\/resultCode>/) || [])[1];
  if (code && code !== "00") throw new Error("관세청 API " + code);
  const tag = (s, n) => ((s.match(new RegExp("<" + n + ">([\\s\\S]*?)</" + n + ">")) || [])[1] || "").trim();
  const agg = { kg: 0, usd: 0, by: {}, months: {}, h10: {} };
  for (const it of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const year = tag(it, "year"), hs = tag(it, "hsCd"), cn = tag(it, "statCdCntnKor1");
    if (year === "총계" || hs === "-" || !cn || cn === "-") continue;
    if (hs.replace(/\D/g, "").slice(0, 6) !== hs6) continue;
    const kg = +tag(it, "impWgt") || 0, usd = +tag(it, "impDlr") || 0;
    if (!kg && !usd) continue;
    agg.kg += kg; agg.usd += usd;
    const ym0 = year.replace(".", "");
    const c = (agg.by[cn] = agg.by[cn] || { kg: 0, usd: 0, m: {} }); c.kg += kg; c.usd += usd;
    const cm = (c.m[ym0] = c.m[ym0] || [0, 0]); cm[0] += kg; cm[1] += usd;   // 국가별 월별 [kg, usd]
    const h10 = hs.replace(/\D/g, ""), hh = (agg.h10[h10] = agg.h10[h10] || { name: tag(it, "statKor"), by: {} });   // HSK 10단위 국가별 [kg, usd]
    const hc = (hh.by[cn] = hh.by[cn] || [0, 0]); hc[0] += kg; hc[1] += usd;
    const ym = year.replace(".", ""), mo = (agg.months[ym] = agg.months[ym] || { kg: 0, usd: 0 }); mo.kg += kg; mo.usd += usd;
  }
  return agg;
}

async function fx() {
  for (const u of ["https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,KRW", "https://api.frankfurter.app/latest?from=USD&to=EUR,KRW"]) {
    try { const j = JSON.parse(await get(u, 2)); if (j.rates && j.rates.EUR) return { date: j.date, EUR: j.rates.EUR, KRW: j.rates.KRW || null }; } catch (e) {}
  }
  return null;
}

(async function main() {
  fs.mkdirSync(LABEL, { recursive: true });
  if (RECHECK_ONLY) { const re = recheckLists(); console.log("다시 계산: 바뀐 목록 파일 " + re.changed + "개"); return; }
  const today = kst();
  const months = [];
  for (let k = 0; k < MONTHS; k++) { const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - k, 1)); months.push(d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1)); }
  console.log("식약처 수입신고 갱신:", months.join(", "));
  let changed = 0, failed = [];
  for (const ym of months) {
    try {
      const { rows, labels } = toRows(await fetchFoodMonth(ym));
      if (writeIfChanged(path.join(MFDS, "list-" + ym + ".json"), rows)) changed++;
      for (const day of Object.keys(labels)) if (writeIfChanged(path.join(LABEL, day + ".json"), labels[day])) changed++;
    } catch (e) { console.error("  실패", ym, e.message); failed.push(ym); }
  }

  // 저장된 모든 월의 목록에서 HS코드·완제품 여부 다시 계산 (규칙이 바뀌었을 수 있으니)
  const re = recheckLists();
  const listFiles = re.listFiles, hsSet = re.hsSet, counts = re.counts;
  changed += re.changed;

  // 관세청: 최근 12개월 (전월까지, 15일 이전이면 전전월까지)
  const endD = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (today.getUTCDate() >= 16 ? 1 : 2), 1));
  const strD = new Date(Date.UTC(endD.getUTCFullYear(), endD.getUTCMonth() - 11, 1));
  const yymm = (d) => d.getUTCFullYear() + pad(d.getUTCMonth() + 1);
  const trade = { updatedAt: today.toISOString().slice(0, 10), from: yymm(strD), to: yymm(endD), hs: {} };
  const ruleName = {}; RULES.forEach((r) => { if (!ruleName[r.hs]) ruleName[r.hs] = r.name; });
  for (const hs of Array.from(hsSet).sort()) {
    try {
      const a = await fetchTrade(hs, trade.from, trade.to);
      trade.hs[hs] = { name: ruleName[hs] || "", kg: a.kg, usd: a.usd, by: a.by, months: a.months, h10: a.h10 };
      console.log(`  관세청 HS ${hs}: ${Object.keys(a.by).length}개국, ${Math.round(a.kg)}kg, $${Math.round(a.usd)}`);
    } catch (e) { console.error("  관세청 실패", hs, e.message); }
    await sleep(300);
  }
  if (Object.keys(trade.hs).length && writeIfChanged(path.join(DATA, "trade.json"), trade)) changed++;

  const rate = await fx();
  const idx = { updatedAt: new Date().toISOString(), months: listFiles.map((f) => f.slice(5, 12)), counts, fx: rate, failed };
  const old = fs.existsSync(path.join(MFDS, "index.json")) ? JSON.parse(fs.readFileSync(path.join(MFDS, "index.json"), "utf8")) : null;
  fs.writeFileSync(path.join(MFDS, "index.json"), JSON.stringify(idx));
  console.log(`완료: 바뀐 파일 ${changed}개${failed.length ? ", 실패한 달 " + failed.join(",") : ""}${old ? "" : " (최초)"}`);
  if (failed.length === months.length) process.exit(1);
})();
