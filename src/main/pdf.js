'use strict';
// Prints a page to PDF in a hidden window that runs no scripts and cannot reach the internet.
const { BrowserWindow, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

async function htmlToPdf(html) {
  const ses = session.fromPartition('pdf');
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('file:') || d.resourceType !== 'mainFrame' }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-pdf-')), file = path.join(dir, 'page.html');
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, javascript: false, contextIsolation: true } });
  try {
    fs.writeFileSync(file, html);
    await w.loadFile(file);
    return await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.8, bottom: 0.8, left: 0.85, right: 0.85 }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#6b7b82"><span class="pageNumber"></span></div>' });
  } finally { w.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }
}
module.exports = { htmlToPdf };
