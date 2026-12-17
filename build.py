"""Prepare separate offline and Cloudflare Pages outputs; never upload."""
from pathlib import Path
import base64, hashlib, json, re, zipfile

ROOT = Path(__file__).resolve().parent
src, out = ROOT/'src', ROOT/'.build'
out.mkdir(exist_ok=True)
worker = (src/'worker.template.mjs').read_text(encoding='utf-8')
pages = {name: (src/name).read_text(encoding='utf-8') for name in ('practice.html','login.html','admin.html')}
def codes(html):
    return [body for attrs, body in re.findall(r'<script\b([^>]*)>(.*?)</script>',html,re.S|re.I)
            if not re.search(r'\bsrc\s*=',attrs,re.I) and body.strip()]
def digest(code):
    return base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
for mode, filename in [('PRIVATE','practice.html'),('LOGIN','login.html'),('ADMIN','admin.html')]:
    html = pages[filename]
    scripts = codes(html)
    slots = re.findall(rf'__PRACTICE_BOX_{mode}_HASH_[0-9]+__',worker)
    assert len(slots)==len(scripts), f'CSP script count mismatch: {filename}'
    for i, code in enumerate(scripts):
        hash_marker=f'__PRACTICE_BOX_{mode}_HASH_{i}__'
        assert worker.count(hash_marker)==1
        worker=worker.replace(hash_marker,digest(code))
    marker=f'__PRACTICE_BOX_{mode}_HTML__'
    assert worker.count(marker)==1
    worker=worker.replace(marker,json.dumps(html,ensure_ascii=False))
assert 'const publicOffline=true;' not in worker
(out/'worker.mjs').write_text(worker,encoding='utf-8')
login_script=' '.join("'sha256-"+digest(code)+"'" for code in codes(pages['login.html']))
headers = ('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n'
           '  X-Frame-Options: SAMEORIGIN\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()\n')
for route in ('/','/index.html'):
    headers+=f"{route}\n  Content-Security-Policy: default-src 'none'; base-uri 'none'; frame-ancestors 'self'; script-src {login_script} https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'\n"
with zipfile.ZipFile(out/'practice-box-pages.zip','w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('_worker.js',worker)
    z.writestr('_headers',headers)
    z.write(src/'_routes.json','_routes.json')
    z.writestr('index.html',pages['login.html'])
offline = pages['practice.html'].replace('const publicOffline=false;','const publicOffline=true;')
offline = re.sub(r'<body(?=[\s>])','<body data-public-demo',offline,count=1)
tools_panel = '<section class="box-demo-tools" aria-label="免登录演示">\n <p><strong>免登录演示</strong> · 直接试刷 6 道示例题，也可以打开自己的 JSON 题库。</p>\n <div class="box-demo-actions">\n   <label class="button box-import-label">导入题库 JSON<input id="box-import-file" type="file" accept=".json,application/json"></label>\n   <button type="button" class="button" id="box-download-template">下载题库模板</button>\n </div>\n <p class="box-demo-privacy">题库和答题记录只保存在当前浏览器，不上传。</p>\n <p id="box-import-status" role="status" aria-live="polite"></p>\n</section>'
tools_style = '<style>.public-demo-note{display:none!important}.box-demo-tools{max-width:74rem;margin:.5rem auto;padding:.6rem 1rem;border-bottom:1px solid var(--line);font-size:.94rem}.box-demo-tools p{margin:.35rem 0}.box-demo-actions{display:flex;gap:.5rem;flex-wrap:wrap}.box-import-label{position:relative;cursor:pointer}.box-import-label input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.box-import-label:focus-within{outline:2px solid currentColor;outline-offset:3px}.box-demo-privacy{color:var(--muted)}#box-import-status:empty{display:none}</style>'
offline = offline.replace('</head>', tools_style + '\n</head>', 1)
offline = offline.replace('<body data-public-demo>', '<body data-public-demo>\n' + tools_panel, 1)
template = (ROOT/'examples'/'question-bank.json').read_text(encoding='utf-8')
importer = 'const boxTemplateText = '+json.dumps(template,ensure_ascii=False).replace('<','\\u003c')+';\n'+(src/'demo-import.js').read_text(encoding='utf-8')
offline = offline.replace('</body>', '<script>\n'+importer+'\n</script>\n</body>', 1)
# Deny all network connections from the offline demo. Allow its inline script by hash.
scripts=' '.join("'sha256-"+digest(code)+"'" for code in codes(offline))
policy=f"default-src 'none'; script-src {scripts}; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
offline=offline.replace('<head>',f'<head>\n  <meta http-equiv="Content-Security-Policy" content="{policy}">',1)
(out/'demo.html').write_text(offline,encoding='utf-8')
print('Created .build/demo.html and .build/practice-box-pages.zip')
