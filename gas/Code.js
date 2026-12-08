/**
 * 원료 수입관리 — Google Apps Script 서버
 * 데이터: 이 스크립트가 붙어 있는 Google 스프레드시트 (컬렉션마다 시트 1개, 1행 = 문서 1건)
 * 서류: Google Drive "원료 수입관리 서류" 폴더 (컬렉션 / 원료·건 이름별 하위 폴더)
 */
var COLS = ["materials", "imports", "orders", "lots", "quotes", "customers", "meta"];
var SHEET_NAMES = { materials: "원료", imports: "수입진행", orders: "국내주문", lots: "재고LOT", quotes: "견적서", customers: "거래처", meta: "설정" };
var DOCS_FOLDER_NAME = "원료 수입관리 서류";
// 시트에서 앞쪽에 보이게 할 열 순서 (나머지는 뒤에 자동 추가)
var LEAD = {
  materials: ["id", "name", "type", "maker", "makerCountry", "origin", "supplier", "pack", "cur", "cost", "sell", "features", "docs", "createdAt", "updatedAt"],
  imports: ["id", "stage", "status", "material", "supplier", "qty", "qunit", "price", "cur", "incoterms", "hs", "po", "poDate", "orderDate", "eta", "awb", "docs", "createdAt", "updatedAt"],
  orders: ["id", "type", "status", "customer", "dueDate", "lines", "docs", "createdAt", "updatedAt"],
  lots: ["id", "material", "lotNo", "inQty", "unit", "inDate", "expDate", "docs", "createdAt", "updatedAt"],
  quotes: ["id", "no", "date", "customerName", "items", "supply", "vatAmount", "total", "createdAt", "updatedAt"],
  customers: ["id", "name", "contacts", "createdAt", "updatedAt"],
  meta: ["id"]
};

function doGet() {
  return HtmlService.createHtmlOutputFromFile("Index")
    .setTitle("원료 수입관리")
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}

/* ---------- 시트 입출력 ---------- */
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(col) {
  if (COLS.indexOf(col) < 0) throw new Error("알 수 없는 컬렉션: " + col);
  var ss = ss_(), name = SHEET_NAMES[col], sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    var lead = LEAD[col] || ["id"];
    sh.getRange(1, 1, sh.getMaxRows(), Math.max(sh.getMaxColumns(), lead.length)).setNumberFormat("@");
    sh.getRange(1, 1, 1, lead.length).setValues([lead]).setFontWeight("bold").setBackground("#eef2f7");
    sh.setFrozenRows(1);
    var def = ss.getSheetByName("Sheet1") || ss.getSheetByName("시트1");
    if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  }
  return sh;
}
function headers_(sh) {
  var lc = sh.getLastColumn();
  return lc ? sh.getRange(1, 1, 1, lc).getValues()[0].map(String) : [];
}
function toCell_(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return v;
}
function fromCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  if (typeof v === "string" && v.length > 1 && (v[0] === "[" || v[0] === "{")) {
    try { return JSON.parse(v); } catch (e) { return v; }
  }
  return v;
}
function readCol_(col) {
  var sh = sheet_(col), lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 2) return [];
  var vals = sh.getRange(1, 1, lr, lc).getValues(), h = vals[0].map(String), out = [];
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r], id = String(row[0] || "");
    if (!id) continue;
    var d = { id: id };
    for (var c = 1; c < h.length; c++) {
      if (!h[c] || row[c] === "" || row[c] === null) continue;
      d[h[c]] = fromCell_(row[c]);
    }
    out.push(d);
  }
  return out;
}
function bump_() {
  var rev = String(Date.now());
  PropertiesService.getScriptProperties().setProperty("rev", rev);
  return rev;
}
function rev_() { return PropertiesService.getScriptProperties().getProperty("rev") || "0"; }

/** 시트를 직접 고쳐도 앱이 새로고침하도록 */
function onEdit() { bump_(); }

/* ---------- 클라이언트에서 부르는 함수 ---------- */
function getRev() { return rev_(); }

function getAll() {
  var props = PropertiesService.getScriptProperties();
  if (typeof SEED !== "undefined" && !props.getProperty("seeded")) { importSeed(); props.setProperty("seeded", "1"); }
  var data = {};
  COLS.forEach(function (c) { data[c] = readCol_(c); });
  return { rev: rev_(), data: data, me: Session.getActiveUser().getEmail() || "" };
}

/** mode: "set"(전체 교체) | "update"(일부 필드) | "delete" */
function writeDoc(col, id, data, mode) {
  if (!id) throw new Error("id가 없습니다");
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_(col), h = headers_(sh), lr = sh.getLastRow(), rowIdx = -1;
    if (lr >= 2) {
      var ids = sh.getRange(2, 1, lr - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) { rowIdx = i + 2; break; }
    }
    if (mode === "delete") {
      if (rowIdx > 0) sh.deleteRow(rowIdx);
      return bump_();
    }
    data = data || {};
    var keys = Object.keys(data).filter(function (k) { return k !== "id"; }), add = [];
    keys.forEach(function (k) { if (h.indexOf(k) < 0) add.push(k); });
    if (add.length) {
      var start = h.length + 1;
      if (sh.getMaxColumns() < start + add.length - 1) sh.insertColumnsAfter(sh.getMaxColumns(), start + add.length - 1 - sh.getMaxColumns());
      sh.getRange(1, start, sh.getMaxRows(), add.length).setNumberFormat("@");
      sh.getRange(1, start, 1, add.length).setValues([add]).setFontWeight("bold").setBackground("#eef2f7");
      h = h.concat(add);
    }
    var row;
    if (rowIdx > 0) row = sh.getRange(rowIdx, 1, 1, h.length).getValues()[0];
    else { row = h.map(function () { return ""; }); rowIdx = Math.max(lr, 1) + 1; }
    row[0] = String(id);
    for (var c = 1; c < h.length; c++) {
      var k = h[c];
      if (mode === "set") row[c] = Object.prototype.hasOwnProperty.call(data, k) ? toCell_(data[k]) : "";
      else if (Object.prototype.hasOwnProperty.call(data, k)) row[c] = toCell_(data[k]);
      if (typeof row[c] === "string" && row[c].length > 49000) throw new Error("한 칸에 저장하기에는 내용이 너무 깁니다: " + k);
    }
    sh.getRange(rowIdx, 1, 1, h.length).setValues([row]);
    return bump_();
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Drive 서류 ---------- */
function rootFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty("docsFolderId");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var parent;
  try { var it = DriveApp.getFileById(ss_().getId()).getParents(); parent = it.hasNext() ? it.next() : DriveApp.getRootFolder(); }
  catch (e) { parent = DriveApp.getRootFolder(); }
  var found = parent.getFoldersByName(DOCS_FOLDER_NAME), f = found.hasNext() ? found.next() : parent.createFolder(DOCS_FOLDER_NAME);
  props.setProperty("docsFolderId", f.getId());
  return f;
}
function sub_(parent, name) {
  name = String(name || "기타").replace(/[\\\/:*?"<>|]/g, " ").trim().slice(0, 80) || "기타";
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
/** 파일 올리기: b64 = base64 내용, where = {col, label} */
function uploadFile(name, mime, b64, where) {
  where = where || {};
  if (b64.length > 28 * 1024 * 1024) throw new Error("파일이 너무 큽니다 (20MB까지)");
  var folder = sub_(sub_(rootFolder_(), SHEET_NAMES[where.col] || "기타"), where.label);
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime || "application/octet-stream", name);
  var f = folder.createFile(blob);
  return { id: f.getId(), url: "https://drive.google.com/file/d/" + f.getId() + "/view", sizeBytes: f.getSize(), contentType: f.getMimeType(), folderUrl: folder.getUrl() };
}
function getFile(id) {
  var f = DriveApp.getFileById(id), b = f.getBlob();
  return { name: f.getName(), mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) };
}
function getDocsFolderUrl() { return rootFolder_().getUrl(); }
function getSheetUrl() { return ss_().getUrl(); }

/** 처음 한 번: 기존 Claude 앱 데이터 옮기기 (Seed.js 가 있을 때만) */
function importSeed() {
  if (typeof SEED === "undefined") return "SEED 없음";
  var n = 0;
  Object.keys(SEED).forEach(function (col) {
    SEED[col].forEach(function (d) { var x = JSON.parse(JSON.stringify(d)); delete x.id; writeDoc(col, d.id, x, "set"); n++; });
  });
  return n + "건 옮김";
}
