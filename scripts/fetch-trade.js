/**
 * 원료 수입 시세 수집 스크립트
 * - 사용 API: 관세청_품목별 국가별 수출입실적 (공공데이터포털)
 *   http://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList
 * - 목적: 사내 원료 관리 웹페이지에서 원료별 HS코드 기준
 *         월별·국가별 수입 중량(kg)과 수입금액(USD)을 조회하여 kg당 단가 추이를 확인
 * - 실행: GitHub Actions에서 월 1회(매월 16일) 자동 실행
 *         node scripts/fetch-trade.js
 * - 인증키: 환경변수 DATA_GO_KR_KEY (저장소 비밀값에 보관, 코드에 포함하지 않음)
 * - 입력: data/hs-codes.json  예) ["2106909099","1702901000"]
 * - 출력: data/trade.json  (웹페이지가 읽어서 표시, 외부 재배포 없음)
 */
const fs = require("fs");
const path = require("path");

const KEY = process.env.DATA_GO_KR_KEY;
if (!KEY) { console.error("DATA_GO_KR_KEY 환경변수가 없습니다"); process.exit(1); }

const ROOT = path.join(__dirname, "..");
const HS_FILE = path.join(ROOT, "data", "hs-codes.json");
const OUT_FILE = path.join(ROOT, "data", "trade.json");
const ENDPOINT = "http://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList";
const MONTHS = 24; // 최근 24개월

function yymm(d) { return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0"); }
function range() {
  const end = new Date(); end.setDate(1); end.setMonth(end.getMonth() - 1);   // 전월까지
  const start = new Date(end); start.setMonth(start.getMonth() - (MONTHS - 1));
  return { strt: yymm(start), end: yymm(end) };
}
// API는 한 번에 최대 1년 조회 → 12개월씩 나눠 요청
function chunks(strt, end) {
  const out = []; let y = +strt.slice(0, 4), m = +strt.slice(4);
  while (true) {
    const s = String(y) + String(m).padStart(2, "0");
    let ey = y, em = m + 11; if (em > 12) { ey++; em -= 12; }
    let e = String(ey) + String(em).padStart(2, "0"); if (e > end) e = end;
    out.push([s, e]); if (e === end) break;
    m = em + 1; y = ey; if (m > 12) { m = 1; y++; }
  }
  return out;
}
function tag(xml, name) { const m = xml.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">")); return m ? m[1].trim() : ""; }
function items(xml) { return (xml.match(/<item>[\s\S]*?<\/item>/g) || []); }

async function fetchHs(hs, strt, end) {
  const url = ENDPOINT + "?serviceKey=" + encodeURIComponent(KEY) +
    "&strtYymm=" + strt + "&endYymm=" + end + "&hsSgn=" + encodeURIComponent(hs);
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const xml = await res.text();
  const code = tag(xml, "resultCode");
  if (code && code !== "00") throw new Error("API 오류 " + code + " " + tag(xml, "resultMsg"));
  return items(xml).map(function (it) {
    const wgt = Number(tag(it, "impWgt")) || 0, usd = Number(tag(it, "impDlr")) || 0;
    return {
      ym: tag(it, "year").replace(".", ""),        // 년월
      country: tag(it, "statCdCntnKor1"),           // 국가명
      countryCd: tag(it, "statCd"),                 // 국가코드
      hs: tag(it, "hsCd") || hs,                    // HS부호
      name: tag(it, "statKor"),                     // 품목명
      kg: wgt,                                      // 수입중량(kg)
      usd: usd,                                     // 수입금액(USD, 과세가격)
      usdPerKg: wgt > 0 ? Math.round((usd / wgt) * 1000) / 1000 : null
    };
  }).filter(function (r) { return r.kg > 0 || r.usd > 0; });
}

(async function main() {
  const hsList = JSON.parse(fs.readFileSync(HS_FILE, "utf8"));
  const { strt, end } = range();
  const result = { updatedAt: new Date().toISOString().slice(0, 10), from: strt, to: end, data: {} };
  for (const hs of hsList) {
    const rows = [];
    for (const [s, e] of chunks(strt, end)) {
      try { rows.push(...await fetchHs(hs, s, e)); }
      catch (err) { console.error(hs, s, e, err.message); }
      await new Promise(function (r) { setTimeout(r, 300); }); // 호출 간격
    }
    result.data[hs] = rows;
    console.log(hs + ": " + rows.length + "건");
  }
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(result));
  console.log("저장 완료: " + OUT_FILE);
})();
