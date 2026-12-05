export const accountantNumberError = 'أدخل رقمًا من 001 إلى 999 يتبعه حرف إنجليزي، مثل 023B.';

export function normalizeAccountantNumber(value) {
  return value
    .replace(/[٠-٩۰-۹]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10))
    .replace(/[a-z]/g, (letter) => letter.toUpperCase());
}

export function formatAccountantNumber(value) {
  const normalized = normalizeAccountantNumber(value);
  const serial = /^(\d+)([A-Z])$/.exec(normalized);
  if (serial) {
    const digits = serial[1].replace(/^0+/, '');
    if (digits.length && digits.length <= 3) return digits.padStart(3, '0') + serial[2];
  }
  return null;
}

export function readAccountantNumber(field, required = false) {
  if (!field?.value) {
    if (required) throw new Error('REVIEW_NUMBER_REQUIRED');
    return null;
  }
  const formatted = formatAccountantNumber(field.value);
  if (!formatted) throw new Error('REVIEW_NUMBER');
  field.value = formatted;
  return formatted;
}

export function prepareAccountantNumber(field) {
  if (!field || field.readOnly) return;
  const sanitize = (value) => normalizeAccountantNumber(value).replace(/[^0-9A-Z]/g, '');
  field.addEventListener('input', () => {
    const clean = sanitize(field.value);
    if (clean === field.value) return;
    const start = sanitize(field.value.slice(0, field.selectionStart)).length;
    const end = sanitize(field.value.slice(0, field.selectionEnd)).length;
    field.value = clean;
    field.setSelectionRange(start, end);
  });
  field.addEventListener('blur', () => {
    if (field.value === field.defaultValue) return;
    const formatted = formatAccountantNumber(field.value);
    if (formatted) field.value = formatted;
  });
}
