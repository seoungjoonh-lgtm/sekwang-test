/**
 * 원료 수입관리 — Google Apps Script 서버
 * 데이터: 이 스크립트가 붙어 있는 Google 스프레드시트 (컬렉션마다 시트 1개, 1행 = 문서 1건)
 * 서류: Google Drive "원료 수입관리 서류" 폴더 (컬렉션 / 원료·건 이름별 하위 폴더)
 */
var COLS = ["materials", "imports", "orders", "lots", "quotes", "customers", "meta", "worklog"];
// 업무진행(worklog)은 만든 사람만 봄: 행마다 owner(로그인 아이디)를 두고, 읽기·쓰기 모두 본인 것만 허용
var PRIVATE_COLS = ["worklog"];
var SHEET_NAMES = { materials: "원료", imports: "수입진행", orders: "국내주문", lots: "재고LOT", quotes: "견적서", customers: "거래처", meta: "설정", worklog: "업무진행" };
var DOCS_FOLDER_NAME = "원료 수입관리 서류";
// 시트에서 앞쪽에 보이게 할 열 순서 (나머지는 뒤에 자동 추가)
var LEAD = {
  materials: ["id", "name", "type", "maker", "makerCountry", "origin", "supplier", "pack", "cur", "cost", "sell", "features", "docs", "createdAt", "updatedAt"],
  imports: ["id", "stage", "status", "material", "supplier", "qty", "qunit", "price", "cur", "incoterms", "hs", "po", "poDate", "orderDate", "eta", "awb", "docs", "createdAt", "updatedAt"],
  orders: ["id", "type", "status", "customer", "dueDate", "lines", "docs", "createdAt", "updatedAt"],
  lots: ["id", "material", "lotNo", "inQty", "unit", "inDate", "expDate", "docs", "createdAt", "updatedAt"],
  quotes: ["id", "no", "date", "customerName", "items", "supply", "vatAmount", "total", "createdAt", "updatedAt"],
  customers: ["id", "name", "contacts", "createdAt", "updatedAt"],
  meta: ["id"],
  worklog: ["id", "owner", "name", "category", "status", "partner", "customer", "events", "todos", "memo", "docs", "createdAt", "updatedAt"]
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

/** 시트를 직접 고쳐도 앱이 새로고침하도록. 계정 시트에 적은 비밀번호는 바로 암호화 */
function onEdit(e) {
  try { if (e && e.range && e.range.getSheet().getName() === ACC_SHEET) { hashSheetPasswords_(); return; } } catch (x) {}
  bump_();
}

/* ---------- 클라이언트에서 부르는 함수 (모두 로그인 토큰 필요) ---------- */
function getRev(token) { auth_(token); return rev_(); }

function getAll(token) {
  var me = auth_(token);
  var props = PropertiesService.getScriptProperties();
  if (typeof SEED !== "undefined" && !props.getProperty("seeded")) { importSeed_(); props.setProperty("seeded", "1"); }
  var data = {};
  COLS.forEach(function (c) {
    var rows = readCol_(c);
    if (PRIVATE_COLS.indexOf(c) >= 0) rows = rows.filter(function (d) { return String(d.owner || "") === me.id; });
    data[c] = rows;
  });
  return { rev: rev_(), data: data, me: me.name || me.id, role: me.role };
}

/** mode: "set"(전체 교체) | "update"(일부 필드) | "delete" */
function writeDoc(token, col, id, data, mode) {
  var me = auth_(token);
  if (PRIVATE_COLS.indexOf(col) >= 0) {
    var cur = ownerOf_(col, id);
    if (cur !== null && cur !== me.id) throw new Error("본인이 만든 기록만 고칠 수 있습니다");
    if (mode !== "delete") { data = data || {}; data.owner = me.id; }
  }
  return writeDoc_(col, id, data, mode);
}
/** 그 행의 owner (행이 없으면 null) */
function ownerOf_(col, id) {
  var sh = sheet_(col), h = headers_(sh), lr = sh.getLastRow(), oc = h.indexOf("owner");
  if (lr < 2) return null;
  var vals = sh.getRange(2, 1, lr - 1, Math.max(oc + 1, 1)).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(id)) return oc >= 0 ? String(vals[i][oc] || "") : "";
  return null;
}
/** 업무진행 첫 데이터 넣기 (WorklogSeed.js 가 있을 때만, 본인 기록이 하나도 없을 때만) */
function seedWorklog(token) {
  var me = auth_(token);
  if (typeof WORKLOG_SEED === "undefined") throw new Error("불러올 기초 자료가 없습니다");
  if (readCol_("worklog").some(function (d) { return String(d.owner || "") === me.id; })) throw new Error("이미 기록이 있어 불러오지 않았습니다");
  WORKLOG_SEED.forEach(function (d) { var x = JSON.parse(JSON.stringify(d)); delete x.id; x.owner = me.id; writeDoc_("worklog", Utilities.getUuid().replace(/-/g, "").slice(0, 20), x, "set"); });
  return WORKLOG_SEED.length;
}
function writeDoc_(col, id, data, mode) {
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
function uploadFile(token, name, mime, b64, where) {
  auth_(token);
  where = where || {};
  if (b64.length > 28 * 1024 * 1024) throw new Error("파일이 너무 큽니다 (20MB까지)");
  var folder = sub_(sub_(rootFolder_(), SHEET_NAMES[where.col] || "기타"), where.label);
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime || "application/octet-stream", name);
  var f = folder.createFile(blob);
  return { id: f.getId(), url: "https://drive.google.com/file/d/" + f.getId() + "/view", sizeBytes: f.getSize(), contentType: f.getMimeType(), folderUrl: folder.getUrl() };
}
function getFile(token, id) {
  auth_(token);
  var f = DriveApp.getFileById(id), b = f.getBlob();
  return { name: f.getName(), mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) };
}
function getDocsFolderUrl(token) { admin_(token); return rootFolder_().getUrl(); }
function getSheetUrl(token) { admin_(token); return ss_().getUrl(); }

/** 처음 한 번: 기존 Claude 앱 데이터 옮기기 (Seed.js 가 있을 때만) */
function importSeed_() {
  if (typeof SEED === "undefined") return "SEED 없음";
  var n = 0;
  Object.keys(SEED).forEach(function (col) {
    SEED[col].forEach(function (d) { var x = JSON.parse(JSON.stringify(d)); delete x.id; writeDoc_(col, d.id, x, "set"); n++; });
  });
  return n + "건 옮김";
}

/* ---------- 아이디·비밀번호 로그인 ----------
   계정은 스프레드시트 "계정" 시트에서 관리: 아이디 | 비밀번호 | 이름 | 권한(관리자/직원) | 사용(O/X) | 메모
   비밀번호 칸에 적으면 바로 암호화된 값(sha256:…)으로 바뀝니다. 바꾸려면 새 비밀번호를 다시 적으면 됩니다.
   비밀번호를 바꾸거나, 사용을 X로 하거나, 행을 지우면 그 사람은 1분 안에 로그아웃됩니다. */
var ACC_SHEET = "계정";
var ACC_HEAD = ["아이디", "비밀번호", "이름", "권한", "사용", "메모"];
var TOKEN_DAYS = 7, MAX_FAILS = 5, LOCK_MIN = 10, HASH_ROUNDS = 300;

function accSheet_() {
  var ss = ss_(), sh = ss.getSheetByName(ACC_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ACC_SHEET);
    sh.getRange(1, 1, sh.getMaxRows(), ACC_HEAD.length).setNumberFormat("@");
    sh.getRange(1, 1, 1, ACC_HEAD.length).setValues([ACC_HEAD]).setFontWeight("bold").setBackground("#eef2f7");
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 260);
    sh.getRange(2, 4, sh.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(["관리자", "직원"], true).build());
    sh.getRange(2, 5, sh.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(["O", "X"], true).build());
    sh.getRange(1, 8).setValue("← 아이디·비밀번호·이름을 적으면 그 계정으로 앱에 로그인할 수 있습니다. 비밀번호는 적는 즉시 암호화됩니다. 사용을 X로 하거나 행을 지우면 로그인이 막힙니다.").setFontColor("#5d6b77");
  }
  return sh;
}
function isHashed_(v) { return /^sha256:[0-9a-f]{32}:[0-9a-f]{64}$/.test(String(v)); }
function hex_(bytes) { return bytes.map(function (b) { return ("0" + (b & 255).toString(16)).slice(-2); }).join(""); }
function hashPw_(pw, salt) {
  var h = salt;
  for (var i = 0; i < HASH_ROUNDS; i++) h = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + ":" + pw, Utilities.Charset.UTF_8));
  return "sha256:" + salt + ":" + h;
}
function newSalt_() { return Utilities.getUuid().replace(/-/g, ""); }
function hashSheetPasswords_() {
  var sh = accSheet_(), lr = sh.getLastRow();
  if (lr < 2) return;
  var rg = sh.getRange(2, 2, lr - 1, 1), vals = rg.getValues(), changed = false;
  for (var i = 0; i < vals.length; i++) {
    var v = String(vals[i][0] || "");
    if (v && !isHashed_(v)) { vals[i][0] = hashPw_(v, newSalt_()); changed = true; }
  }
  if (changed) rg.setValues(vals);
  CacheService.getScriptCache().remove("accounts");
}
function accounts_() {
  var cache = CacheService.getScriptCache(), c = cache.get("accounts");
  if (c) return JSON.parse(c);
  hashSheetPasswords_();
  var sh = accSheet_(), lr = sh.getLastRow(), out = {};
  if (lr >= 2) sh.getRange(2, 1, lr - 1, 5).getValues().forEach(function (r) {
    var id = String(r[0] || "").trim().toLowerCase();
    if (!id || !isHashed_(r[1])) return;
    if (String(r[4] || "O").trim().toUpperCase() === "X") return;
    out[id] = { id: id, pw: String(r[1]), name: String(r[2] || "").trim(), role: String(r[3] || "").trim() === "관리자" ? "admin" : "staff" };
  });
  cache.put("accounts", JSON.stringify(out), 60);
  return out;
}
function secret_() {
  var props = PropertiesService.getScriptProperties(), s = props.getProperty("authSecret");
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty("authSecret", s); }
  return s;
}
function b64u_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ""); }
function sign_(s) { return b64u_(Utilities.computeHmacSha256Signature(s, secret_(), Utilities.Charset.UTF_8)); }
function pwTag_(pw) { return pw.slice(-12); }
function auth_(token) {
  var parts = String(token || "").split(".");
  if (parts.length === 2) {
    try {
      var payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
      if (sign_(payload) === parts[1]) {
        var p = payload.split("|"), u = accounts_()[p[0]];
        if (u && Number(p[1]) > Date.now() && p[2] === pwTag_(u.pw)) return u;
      }
    } catch (e) {}
  }
  throw new Error("AUTH_REQUIRED: 다시 로그인해 주세요");
}
function admin_(token) {
  var u = auth_(token);
  if (u.role !== "admin") throw new Error("관리자만 열 수 있습니다");
  return u;
}
/** 로그인 화면이 처음에 부름: 계정 시트가 없으면 만들고, 계정이 하나라도 있는지 알려 줌 */
function authStatus() { return { hasAccounts: Object.keys(accounts_()).length > 0 }; }
/** 로그인 유지 중인지 확인 (토큰이 아직 유효하면 이름·권한을 돌려줌) */
function whoami(token) { var u = auth_(token); return { name: u.name || u.id, role: u.role }; }
function login(id, pw) {
  id = String(id || "").trim().toLowerCase(); pw = String(pw || "");
  if (!id || !pw) throw new Error("아이디와 비밀번호를 입력해 주세요");
  var cache = CacheService.getScriptCache(), fk = "fail:" + id, fails = Number(cache.get(fk) || 0);
  if (fails >= MAX_FAILS) throw new Error("비밀번호를 여러 번 틀려 " + LOCK_MIN + "분 동안 로그인이 막혔습니다");
  var u = accounts_()[id], ok = false;
  if (u) ok = hashPw_(pw, u.pw.split(":")[1]) === u.pw;
  if (!ok) {
    cache.put(fk, String(fails + 1), LOCK_MIN * 60);
    throw new Error("아이디 또는 비밀번호가 맞지 않습니다");
  }
  cache.remove(fk);
  var payload = [u.id, Date.now() + TOKEN_DAYS * 864e5, pwTag_(u.pw)].join("|");
  return { token: b64u_(Utilities.newBlob(payload).getBytes()) + "." + sign_(payload), name: u.name || u.id, role: u.role };
}
