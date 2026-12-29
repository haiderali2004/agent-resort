'use strict';
// resort-file://<agent>/<path> lets the window show files from the agents' folders. Read only, and nothing outside those folders.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { isInside } = require('./inside');
const { extOf } = require('./file-kinds');

const SCHEME = 'resort-file';
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', pdf: 'application/pdf', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
const SHARED = new Set(['js', 'mjs', 'woff', 'woff2', 'ttf', 'otf']); // a page may load these; it cannot read anything else

// A previewed page may not download or open anything. This only tells the window which file a link points at, and the user decides there.
const LINKS = Buffer.from(`\n<script>addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||typeof a.href!=='string'||e.defaultPrevented)return;var u=new URL(a.href,document.baseURI);if(u.protocol!=='${SCHEME}:'||!/\\.[a-z0-9]+$/i.test(u.pathname)||/\\.html?$/i.test(u.pathname))return;e.preventDefault();parent.postMessage({resortLink:u.href},'*')})</script>\n`);

/** Answer one request. `small` makes a thumbnail (a JPEG buffer) or returns null. */
async function serve(request, { workspace, small }) {
  const no = (status) => new Response(null, { status });
  try {
    const u = new URL(request.url), agent = u.hostname, rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (!/^[a-z0-9-]+$/.test(agent) || !rel || rel.split(/[\\/]/).some((p) => p.startsWith('.'))) return no(404);
    const root = path.join(workspace, agent), full = path.resolve(root, rel);
    if (!isInside(root, full)) return no(404);
    const st = await fs.promises.stat(full).catch(() => null); if (!st?.isFile()) return no(404);
    if (u.searchParams.has('small')) { const jpg = await small(full); return jpg ? new Response(jpg, { headers: { 'content-type': 'image/jpeg' } }) : no(204); }
    const ext = extOf(full), headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    if (SHARED.has(ext)) headers['access-control-allow-origin'] = '*';
    if (/^html?$/.test(ext)) {
      headers['content-security-policy'] = 'sandbox allow-scripts; connect-src https: wss: data: blob:'; // its scripts cannot read files on this computer
      const page = Buffer.concat([await fs.promises.readFile(full), LINKS]); delete headers['accept-ranges']; headers['content-length'] = String(page.length);
      return new Response(request.method === 'HEAD' ? null : page, { headers });
    }
    let start = 0, end = st.size - 1, status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); } else start = Math.max(0, st.size - Number(m[2]));
      if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
      status = 206; headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    }
    headers['content-length'] = String(Math.max(0, end - start + 1));
    if (!st.size || request.method === 'HEAD') return new Response(null, { status, headers });
    return new Response(Readable.toWeb(fs.createReadStream(full, { start, end })), { status, headers });
  } catch { return no(404); }
}
module.exports = { SCHEME, serve };
