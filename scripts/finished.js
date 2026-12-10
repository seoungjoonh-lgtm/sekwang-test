/**
 * 완제품(소비자용 포장 제품) 판별: 수입이력 목록과 예상수입가 계산에서 빼기 위해 씀
 *
 * 원료는 보통 25KG·20KG 같은 대포장으로 들어오고, 완제품은 "60캡슐", "1000mg x 90정", "30포"처럼
 * 개수 단위 포장이거나 섭취방법이 "1회 2정"처럼 적혀 있다. 한글라벨 전문과 제품명으로 판단한다.
 *  - 내용량·중량이 1kg 이상 대포장이면 원료
 *  - 라벨에 개수 포장 표기(정·캡슐·포·환·스틱·병·tablets·capsules 등)나 "1회 N정" 섭취방법이 있으면 완제품
 *  - 라벨이 없으면 제품명에 "60캡슐", "90 TABLETS" 같은 표기가 있을 때만 완제품
 */
const U = "(?:회|베지캡슐|소프트젤|연질캡슐|경질캡슐|캡슐|정|포|환|스틱|앰플|병|구미|tablets?|tabs|capsules?|caps|vcaps|veg ?caps|softgels?|gummies|sachets?|sticks?|lozenges?)";
const SEP = "(?=$|[\\s,/)\\]（(.(+]|\\d)";
// 1,350mg x 90정 / 600mg X 120캡슐 / 20ml * 30병
const PACK1 = new RegExp("\\d[\\d,.]*\\s*(?:mg|g|ml|㎎|㎖|iu)\\s*[x×X*]\\s*\\d+\\s*(?:" + U + "|개\\s*\\))", "i");
// 내용량 줄의 "120캡슐", "3600환", "30포" (내용량 줄 또는 제품명 아랫줄)
const PACK2 = new RegExp("(?:^|[\\s(\\[:：])\\d[\\d,]*\\s*" + U + SEP, "im");
// 1회 2정 / 1일 1회, 1회 1캡슐
const DOSE = /1\s*회\s*\d+(?:\s*~\s*\d+)?\s*(?:정|캡슐|포|환|스틱|알|소프트젤|병|앰플|구미)/;
const BULK = /(?:내용량|중\s*량|용량|net\s*w(?:eigh)?t)[^:：\n]*[:：][^\n]*?(\d+(?:\.\d+)?)\s*(?:kgs?|킬로)/i;

function isFinished(name, nameEn, label, item) {
  const t = String(label || "");
  const bulk = t.match(BULK);
  if (bulk && parseFloat(bulk[1]) >= 1) return false;
  // 품목명이 "…복합영양소제품", "…기능성복합제품"이면 여러 원료를 배합한 완제품
  if (/복합영양소제품|기능성복합제품/.test(String(item || ""))) return true;
  if (t) {
    if (PACK1.test(t) || DOSE.test(t)) return true;
    // 개수 표기는 내용량 줄이나 라벨 앞부분(제품명 바로 아래)에서만 봄: 원재료명에 "정제수" 같은 단어가 많아서
    const amt = (t.match(/(?:내용량|중\s*량|용량)[^\n]*/) || [""])[0];
    const head = t.split("\n").slice(0, 6).join("\n");
    if (PACK2.test(amt) || PACK2.test(head)) return true;
  }
  return PACK1.test(name + " " + nameEn) || PACK2.test(String(name || "")) || PACK2.test(String(nameEn || ""));
}
module.exports = { isFinished };
