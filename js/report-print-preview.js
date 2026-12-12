import { escapeHtml as esc } from './core/text-utils.js';

// Build a read-only snapshot of the report's existing print table.
export function openReportPreview({ title, period, basis, mode, stats, table }) {
  const template = document.createElement('template');
  template.innerHTML = table;
  const root = template.content;
  root
    .querySelectorAll(
      '.report-detail-row, .report-table > thead th:last-child, .report-table > tbody > tr > td:last-child',
    )
    .forEach((node) => node.remove());
  root.querySelectorAll('a').forEach((link) => link.replaceWith(link.textContent));
  root.querySelectorAll('img').forEach((img) => img.removeAttribute('loading'));
  const nonce = crypto.randomUUID();
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https:; script-src 'nonce-${nonce}'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} | BALANCE</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f3f6f8;color:#182c38;font:14px/1.6 system-ui,sans-serif}
main{max-width:1120px;margin:20px auto;background:white;padding:clamp(12px,3vw,28px)}
header,nav{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
button{font:inherit;padding:7px 14px;color:white;background:#087f78;border:0;border-radius:5px;cursor:pointer}
button+button{background:#eef3f4;color:#234}
h1{font-size:22px;margin:0}
small,.muted{display:block;color:#526572}
section{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}
article{flex:1 1 128px;border-top:1px solid #dce5e9;padding-top:6px}
.report-table-wrap{overflow:auto}
table{border-collapse:collapse;width:100%;min-width:760px}
td,th{border-bottom:1px solid #dce5e9;padding:8px;text-align:right}
th{background:#eff5f5}
img{width:42px;height:42px;object-fit:cover;vertical-align:middle;margin-inline-end:6px}
.num{font-variant-numeric:tabular-nums}
@page{size:A4 landscape;margin:12mm}
@media print{body{background:white;font-size:10pt}main{padding:0;margin:0;max-width:none}nav{display:none}.report-table-wrap{overflow:visible}table{min-width:0;font-size:9pt}td,th{padding:5px;overflow-wrap:anywhere}tr{break-inside:avoid}thead{display:table-header-group}}
</style></head>
<body><main><header><div><small dir="ltr">BALANCE · ADLATEX ERP</small><h1>${esc(title)}</h1></div>
<nav><button id="print">طباعة / حفظ PDF</button><button id="close">إغلاق</button></nav></header>
<p>${esc(mode)} · ${esc(basis)} · <bdi dir="ltr">${esc(period)}</bdi></p>
<section>${stats.innerHTML}</section>${template.innerHTML}</main>
<script nonce="${nonce}">document.getElementById('print').onclick=()=>window.print();document.getElementById('close').onclick=()=>window.close();</script></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
