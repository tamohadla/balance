// Pure helpers shared by the sales and purchases reports.
export const REPORT_PARTY_UNASSIGNED = 'unassigned';

export function reportPartyName(group) {
  return String(group?.party_name || '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function reportPartyValue(group) {
  if (group?.party_id) return `id:${group.party_id}`;
  const name = reportPartyName(group);
  return name ? 'name:' + name : REPORT_PARTY_UNASSIGNED;
}

export function reportPartyNames(groups) {
  return [...new Set(groups.map(reportPartyName).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'ar'),
  );
}

export function isReportDetailOpen(key, allDetailsOpen, overrides) {
  return allDetailsOpen !== overrides.has(key);
}
