import { canvasToBlob, imageExportScale } from './ui/image-export.js';
import { createScriptLoader, HTML2CANVAS_INTEGRITY } from './ui/script-loader.js';

const loadScript = createScriptLoader();
const a4 = [595.28, 841.89];

function paginate(sheet, stage) {
  const table = sheet.querySelector('.finance-table');
  const rows = table ? [...table.querySelector('tbody').rows] : [];
  for (const row of rows) row.remove();
  const totals = [...sheet.querySelectorAll('.finance-print-quantities, .finance-totals')];
  for (const total of totals) total.remove();

  function addPage() {
    const page = document.createElement('article');
    page.className = 'finance-document finance-pdf-page';
    const content = document.createElement('div');
    content.className = 'finance-pdf-content';
    content.append(...sheet.cloneNode(true).childNodes);
    page.append(content);
    stage.append(page);
    return content;
  }

  function fits(content) {
    const page = content.parentElement;
    const style = getComputedStyle(page);
    return (
      content.offsetHeight <=
      page.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    );
  }

  let content = addPage();
  for (const row of rows) {
    content.querySelector('tbody').append(row);
    if (fits(content)) continue;
    row.remove();
    content = addPage();
    content.querySelector('tbody').append(row);
    if (!fits(content)) throw new Error('Invoice line exceeds one PDF page.');
  }

  content.append(...totals);
  if (!fits(content)) {
    content = addPage();
    content.querySelector('.finance-table')?.remove();
    content.append(...totals);
  }
}

export async function exportInvoicePdf(sheet, title) {
  const [render, { PDFDocument }] = await Promise.all([
    loadScript({
      src: new URL('../vendor/html2canvas-1.4.1.min.js', import.meta.url).href,
      integrity: HTML2CANVAS_INTEGRITY,
      globalName: 'html2canvas',
      validate: (renderer) => typeof renderer === 'function',
    }),
    loadScript({
      src: new URL('../vendor/pdf-lib-1.17.1.min.js', import.meta.url).href,
      integrity: 'sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI',
      globalName: 'PDFLib',
      validate: (library) => typeof library?.PDFDocument?.create === 'function',
    }),
  ]);
  await document.fonts.ready;
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const stage = document.createElement('div');
  stage.className = 'finance-pdf-stage';
  stage.setAttribute('aria-hidden', 'true');
  document.body.append(stage);
  try {
    paginate(sheet, stage);
    const pages = [...stage.children];
    const timestamp = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date());
    for (const [index, page] of pages.entries()) {
      const footer = document.createElement('div');
      footer.className = 'finance-pdf-footer';
      footer.append(
        timestamp,
        document.createElement('br'),
        `Page ${index + 1} of ${pages.length}`,
      );
      page.append(footer);
      const canvas = await render(page, {
        backgroundColor: '#fff',
        useCORS: true,
        logging: false,
        scale: imageExportScale(page.offsetWidth, page.offsetHeight),
        windowWidth: 1200,
        scrollX: 0,
        scrollY: 0,
      });
      try {
        const image = await canvasToBlob(canvas, { type: 'image/jpeg', quality: 0.94 });
        const jpeg = await pdf.embedJpg(await image.arrayBuffer());
        pdf.addPage(a4).drawImage(jpeg, { x: 0, y: 0, width: a4[0], height: a4[1] });
      } finally {
        canvas.width = canvas.height = 0;
      }
      page.remove();
    }
    return new Blob([await pdf.save()], { type: 'application/pdf' });
  } finally {
    stage.remove();
  }
}
