import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessPage,
  canView,
  canManage,
  canCreateOrder,
  homePage,
  canManagePage,
  encodePagePermissions,
  pageEditorValues,
} from '../js/permissions.js';
const viewer = { role: 'viewer', is_active: true };
test('viewer is limited to inventory, order creation/review and own account', () => {
  for (const page of ['inventory.html', 'orders.html', 'preorders.html', 'account.html'])
    assert.equal(canAccessPage(viewer, page), true, page);
  for (const page of [
    'index.html',
    'items.html',
    'sales.html',
    'sales-review.html',
    'purchases-review.html',
    'users.html',
    'import-batches.html',
    'adjustments.html',
  ])
    assert.equal(canAccessPage(viewer, page), false, page);
  assert.equal(homePage(viewer), 'inventory.html');
  assert.equal(canCreateOrder(viewer), true);
  assert.equal(canManage(viewer, 'orders'), false);
});
test('assistant permissions are explicit, read does not grant write and entry pages require manage', () => {
  const member = {
    role: 'assistant',
    is_active: true,
    permissions: { purchases: 'read', sales: 'manage', orders: 'read' },
  };
  assert.equal(canAccessPage(member, 'purchases-review.html'), true);
  assert.equal(canAccessPage(member, 'purchases.html'), false);
  assert.equal(canAccessPage(member, 'sales.html'), true);
  assert.equal(canAccessPage(member, 'preorders.html'), false);
  assert.equal(canAccessPage(member, 'users.html'), false);
  assert.equal(canAccessPage(member, 'inventory.html'), false);
  assert.equal(canManage(member, 'purchases'), false);
  assert.equal(canCreateOrder(member), false);
  assert.equal(canView({ ...member, is_active: false }, 'sales'), false);
  assert.equal(homePage({ role: 'assistant', is_active: true, permissions: {} }), 'account.html');
});

test('new contacts and finance permissions are opt-in and separate', () => {
  const assistant = { role: 'assistant', is_active: true, permissions: { sales: 'manage' } };
  for (const page of [
    'customers.html',
    'suppliers.html',
    'finance-invoices.html',
    'finance-customers.html',
    'operation-history.html',
  ])
    assert.equal(canAccessPage(assistant, page), false);
  const finance = { ...assistant, permissions: { finance_invoices: 'manage' } };
  assert.equal(canAccessPage(finance, 'finance-invoices.html'), true);
  assert.equal(canManage(finance, 'finance_approval'), false);
  assert.equal(canAccessPage(finance, 'finance-customers.html'), false);
  const contacts = { ...assistant, permissions: { customers: 'read' } };
  assert.equal(canAccessPage(contacts, 'customers.html'), true);
  assert.equal(canManage(contacts, 'customers'), false);
  assert.equal(canAccessPage(contacts, 'suppliers.html'), false);
});

test('page restrictions narrow existing section access without granting anything', () => {
  const member = {
    role: 'assistant',
    is_active: true,
    permissions: {
      sales: 'manage',
      page_sale_return: 'off',
      page_sale_report: 'off',
    },
  };
  assert.equal(canAccessPage(member, 'sales.html'), true);
  assert.equal(canAccessPage(member, 'sales.html?return=1&original=123'), false);
  assert.equal(canAccessPage(member, 'sales-report-preview.html'), false);
  assert.equal(canAccessPage(member, 'sales-review.html'), true);
  assert.equal(canAccessPage(member, 'purchases.html'), false);
});

test('explicit page settings are independent and retain old effective routes', () => {
  const old = { sales: 'manage', page_sale_return: 'off', purchases: 'read' };
  const converted = encodePagePermissions(pageEditorValues(old));
  const member = { role: 'assistant', is_active: true, permissions: converted };
  assert.equal(canAccessPage(member, 'sales.html'), true);
  assert.equal(canAccessPage(member, 'sales.html?return=1'), false);
  assert.equal(canAccessPage(member, 'purchases.html'), false);
  assert.equal(canAccessPage(member, 'purchases-review.html'), true);
  assert.equal(canManagePage(member, 'purchases-review.html'), false);
  const independent = {
    ...member,
    permissions: encodePagePermissions({
      page_sale_entry: 'manage',
      page_sale_review: 'read',
      page_purchase_report: 'read',
      page_audit: 'read',
    }),
  };
  assert.equal(canManagePage(independent, 'sales.html'), true);
  assert.equal(canManagePage(independent, 'sales-review.html'), false);
  assert.equal(canAccessPage(independent, 'sales.html?return=1'), false);
  assert.equal(canAccessPage(independent, 'purchases-report-preview.html'), true);
  assert.equal(canAccessPage(independent, 'invoice-audit.html'), true);
  assert.equal(canAccessPage(independent, 'purchases-review.html'), false);
});
