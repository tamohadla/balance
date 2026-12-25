// Sharing a financial invoice as a PDF from the invoice list. Files can only be
// handed to WhatsApp through the device's share sheet (a wa.me link carries text
// only); a browser that cannot share files downloads the PDF and opens WhatsApp.
import { escapeHtml as esc, getThumbnailImageUrl, materialLabel, unitLabel } from './shared.js';
import { formatNumber } from './core/format.js';
import { downloadBlob } from './ui/image-export.js';

const safeName = (value) =>
  String(value)
    .replace(/[<>:"/\\|?*]/g, '-')
    .trim();

/** The file is named after the invoice number; without one, after customer and date. */
export function shareFileName({ number, customer, day }) {
  return safeName(number || [customer, day].filter(Boolean).join(' - ')) + '.pdf';
}

/** Quantities only: the sales register's PDF, without prices, links or states. */
export async function quantitiesPdf({ title, number, customer, day, isReturn, lines }) {
  const { exportSalesGroupPdf } = await import('./sales-group-pdf.js');
  const table = document.createElement('table');
  table.innerHTML = `<thead><tr><th>المادة واللون</th><th>تاريخ الحركة</th><th>الكمية</th><th>الأتواب</th><th>ملاحظة</th></tr></thead>
    <tbody>${lines
      .map((line) => {
        const photo = line.items?.image_path && getThumbnailImageUrl(line.items.image_path);
        const color = [line.items?.color_code, line.items?.color_name].filter(Boolean).join(' · ');
        return `<tr><td>${photo ? `<img src="${esc(photo)}" width="56" height="56" alt="">` : ''}${esc(materialLabel(line.items))}<div class="helper">${esc(color)}</div></td><td>${esc(line.move_date || '—')}</td><td>${esc(formatNumber(line.quantity))} ${esc(unitLabel(line.unit))}</td><td>${esc(formatNumber(line.rolls))}</td><td>${esc(line.note || '—')}</td></tr>`;
      })
      .join('')}</tbody>`;
  const units = {};
  let rolls = 0;
  for (const line of lines) {
    units[line.unit] = (units[line.unit] || 0) + Number(line.quantity || 0);
    rolls += Number(line.rolls || 0);
  }
  const date = String(day || '—').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3-$2-$1');
  return exportSalesGroupPdf({
    title: customer,
    group: { is_return: isReturn, sale_document: { number, day } },
    table,
    totals: { units, rolls },
    heading: `<h2>${esc(title)}${number ? ` رقم <bdi>${esc(number)}</bdi>` : ''}</h2>
      <p>التاريخ: <bdi>${esc(date)}</bdi></p><h2>اسم الزبون: ${esc(customer)}</h2>`,
  });
}

/**
 * Hands the file to WhatsApp. Returns 'shared', 'cancelled', 'blocked' (the browser
 * wants a fresh tap because preparing the file took too long) or 'downloaded'.
 */
export async function shareFile(file) {
  if (!navigator.canShare?.({ files: [file] })) {
    downloadBlob(file, file.name);
    return 'downloaded';
  }
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (error) {
    if (error.name === 'AbortError') return 'cancelled';
    if (error.name === 'NotAllowedError') return 'blocked';
    throw error;
  }
}
