import { createA4Pdf } from './ui/a4-pdf.js';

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
  const pdf = await createA4Pdf(title);
  await document.fonts.ready;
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
      await pdf.addPage(page);
      page.remove();
    }
    return await pdf.toBlob();
  } finally {
    stage.remove();
  }
}
