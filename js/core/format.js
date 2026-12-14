// One display format for the whole interface: Latin digits everywhere,
// Arabic month and day names in dates, and calendar days in Cairo time.
export const DATE_LOCALE = 'ar-EG-u-nu-latn';
export const TIME_ZONE = 'Africa/Cairo';

const numberFormats = new Map();
function numberFormat(minimumFractionDigits, maximumFractionDigits) {
  const key = minimumFractionDigits + ':' + maximumFractionDigits;
  if (!numberFormats.has(key))
    numberFormats.set(
      key,
      new Intl.NumberFormat('en-US', { minimumFractionDigits, maximumFractionDigits }),
    );
  return numberFormats.get(key);
}

/** 1234.5 → "1,234.5". Missing values display as zero. */
export function formatNumber(value, maximumFractionDigits = 3) {
  return numberFormat(0, maximumFractionDigits).format(Number(value || 0));
}

/** 1234.5 → "1,234.50 ج.م"; a missing amount stays visibly missing. */
export function formatMoney(value) {
  return value == null ? '—' : `${numberFormat(2, 2).format(value)} ج.م`;
}

export function formatDate(value, options = {}) {
  return new Date(value).toLocaleDateString(DATE_LOCALE, { timeZone: TIME_ZONE, ...options });
}

export function formatDateTime(value, options = {}) {
  return new Date(value).toLocaleString(DATE_LOCALE, { timeZone: TIME_ZONE, ...options });
}

export function formatTime(value, options = {}) {
  return new Date(value).toLocaleTimeString(DATE_LOCALE, { timeZone: TIME_ZONE, ...options });
}

const isoDay = new Intl.DateTimeFormat('sv-SE', { timeZone: TIME_ZONE });
/** Calendar day in Cairo as YYYY-MM-DD, also correct just after local midnight. */
export function cairoDay(value = new Date()) {
  return isoDay.format(value);
}
