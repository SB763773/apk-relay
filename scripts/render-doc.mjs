#!/usr/bin/env node
// Render docs/DESIGN.md into a self-contained, styled HTML reading view.
// Zero third-party dependencies; Node 22+.
import fs from 'node:fs';
import path from 'node:path';

const inFile = process.argv[2] || 'docs/DESIGN.md';
const outFile = process.argv[3] || 'docs/DESIGN.html';
const md = fs.readFileSync(inFile, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

const slugRe = /[^\p{L}\p{N}\p{Pc}\p{Pd}\p{Zs}]/gu;
const seen = new Map();
function slug(text) {
  let s = text.toLowerCase().replace(slugRe, '').trim().replace(/\s+/g, '-');
  const n = seen.get(s) || 0;
  seen.set(s, n + 1);
  if (n) s += '-' + n;
  return s;
}
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function inline(s) {
  const codes = [];
  const links = [];
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(esc(c));
    return `\u0000C${codes.length - 1}\u0000`;
  });
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    links.push(`<a href="${href}"${/^https?:\/\//.test(href) ? ' target="_blank" rel="noopener"' : ''}>${inline(label)}</a>`);
    return `\u0000L${links.length - 1}\u0000`;
  });
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
    (_, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/\u0000C(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
  t = t.replace(/\u0000L(\d+)\u0000/g, (_, i) => links[+i]);
  return t;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

function isBlockStart(l) {
  return /^```/.test(l) || /^---+\s*$/.test(l) || /^#{1,6}\s+/.test(l) ||
    /^>\s?/.test(l) || /^\|/.test(l) || /^\s*([-*+]|\d+\.)\s+/.test(l);
}

function parseBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    let m;
    if ((m = line.match(/^```(\w*)/))) {
      const lang = m[1] || 'text';
      const body = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push({ type: 'code', lang, text: body.join('\n') });
      continue;
    }
    if (/^---+\s*$/.test(line)) { out.push({ type: 'hr' }); i++; continue; }
    if ((m = line.match(/^(#{1,6})\s+(.+)$/))) {
      out.push({ type: 'heading', level: m[1].length, text: m[2], id: slug(m[2]) });
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        body.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      let alert = '';
      if (body.length && (m = body[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i))) {
        alert = m[1].toUpperCase();
        body.shift();
        if (body.length && !body[0].trim()) body.shift();
      }
      out.push({ type: 'quote', alert, lines: body });
      continue;
    }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(c =>
        /^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : '');
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
      out.push({ type: 'table', head, align, rows });
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        const im = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/);
        items.push({ indent: Math.floor(im[1].length / 2), ordered: /\d+\./.test(im[2]), text: im[3] });
        i++;
      }
      out.push({ type: 'list', items });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++]);
    if (para.length) out.push({ type: 'para', text: para.join('\n') });
    else i++;
  }
  return out;
}

const ALERT_LABEL = { NOTE: '说明', TIP: '提示', IMPORTANT: '重要', WARNING: '注意 · 已过时', CAUTION: '警告' };
const ALLERTS = new Set(Object.keys(ALERT_LABEL));

function renderBlocks(blocks) {
  let html = '';
  let listOpen = null; // { indent, ordered }
  const closeList = () => {
    if (!listOpen) return;
    html += listOpen.ordered ? '</ol>' : '</ul>';
    listOpen = null;
  };
  for (const b of blocks) {
    if (b.type !== 'list') closeList();
    switch (b.type) {
      case 'heading':
        html += `<h${b.level} id="${b.id}">${inline(b.text)}<a class="anchor" href="#${b.id}" aria-label="锚点">#</a></h${b.level}>`;
        break;
      case 'para':
        html += `<p>${inline(b.text)}</p>`;
        break;
      case 'hr':
        html += '<hr>';
        break;
      case 'code':
        html += `<div class="code-wrap"><div class="code-lang">${esc(b.lang)}</div><pre><code>${esc(b.text)}</code></pre></div>`;
        break;
      case 'quote': {
        const inner = renderBlocks(parseBlocks(b.lines));
        if (b.alert && ALLERTS.has(b.alert)) {
          html += `<div class="alert alert-${b.alert.toLowerCase()}"><div class="alert-title">${ALERT_LABEL[b.alert]}</div>${inner}</div>`;
        } else {
          html += `<blockquote>${inner}</blockquote>`;
        }
        break;
      }
      case 'table': {
        const th = b.head.map((c, j) => `<th${b.align[j] ? ` style="text-align:${b.align[j]}"` : ''}>${inline(c)}</th>`).join('');
        const tr = b.rows.map(row =>
          '<tr>' + b.head.map((_, j) => `<td${b.align[j] ? ` style="text-align:${b.align[j]}"` : ''}>${inline(row[j] || '')}</td>`).join('') + '</tr>'
        ).join('\n');
        html += `<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
        break;
      }
      case 'list':
        for (const it of b.items) {
          if (!listOpen || listOpen.indent !== it.indent || listOpen.ordered !== it.ordered) {
            closeList();
            html += it.ordered ? '<ol>' : '<ul>';
            listOpen = { indent: it.indent, ordered: it.ordered };
          }
          html += `<li>${inline(it.text)}</li>`;
        }
        break;
    }
  }
  closeList();
  return html;
}

const blocks = parseBlocks(md.split('\n'));
const h1 = blocks.find(b => b.type === 'heading' && b.level === 1)?.text || 'APK 中转站 · 设计文档';
const toc = [];
function collectToc(list, skipId) {
  for (const b of list) {
    if (b.type === 'heading' && b.level >= 2 && b.level <= 3 && b.id !== skipId) {
      toc.push({ level: b.level, text: b.text, id: b.id });
    }
    if (b.type === 'quote') collectToc(parseBlocks(b.lines), skipId);
  }
}
const contentsId = blocks.find(b => b.type === 'heading' && /^目录$/.test(b.text))?.id;
collectToc(blocks, contentsId);

const navHtml = toc.map(t =>
  `<a class="nav-item lv${t.level}" href="#${t.id}">${inline(t.text)}</a>`
).join('\n');
const bodyHtml = renderBlocks(blocks);

const html = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(h1)}</title>
<style>
:root{
  --bg:#f6f8fb; --surface:#ffffff; --surface-2:#f1f5f9; --text:#1e293b; --muted:#64748b;
  --border:#e2e8f0; --accent:#2563eb; --accent-soft:#eff6ff; --code-bg:#0f172a; --code-text:#e2e8f0;
  --shadow:0 1px 2px rgba(15,23,42,.04),0 8px 24px rgba(15,23,42,.05);
}
html[data-theme="dark"]{
  --bg:#0b1220; --surface:#111c2e; --surface-2:#18253a; --text:#e2e8f0; --muted:#94a3b8;
  --border:#24344d; --accent:#60a5fa; --accent-soft:#172c4a; --code-bg:#070d18; --code-text:#cbd5e1;
  --shadow:0 1px 2px rgba(0,0,0,.2),0 8px 24px rgba(0,0,0,.25);
}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:76px}
body{margin:0;background:var(--bg);color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  font-size:15px;line-height:1.78;-webkit-font-smoothing:antialiased}
.toolbar{position:fixed;top:0;left:0;right:0;height:56px;z-index:30;display:flex;align-items:center;
  justify-content:space-between;padding:0 24px;background:color-mix(in srgb,var(--surface) 88%,transparent);
  backdrop-filter:blur(12px);border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:14px;letter-spacing:.01em}
.dot{width:10px;height:10px;border-radius:3px;background:var(--accent);box-shadow:0 0 0 4px var(--accent-soft)}
.actions{display:flex;gap:8px}
.btn{border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:8px;
  padding:6px 12px;font-size:12px;cursor:pointer;text-decoration:none;transition:.15s}
.btn:hover{border-color:var(--accent);color:var(--accent)}
.layout{display:flex;max-width:1520px;margin:0 auto;padding:56px 24px 80px;gap:28px}
.sidebar{width:268px;flex:none;position:sticky;top:76px;align-self:flex-start;max-height:calc(100vh - 100px);
  overflow-y:auto;padding:16px 12px;background:var(--surface);border:1px solid var(--border);
  border-radius:14px;box-shadow:var(--shadow)}
.sidebar-title{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);
  padding:4px 10px 12px;border-bottom:1px solid var(--border);margin-bottom:8px}
.nav-item{display:block;padding:5px 10px;border-radius:7px;color:var(--muted);text-decoration:none;
  font-size:12.5px;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:.12s}
.nav-item:hover{background:var(--surface-2);color:var(--text)}
.nav-item.active{background:var(--accent-soft);color:var(--accent);font-weight:600}
.nav-item.lv2{padding-left:10px;font-weight:600;color:var(--text)}
.nav-item.lv3{padding-left:24px;font-size:12px}
.main{flex:1;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:16px;
  box-shadow:var(--shadow);padding:44px 56px 64px}
h1,h2,h3,h4{line-height:1.35;color:var(--text);margin:0}
h1{font-size:30px;letter-spacing:-.02em;margin-bottom:22px}
h2{font-size:21px;margin:44px 0 16px;padding-bottom:10px;border-bottom:1px solid var(--border)}
h3{font-size:16.5px;margin:28px 0 10px}
h4{font-size:14.5px;margin:22px 0 8px}
.anchor{opacity:0;margin-left:8px;font-size:.7em;color:var(--accent);text-decoration:none;transition:.15s}
h1:hover .anchor,h2:hover .anchor,h3:hover .anchor,h4:hover .anchor{opacity:1}
p{margin:10px 0}
strong{font-weight:650;color:var(--text)}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
hr{border:0;border-top:1px solid var(--border);margin:34px 0}
code{font-family:"Cascadia Code","JetBrains Mono",Consolas,monospace;font-size:.88em;
  background:var(--surface-2);border:1px solid var(--border);border-radius:5px;padding:1px 5px;color:var(--accent)}
ul,ol{margin:10px 0;padding-left:24px}
li{margin:4px 0}
li::marker{color:var(--accent)}
blockquote{margin:16px 0;padding:12px 18px;border-left:3px solid var(--accent);
  background:var(--accent-soft);border-radius:0 10px 10px 0;color:var(--text)}
blockquote p:first-child{margin-top:0}blockquote p:last-child{margin-bottom:0}
.alert{margin:18px 0;padding:14px 18px;border-radius:10px;border:1px solid var(--border);border-left-width:4px}
.alert-title{font-size:12px;font-weight:700;letter-spacing:.04em;margin-bottom:6px}
.alert p{margin:6px 0}.alert p:last-child{margin-bottom:0}
.alert-note{background:var(--accent-soft);border-left-color:#3b82f6}.alert-note .alert-title{color:#2563eb}
.alert-tip{background:#ecfdf5;border-left-color:#10b981}.alert-tip .alert-title{color:#059669}
.alert-important{background:#f5f3ff;border-left-color:#8b5cf6}.alert-important .alert-title{color:#7c3aed}
.alert-warning{background:#fffbeb;border-left-color:#f59e0b}.alert-warning .alert-title{color:#d97706}
.alert-caution{background:#fef2f2;border-left-color:#ef4444}.alert-caution .alert-title{color:#dc2626}
html[data-theme="dark"] .alert-tip{background:#0d2b24}html[data-theme="dark"] .alert-important{background:#231c3d}
html[data-theme="dark"] .alert-warning{background:#33260e}html[data-theme="dark"] .alert-caution{background:#361918}
html[data-theme="dark"] .alert-title{filter:brightness(1.35)}
.table-wrap{overflow-x:auto;margin:16px 0;border:1px solid var(--border);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th{background:var(--surface-2);font-weight:650;text-align:left;white-space:nowrap}
th,td{padding:9px 14px;border-bottom:1px solid var(--border)}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:var(--accent-soft)}
.code-wrap{position:relative;margin:16px 0;border-radius:10px;overflow:hidden;background:var(--code-bg)}
.code-lang{position:absolute;top:8px;right:12px;font:11px "Cascadia Code",Consolas,monospace;
  color:#94a3b8;text-transform:uppercase;letter-spacing:.08em}
pre{margin:0;padding:18px 20px;overflow-x:auto}
pre code{background:none;border:0;padding:0;color:var(--code-text);font-size:12.8px;line-height:1.65}
@media(max-width:1020px){.sidebar{display:none}.main{padding:28px 24px}.layout{padding:56px 12px 40px}}
@media print{.toolbar,.sidebar,.anchor{display:none}.layout{padding:0}.main{border:0;box-shadow:none}}
</style>
</head>
<body>
<div class="toolbar">
  <div class="brand"><span class="dot"></span><span>${esc(h1)}</span></div>
  <div class="actions">
    <a class="btn" href="#目录">目录</a>
    <a class="btn" href="https://github.com/SB763773/apk-relay/blob/main/docs/DESIGN.md" target="_blank" rel="noopener">GitHub 原文</a>
    <button class="btn" id="themeBtn" type="button">深色模式</button>
  </div>
</div>
<div class="layout">
  <nav class="sidebar" aria-label="文档目录">
    <div class="sidebar-title">文档导航</div>
    ${navHtml}
  </nav>
  <main class="main" id="top">${bodyHtml}</main>
</div>
<script>
const btn=document.getElementById('themeBtn');
const root=document.documentElement;
function applyTheme(t){root.dataset.theme=t;btn.textContent=t==='dark'?'浅色模式':'深色模式';}
applyTheme(localStorage.getItem('apk-relay-theme')||'light');
btn.addEventListener('click',()=>{const t=root.dataset.theme==='dark'?'light':'dark';
  localStorage.setItem('apk-relay-theme',t);applyTheme(t);});
const items=[...document.querySelectorAll('.nav-item')];
const map=new Map(items.map(a=>[a.getAttribute('href').slice(1),a]));
const obs=new IntersectionObserver(entries=>{
  for(const e of entries){if(e.isIntersecting){
    items.forEach(a=>a.classList.remove('active'));
    const a=map.get(e.target.id);if(a)a.classList.add('active');break;
  }}
},{rootMargin:'-70px 0px -75% 0px',threshold:0});
document.querySelectorAll('main h2[id],main h3[id]').forEach(h=>obs.observe(h));
</script>
</body>
</html>
`;
fs.writeFileSync(outFile, html, 'utf8');
console.log(`rendered ${inFile} -> ${outFile} (${toc.length} nav items, ${Buffer.byteLength(html)} bytes)`);
