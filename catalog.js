// Browser-only metadata filtering. This does not call or emulate the server job API.
export const catalog = fetch('./catalog.json').then(async response => {
  if (!response.ok) throw new Error('Catalog snapshot could not be loaded.');
  return response.json();
});
export const areas = ['perception', 'cognition', 'memory', 'execution', 'evaluation', 'orchestration', 'domain'];
export function words(value) { return [...new Set(value.split(',').map(x => x.trim()).filter(Boolean))]; }
export async function findModules(query, offset = 0, limit = 12) {
  const data = await catalog;
  const terms = (query.text || '').toLowerCase().match(/[\p{L}\p{N}_-]+/gu) || [];
  const requested = query.capabilities || [];
  const candidates = [];
  for (const module of data.modules) {
    const record = data.classifications[`${module.id}@${module.version}`];
    const classification = record?.classification;
    if (query.categories?.length && !query.categories.some(area => classification?.categories.includes(area))) continue;
    if (query.verification_statuses?.length && !query.verification_statuses.includes(module.verification.status)) continue;
    const haystack = [module.id, module.name, classification?.description, ...(module.capabilities || []), ...(classification?.tags || [])].join(' ').toLowerCase();
    if (terms.some(term => !haystack.includes(term))) continue;
    const matched = requested.filter(capability => module.capabilities.includes(capability));
    if (requested.length && !matched.length) continue;
    candidates.push({ module, classification: record, score: terms.length + matched.length,
      matched_capabilities: matched, unmet_capabilities: requested.filter(capability => !matched.includes(capability)),
      reasons: ['Matched published metadata using browser-only filtering.'], prerequisite_status: 'unknown',
      prerequisites: [], limitations: ['Static snapshot. Server ranking, live validation and execution are unavailable.'] });
  }
  candidates.sort((a, b) => b.score - a.score || a.module.id.localeCompare(b.module.id));
  return { total: candidates.length, candidates: candidates.slice(offset, offset + limit),
    unmet_capabilities: requested.filter(capability => !candidates.some(candidate => candidate.module.capabilities.includes(capability))) };
}
