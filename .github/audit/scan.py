import concurrent.futures, html, io, json, pathlib, re, tempfile, time, urllib.parse, urllib.request, zipfile
ROOT = pathlib.Path(__file__).resolve().parent
repos=json.loads((ROOT/'public-repos.json').read_text(encoding='utf-8'))
# Construct the search keys without embedding personal credit strings in the workflow or logging them.
family=''.join(map(chr,[37326,26449]))
given=''.join(map(chr,[26179,19968]))
latin_family=''.join(map(chr,[110,111,109,117,114,97]))
latin_given='(?:k[oō]ichi|kouichi)'
full=re.compile(re.escape(family)+r'[\s\u3000]*'+re.escape(given)+r'|'+latin_given+r'[\s_-]+'+latin_family+r'|'+latin_family+r'[\s_-]+'+latin_given,re.I)
partial=re.compile(re.escape(family)+r'|'+re.escape(given)+r'|'+latin_family,re.I)
credit=re.compile(r'copyright|©|&copy;|all rights reserved|author|created by|developed by|制作|作成者|開発者|製作者|著作権|制作者|作者|footer|credit|publisher|管理者|運営|代表|提供',re.I)
extensions={'.html','.htm','.js','.jsx','.ts','.tsx','.vue','.svelte','.css','.scss','.md','.mdx','.json','.webmanifest','.txt','.xml','.yaml','.yml','.py','.gs','.php','.astro','.svg','.cjs','.mjs','.csv','.toml','.ini','.rst','.sh','.rb','.go','.java','.kt','.swift','.sql','.ipynb','.map'}
ignored={'node_modules','vendor','third_party','third-party','.git','.next','coverage','__pycache__','fonts'}
max_size=32*1024*1024
def request(url, f):
    for attempt in range(3):
        try:
            f.seek(0);f.truncate()
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Manabitane-credit-audit/1.0'}),timeout=45) as resp:
                while chunk:=resp.read(1024*1024):f.write(chunk)
            f.seek(0)
            return
        except Exception:
            if attempt==2:raise
            time.sleep(2**attempt)
def audit(item):
    repo,branch=item
    result={'repo':repo,'branch':branch,'scanned':0,'skipped_large':[],'skipped_encoding':[],'hits':[]}
    try:
        url='https://codeload.github.com/'+repo+'/zip/refs/heads/'+urllib.parse.quote(branch,safe='/')
        with tempfile.TemporaryFile() as f:
            request(url,f)
            with zipfile.ZipFile(f) as z:
                for inf in z.infolist():
                    if inf.is_dir():continue
                    name=inf.filename.split('/',1)[-1]
                    p=pathlib.PurePosixPath(name)
                    if any(part in ignored for part in p.parts):continue
                    if p.suffix.lower() not in extensions and p.name.upper().split('.')[0] not in {'LICENSE','COPYING','NOTICE','README','AUTHORS','CONTRIBUTORS'}:continue
                    if inf.file_size>max_size:result['skipped_large'].append(name);continue
                    data=z.read(inf)
                    if b'\x00' in data[:8192] and not data.startswith((b'\xff\xfe',b'\xfe\xff')):continue
                    try:raw=data.decode('utf-16' if data.startswith((b'\xff\xfe',b'\xfe\xff')) else 'utf-8-sig')
                    except UnicodeError:
                        try:raw=data.decode('cp932')
                        except UnicodeError:result['skipped_encoding'].append(name);continue
                    result['scanned']+=1
                    decoded=html.unescape(raw)
                    # Decode JavaScript Unicode escapes as well, for audit only.
                    decoded=re.sub(r'\\u([0-9a-fA-F]{4})',lambda m:chr(int(m.group(1),16)),decoded)
                    exact=list(full.finditer(decoded))
                    possible=[]
                    for m in partial.finditer(decoded):
                        if any(e.start()<=m.start()<e.end() for e in exact):continue
                        around=decoded[max(0,m.start()-100):m.end()+100]
                        if credit.search(around):possible.append(m)
                    if exact or possible:
                        def loc(matches):return sorted(set(decoded.count('\n',0,m.start())+1 for m in matches))[:30]
                        result['hits'].append({'path':name,'exact':len(exact),'exact_lines':loc(exact),'credit_context_exact':sum(bool(credit.search(decoded[max(0,m.start()-140):m.end()+140])) for m in exact),'partial_credit':len(possible),'partial_lines':loc(possible)})
    except Exception as e:
        result['error']=type(e).__name__+': '+str(e)[:160]
    return result
results=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    future={pool.submit(audit,item):item for item in repos}
    for f in concurrent.futures.as_completed(future):
        r=f.result()
        results.append(r)
        print('AUDIT_RESULT '+json.dumps(r,ensure_ascii=False,separators=(',',':')),flush=True)
results.sort(key=lambda r:r['repo'].lower())
out=ROOT/'report.json'
out.write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
print('AUDIT_SUMMARY '+json.dumps({'repos':len(results),'successful':sum('error' not in r for r in results),'files':sum(r['scanned'] for r in results),'matching_repos':sum(bool(r['hits']) for r in results),'matching_files':sum(len(r['hits']) for r in results),'errors':[r['repo'] for r in results if 'error' in r]},ensure_ascii=False),flush=True)

# Final verification after applying the remaining credit changes.
