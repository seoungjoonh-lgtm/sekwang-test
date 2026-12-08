// 승인된 API 응답 항목 확인용 점검 스크립트 (인증키는 출력에서 가려짐)
const KEY = process.env.DATA_GO_KR_KEY;
if (!KEY) { console.error("DATA_GO_KR_KEY 없음"); process.exit(1); }
const k = encodeURIComponent(KEY);
const hide = (s) => s.split(KEY).join("***").split(k).join("***");
const F = "https://apis.data.go.kr/1471000/IprtFoodPrdtKoreanLabelingText/getIprtFoodPrdtKoreanLabelingText";
const e = encodeURIComponent;
const tests = [
  ["식약처 조건없음", `${F}?serviceKey=${k}&pageNo=1&numOfRows=2&type=json`],
  ["식약처 원재료=비타민", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1&type=json&irdntNm=${e("비타민")}`],
  ["식약처 제품명=유산균", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1&type=json&prductKoreanNm=${e("유산균")}`],
  ["관세청 1년 국가전체 건수", `https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList?serviceKey=${k}&strtYymm=202511&endYymm=202610&hsSgn=2106909099`],
];
(async () => {
  for (const [name, url] of tests) {
    try {
      const r = await fetch(url); const t = await r.text();
      const n = (t.match(/<item>/g) || []).length;
      console.log(`\n===== ${name} → HTTP ${r.status}${n ? " / item " + n + "개" : ""}\n${hide(t).slice(0, n ? 300 : 3000)}`);
    } catch (err) { console.log(`\n===== ${name} → 실패 ${err.message}`); }
  }
})();
