'use strict';
// Turns an agent's markdown into a real Word file or a clean page for PDF. Raw HTML in the text is shown, never run.
const RTL = /[\u0590-\u08FF\uFB1D-\uFEFC]/;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const goodLink = (h) => (/^(https?:|mailto:)/i.test(h || '') ? h : null);
const plain = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (_, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[c]);

async function toHtml(markdown, title) {
  const { Marked } = await import('marked');
  const m = new Marked({ gfm: true, renderer: {
    html: (t) => esc(t.text), image: (t) => esc(t.text ? `[Picture: ${t.text}]` : ''),
    link(t) { const h = goodLink(t.href), inner = this.parser.parseInline(t.tokens); return h ? `<a href="${esc(h)}">${inner}</a>` : inner; },
  } });
  return `<!doctype html><html dir="${RTL.test(markdown.slice(0, 400)) ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title || 'Document')}</title><style>
body{font:11.5pt/1.55 'Segoe UI',Calibri,'Noto Sans',Arial,sans-serif;color:#1c2730;margin:0;padding:0 2px}h1,h2,h3,h4{line-height:1.25;margin:1.3em 0 .45em;break-after:avoid;color:#12343b}h1{font-size:21pt;margin-top:0}h2{font-size:15.5pt}h3{font-size:12.5pt}h4{font-size:11.5pt}
p,ul,ol,table,pre,blockquote{margin:0 0 .8em}li{margin:.2em 0}li>p{margin:0}table{border-collapse:collapse;width:100%;font-size:10.5pt}th,td{border:1px solid #b9c7cc;padding:5px 8px;text-align:start;vertical-align:top}th{background:#e9f1f3}tr{break-inside:avoid}
pre{background:#f2f5f6;padding:9px 11px;font:9.5pt/1.45 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:Consolas,monospace;font-size:.92em}blockquote{border-inline-start:3px solid #9db4bb;padding-inline-start:12px;color:#44565e}a{color:#0b5f7a}hr{border:0;border-top:1px solid #c5d0d4;margin:1.4em 0}
</style></head><body>${m.parse(markdown).replace(/<(h[1-6]|p|ul|ol|table)(?=[ >])/g, '<$1 dir="auto"')}</body></html>`;
}

async function toDocx(markdown, title) {
  const { marked } = await import('marked');
  const D = require('docx'), blocks = [], font = 'Calibri';
  let lists = 0;
  const runs = (tokens, f = {}) => (tokens || []).flatMap((t) => {
    const mk = (text, more = {}) => String(text).split('\n').flatMap((part, i) => new D.TextRun({ text: plain(part), ...f, ...more, ...(i && { break: 1 }), ...(RTL.test(part) && { rightToLeft: true }) }));
    if (t.type === 'strong') return runs(t.tokens, { ...f, bold: true });
    if (t.type === 'em') return runs(t.tokens, { ...f, italics: true });
    if (t.type === 'del') return runs(t.tokens, { ...f, strike: true });
    if (t.type === 'codespan') return mk(t.text, { font: 'Consolas' });
    if (t.type === 'br') return [new D.TextRun({ break: 1 })];
    if (t.type === 'image') return t.text ? mk(`[Picture: ${t.text}]`) : [];
    if (t.type === 'link') { const h = goodLink(t.href), kids = runs(t.tokens, { ...f, ...(h && { style: 'Hyperlink' }) }); return h ? [new D.ExternalHyperlink({ link: h, children: kids })] : kids; }
    if (t.tokens) return runs(t.tokens, f);
    return mk(t.text ?? t.raw ?? '');
  });
  const para = (tokens, o = {}, f) => new D.Paragraph({ children: runs(tokens, f), spacing: { after: 130, line: 290 }, ...(RTL.test(tokens?.map((t) => t.raw).join('') || '') && { bidirectional: true }), ...o });
  const HEAD = [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3, D.HeadingLevel.HEADING_4];
  const list = (t, level, inst) => {
    for (const it of t.items) {
      let first = true;
      for (const k of it.tokens) {
        if (k.type === 'list') { list(k, Math.min(level + 1, 4), k.ordered ? ++lists : 0); continue; }
        if (k.type === 'space' || k.type === 'checkbox') continue;
        const inline = k.tokens || [k];
        if (first) blocks.push(para(it.task ? [{ type: 'text', text: it.checked ? '☑ ' : '☐ ', raw: '' }, ...inline] : inline, { spacing: { after: 60 }, ...(t.ordered ? { numbering: { reference: 'num', level, instance: inst } } : it.task ? { indent: { left: 360 * (level + 1) } } : { bullet: { level } }) }));
        else if (k.type === 'paragraph' || k.type === 'text') blocks.push(para(inline, { indent: { left: 720 + 360 * level } })); else add(k);
        first = false;
      }
    }
  };
  const cell = (c, head) => new D.TableCell({ children: [para(c.tokens, { spacing: { after: 0 } }, head ? { bold: true } : {})], margins: { top: 60, bottom: 60, left: 100, right: 100 }, ...(head && { shading: { type: D.ShadingType.CLEAR, fill: 'E9F1F3', color: 'auto' } }) });
  const add = (t) => {
    if (t.type === 'heading') blocks.push(para(t.tokens, { heading: HEAD[Math.min(t.depth, 4) - 1], keepNext: true, spacing: { before: 260, after: 110 } }));
    else if (t.type === 'paragraph' || t.type === 'text') blocks.push(para(t.tokens || [t]));
    else if (t.type === 'list') { list(t, 0, t.ordered ? ++lists : 0); }
    else if (t.type === 'blockquote') for (const k of t.tokens) k.tokens && k.type !== 'list' ? blocks.push(para(k.tokens, { indent: { left: 420 } }, { italics: true })) : add(k);
    else if (t.type === 'code') blocks.push(new D.Paragraph({ children: t.text.split('\n').map((l, i) => new D.TextRun({ text: l, font: 'Consolas', size: 19, ...(i && { break: 1 }) })), shading: { type: D.ShadingType.CLEAR, fill: 'F2F5F6', color: 'auto' }, spacing: { after: 160 } }));
    else if (t.type === 'table') {
      const cols = t.header.length, width = Math.floor(9026 / cols);
      blocks.push(new D.Table({ width: { size: 9026, type: D.WidthType.DXA }, columnWidths: Array(cols).fill(width), rows: [new D.TableRow({ tableHeader: true, children: t.header.map((c) => cell(c, true)) }), ...t.rows.map((r) => new D.TableRow({ cantSplit: true, children: r.map((c) => cell(c)) }))] }), new D.Paragraph({ children: [], spacing: { after: 80 } }));
    } else if (t.type === 'hr') blocks.push(new D.Paragraph({ children: [], border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: 'C5D0D4', space: 1 } }, spacing: { after: 200 } }));
    else if (t.type === 'html') blocks.push(para([{ type: 'text', text: t.text.trim(), raw: t.text }]));
  };
  for (const t of marked.lexer(markdown, { gfm: true })) add(t);
  const h = (size, color = '12343B') => ({ run: { size, bold: true, color, font } });
  const doc = new D.Document({
    title: title || 'Document', creator: 'Agent Resort',
    styles: { default: { document: { run: { font, size: 23 } }, heading1: h(40), heading2: h(30), heading3: h(25), heading4: h(23) } },
    numbering: { config: [{ reference: 'num', levels: [0, 1, 2, 3, 4].map((level) => ({ level, format: [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN][level % 3], text: `%${level + 1}.`, alignment: D.AlignmentType.START, style: { paragraph: { indent: { left: 720 + 360 * level, hanging: 360 } } } })) }] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1300, bottom: 1300, left: 1440, right: 1440 } } }, footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: 18, color: '6B7B82' })] })] }) }, children: blocks }],
  });
  return D.Packer.toBuffer(doc);
}

module.exports = { toHtml, toDocx };
