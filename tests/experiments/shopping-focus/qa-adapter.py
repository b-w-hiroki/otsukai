"""Copy pinned checkout and adapt its existing stub harness for local-only QA."""
import sys, shutil
from pathlib import Path
src,dst=map(Path,sys.argv[1:3])
if dst.exists() or src.resolve()==dst.resolve(): raise SystemExit('Use a new, empty QA destination')
shutil.copytree(src,dst,ignore=shutil.ignore_patterns('node_modules','.git','shots'))
(dst/'firebase-config.js').write_text('self.FIREBASE_CONFIG={apiKey:"local-test-only"}; self.FIREBASE_VAPID_KEY="";\n')
p=dst/'tests/harness.mjs'
s=p.read_text()
if "shopping planner adapter contract changed" in s:
    print("Using integrated local-only regression harness")
    raise SystemExit(0)
s=s.replace('const preinstalled = "/opt/pw-browsers/chromium";','const preinstalled = process.env.CHROME_PATH || "/opt/pw-browsers/chromium";')
s=s.replace('const p = decodeURIComponent(new URL(req.url, "http://x").pathname);','''const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (opts.reject?.(p, req.url)) { res.writeHead(503); return res.end("injected local fault"); }''')
needle='      res.writeHead(200, {\n        "content-type": MIME'
inject='''      if (f.endsWith("app.html") || f.endsWith("sw.js")) {
        b = Buffer.from(String(b)
          .replace(/https:\\/\\/www\\.gstatic\\.com\\/firebasejs\\/9\\.23\\.0\\//g, "/__fb/")
          .replace(/https:\\/\\/cdn\\.jsdelivr\\.net\\/npm\\/tesseract\\.js@5\\.1\\.1\\/dist\\/tesseract\\.min\\.js/g, "/__ocr/tesseract.min.js"));
      }
'''
assert needle in s
s=s.replace(needle,inject+needle)
s=s.replace('"cache-control": "no-store",\n      });','''"cache-control": "no-store",
        "content-security-policy": "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'",
        "x-robots-tag": "noindex, nofollow",
      });''')
s=s.replace('const page = await ctx.newPage();','''await ctx.route("**/*", route => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();''')
p.write_text(s)
# Isolated UI stub uses the same pure planner (hash replaced with deterministic
# string only in the browser stub; no production credentials, no server writes).
p=dst/'tests/fb-stub.js'
stub=p.read_text()
planner=(dst/'functions/shopping-command.js').read_text()
planner=planner.replace('const { createHash } = require("node:crypto");','')
planner=planner.replace('const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");','const hash = v => JSON.stringify(v);')
planner=planner[:planner.index('module.exports=')]+ 'self.__shoppingPlanner={plan};\n'
stub=stub.replace('const store = {};','const store = {".info":{connected:true}};')
stub=stub.replace('httpsCallable: () => async () => { throw new Error("functions未デプロイ（スタブ）"); }','''httpsCallable: name => async cmd => {
  if(name!=="shoppingCommand")throw new Error("functions未デプロイ（スタブ）");
  try{
    const out=self.__shoppingPlanner.plan(getAt("families/"+cmd.familyId),authObj.currentUser.uid,cmd);
    if(!out.replay)setAt("families/"+cmd.familyId,out.next);
    return {data:{...out.receipt,replayed:out.replay}};
  }catch(e){e.code="functions/"+e.code;throw e;}
}''')
p.write_text('(()=>{\n'+planner+'})();\n'+stub)
