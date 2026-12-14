import { createScriptLoader } from './script-loader.js';

// SheetJS is large (about 0.9 MB), so pages fetch it only when a user imports or
// exports a workbook. check:assets pins the file's checksum; keep this hash in step.
export const XLSX_INTEGRITY =
  'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';

let loader;
export function loadXlsx() {
  loader ??= createScriptLoader();
  return loader({
    src: new URL('../../vendor/xlsx-0.20.3.min.js', import.meta.url).href,
    integrity: XLSX_INTEGRITY,
    globalName: 'XLSX',
    label: 'أداة Excel',
    timeoutMs: 30000,
    validate: (xlsx) =>
      typeof xlsx?.read === 'function' && typeof xlsx?.utils?.sheet_to_json === 'function',
  });
}
