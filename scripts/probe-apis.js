// 승인된 두 API가 실제로 어떤 주소·항목으로 응답하는지 확인하는 1회용 점검 스크립트
// 인증키는 출력에서 가려집니다. 실행: DATA_GO_KR_KEY=... node scripts/probe-apis.js
const KEY = process.env.DATA_GO_KR_KEY;
if (!KEY) { console.error("DATA_GO_KR_KEY 없음"); process.exit(1); }
const k = encodeURIComponent(KEY);
const hide = (s) => s.split(KEY).join("***").split(k).join("***");

const ym = (() => { const d = new Date(); d.setMonth(d.getMonth() - 2); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0"); })();
const tests = [
  ["관세청 base", `https://apis.data.go.kr/1220000/nitemtrade?serviceKey=${k}&strtYymm=${ym}&endYymm=${ym}&hsSgn=2106909099&cntyCd=US`],
  ["관세청 getNitemtradeList", `https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList?serviceKey=${k}&strtYymm=${ym}&endYymm=${ym}&hsSgn=2106909099&cntyCd=US`],
  ["관세청 국가코드 없이", `https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList?serviceKey=${k}&strtYymm=${ym}&endYymm=${ym}&hsSgn=2106909099`],
  ["식약처 base", `https://apis.data.go.kr/1471000/IprtFoodPrdtKoreanLabelingText?serviceKey=${k}&pageNo=1&numOfRows=2&type=json&irdntNm=${encodeURIComponent("유산균")}`],
  ["식약처 get..", `https://apis.data.go.kr/1471000/IprtFoodPrdtKoreanLabelingText/getIprtFoodPrdtKoreanLabelingText?serviceKey=${k}&pageNo=1&numOfRows=2&type=json&irdntNm=${encodeURIComponent("유산균")}`],
];
(async () => {
  for (const [name, url] of tests) {
    try {
      const r = await fetch(url); const t = await r.text();
      console.log(`\n===== ${name} → HTTP ${r.status}\n${hide(t).slice(0, 2500)}`);
    } catch (e) { console.log(`\n===== ${name} → 실패 ${e.message}`); }
  }
})();
