// Apps Script 판 Index.html 만들기: index.html + style.css + gas/shim.js + script.js 를 한 파일로
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(root, f), "utf8");
const safe = js => js.replace(/<\/script/gi, "<\/script");
let html = rd("index.html");
html = html.replace(/<meta name="claude:search"[^>]*>\s*/, "");
html = html.replace('<link rel="stylesheet" href="style.css">', () => "<style>\n" + rd("style.css") + "\n</style>");
html = html.replace('<script src="script.js"></script>', () => "<script>\n" + safe(rd("gas/shim.js")) + "\n</script>\n<script>\n" + safe(rd("script.js")) + "\n</script>");
if (/src="script\.js"|href="style\.css"/.test(html)) throw new Error("치환 실패");
fs.writeFileSync(path.join(root, "gas", "Index.html"), html);
console.log("gas/Index.html", (html.length / 1024).toFixed(0) + "KB");
