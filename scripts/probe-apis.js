// 데이터 규모 점검 (인증키는 출력에서 가려짐)
const KEY = process.env.DATA_GO_KR_KEY;
if (!KEY) { console.error("DATA_GO_KR_KEY 없음"); process.exit(1); }
const k = encodeURIComponent(KEY), e = encodeURIComponent;
const hide = (s) => s.split(KEY).join("***").split(k).join("***");
const F = "https://apis.data.go.kr/1471000/IprtFoodPrdtKoreanLabelingText/getIprtFoodPrdtKoreanLabelingText";
const d = (n) => { const x = new Date(Date.now() + 9 * 3600e3 - n * 864e5); return x.toISOString().slice(0, 10).replace(/-/g, ""); };
const tests = [];
for (const se of ["건강기능식품", "식품첨가물"]) {
  tests.push([se + " 전체", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1&type=json&dclPrductSeCdNm=${e(se)}`]);
  tests.push([se + " 최근30일", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1&type=json&dclPrductSeCdNm=${e(se)}&procsDtmStart=${d(30)}&procsDtmEnd=${d(0)}`]);
  tests.push([se + " 최근365일", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1&type=json&dclPrductSeCdNm=${e(se)}&procsDtmStart=${d(365)}&procsDtmEnd=${d(0)}`]);
  tests.push([se + " 어제~오늘 샘플3", `${F}?serviceKey=${k}&pageNo=1&numOfRows=3&type=json&dclPrductSeCdNm=${e(se)}&procsDtmStart=${d(3)}&procsDtmEnd=${d(0)}`]);
}
tests.push(["numOfRows=1000 허용?", `${F}?serviceKey=${k}&pageNo=1&numOfRows=1000&type=json&dclPrductSeCdNm=${e("식품첨가물")}&procsDtmStart=${d(30)}&procsDtmEnd=${d(0)}`]);
(async () => {
  for (const [name, url] of tests) {
    try {
      const t0 = Date.now(); const r = await fetch(url); const t = await r.text();
      let info = "";
      try { const j = JSON.parse(t); const b = j.body || {}; const it = b.items || [];
        info = `total=${b.totalCount} 받은=${it.length} 바이트=${t.length} ${Date.now() - t0}ms`;
        if (/샘플/.test(name)) info += "\n" + it.map(x => { const i = x.item; return [i.PROCS_DTM, i.BSN_OFC_NAME, i.PRDUCT_KOREAN_NM, i.ITM_NM, i.XPORT_NTNCD_NM, (i.KORLABEL || "").length + "자"].join(" | "); }).join("\n");
      } catch (_) { info = hide(t).slice(0, 500); }
      console.log(`===== ${name} → HTTP ${r.status} ${info}`);
    } catch (err) { console.log(`===== ${name} → 실패 ${err.message}`); }
  }
})();
