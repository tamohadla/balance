import { formatNumber } from './core/format.js';
import { escapeHtml, unitLabel } from './shared.js';
import { createA4Pdf } from './ui/a4-pdf.js';
import { waitForImages } from './ui/image-export.js';

export async function exportSalesGroupPdf({ title, group, table, totals, heading }) {
  const label = group.is_return ? 'مرتجع مبيعات' : 'فاتورة بيع';
  const number = group.sale_document?.number || '—';
  const day = (group.sale_document?.day || '—').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3-$2-$1');
  const filename = [label, number, title]
    .map((part) =>
      String(part)
        .replace(/[<>:"/\\|?*]/g, '-')
        .trim(),
    )
    .join(' - ');
  const pdf = await createA4Pdf(filename);
  const stage = document.createElement('div');
  stage.className = 'sales-pdf-stage';
  stage.setAttribute('aria-hidden', 'true');
  document.body.append(stage);

  try {
    const rows = [...table.tBodies[0].rows];
    // At most the five document columns; the WhatsApp copy leaves out the notes.
    const count = Math.min(5, table.tHead.rows[0].cells.length);
    for (const row of table.rows) {
      while (row.cells.length > count) row.deleteCell(-1);
    }
    const images = table.querySelectorAll('img');
    for (const image of images) {
      image.loading = 'eager';
      image.closest('button')?.replaceWith(image);
    }
    for (const row of rows) row.remove();

    const columns = document.createElement('colgroup');
    for (let index = 0; index < count; index++) columns.append(document.createElement('col'));
    table.prepend(columns);

    function addPage(first = false) {
      const page = document.createElement('article');
      page.className = 'sales-pdf-page';
      page.dir = 'rtl';
      if (first) {
        const header = document.createElement('header');
        header.innerHTML =
          heading ??
          `<span>تفاصيل المجموعة</span><h2>${escapeHtml(title)}</h2><p>${label} · <bdi>${escapeHtml(number)}</bdi> · تاريخ الفاتورة <bdi>${escapeHtml(day)}</bdi></p>`;
        page.append(header);
      }
      const pageTable = table.cloneNode(true);
      if (!first) pageTable.tHead.remove();
      page.append(pageTable);
      stage.append(page);
      return page;
    }

    await document.fonts.ready;
    let page = addPage(true);
    const fits = () => page.scrollHeight <= page.clientHeight;
    // Keep each line intact across pages, even when its notes make it unusually tall.
    for (const row of rows) {
      if (page.classList.contains('sales-pdf-tall-page')) page = addPage();
      let body = page.querySelector('tbody');
      body.append(row);
      if (fits()) continue;
      row.remove();
      if (body.rows.length || page.querySelector('header')) {
        page = addPage();
        body = page.querySelector('tbody');
      }
      body.append(row);
      if (!fits()) page.classList.add('sales-pdf-tall-page');
    }

    const summary = document.createElement('p');
    summary.className = 'sales-pdf-totals';
    const amounts = Object.entries(totals.units)
      .map(([unit, value]) => `${formatNumber(value)} ${unitLabel(unit)}`)
      .join(' · ');
    summary.textContent = `إجمالي المجموعة ${amounts} · إجمالي عدد الأتواب ${formatNumber(totals.rolls)} توب`;
    page.append(summary);
    if (page.classList.contains('sales-pdf-tall-page') || !fits()) {
      summary.remove();
      const previous = page;
      const lastRow = previous.querySelector('tbody').lastElementChild;
      page = addPage();
      page.append(summary);
      if (lastRow && !previous.classList.contains('sales-pdf-tall-page')) {
        page.querySelector('tbody').append(lastRow);
        if (!fits()) previous.querySelector('tbody').append(lastRow);
      }
      if (!page.querySelector('tbody').rows.length) page.querySelector('table').remove();
    }

    const loadedImages = await waitForImages(stage);
    const missingImages = loadedImages.filter((image) => !image.naturalWidth);
    for (const image of missingImages) image.remove();
    for (const pdfPage of [...stage.children]) {
      await pdf.addPage(pdfPage, { fit: pdfPage.classList.contains('sales-pdf-tall-page') });
      pdfPage.remove();
    }
    return {
      blob: await pdf.toBlob(),
      filename: `${filename}.pdf`,
      missingImages: missingImages.length,
    };
  } finally {
    stage.remove();
  }
}
