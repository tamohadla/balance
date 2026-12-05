import { canAccessPage, canManagePage, PAGE_SECTIONS, allowed } from './permissions.js';
export function applyPermissionUI(member) {
  const page = location.pathname.split('/').pop() || 'index.html',
    section = PAGE_SECTIONS[page];
  const write = canManagePage(member, page + location.search);
  const known = new Set([
    ...Object.keys(PAGE_SECTIONS),
    'customer-entry.html',
    'users.html',
    'operation-history.html',
    'account.html',
    'import-batches.html',
    'import-batch-details.html',
  ]);
  const selectors = {
    'items.html': '#itemForm,#btnBulk,#itemsTbody [data-act],#editItemForm,#bulkApply',
    'import-printed.html': '#btnOpenModal,#btnConfirmImport',
    'import-v2.html': '#btnOpenModal,#btnConfirmImport',
    'customer-entry.html': '#customerRequestForm button[type="submit"]',
    'item-groups.html': '[data-group],#applyGroup',
    'color-names.html': '#btnReview,#btnApply,#tbody input',
    'reconciliation.html': '#btnSave,#tbody input',
    'purchases-import-review.html':
      '#tbody [data-act],#btnUpload,#btnRecheck,#btnDetectDup,#btnApproveReady,#btnApproveFinal,#btnDeleteBatch',
    'sales-import-review.html':
      '#tbody [data-act],#btnUpload,#btnRecheck,#btnDetectDup,#btnApproveReady,#btnApproveFinal,#btnDeleteBatch',
  };
  let pending = false;
  function update() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      for (const a of document.querySelectorAll('a[href]')) {
        let u;
        try {
          u = new URL(a.href, location.href);
        } catch {
          continue;
        }
        const name = u.pathname.split('/').pop();
        if (
          u.origin === location.origin &&
          known.has(name) &&
          !canAccessPage(member, name + u.search)
        )
          a.style.display = 'none';
      }
      const hide = [];
      if (!allowed(member, 'action_export'))
        hide.push(
          '#print',
          '#printGroup',
          '#exportStock',
          '#previewStock',
          '#lastOrderImage',
          '[data-print]',
          '[data-download-pdf]',
          '#downloadOrder',
          '#btnDownload',
          '#btnExportExcel',
          '[data-act="print-sticker"]',
        );
      if (!canAccessPage(member, 'stock-sticker.html')) hide.push('[data-act="print-sticker"]');
      if (hide.length)
        for (const control of document.querySelectorAll(hide.join(',')))
          control.style.display = 'none';
      if (!write && selectors[page])
        for (const el of document.querySelectorAll(selectors[page])) {
          if (el.matches('input,select,textarea,button')) el.disabled = true;
          else el.style.display = 'none';
        }
    });
  }
  new MutationObserver(update).observe(document.body, { subtree: true, childList: true });
  update();
  if (section && !write && member.role === 'assistant') {
    const note = document.createElement('p');
    note.textContent = 'صلاحيتك في هذا القسم: عرض فقط';
    note.style.cssText =
      'padding:10px 20px;margin:12px;background:#edf5fa;color:#294c61;border-radius:10px';
    document.querySelector('main')?.prepend(note);
  }
}
