import { catalog, findModules, words, areas } from './catalog.js';

const $ = id => document.getElementById(id);
const title = word => word.charAt(0).toUpperCase() + word.slice(1).replaceAll('_', ' ');
const key = module => `${module.id}@${module.version}`;
const selected = new Map();
const pageSize = 12;
let libraryOffset = 0;
let searchOffset = 0;
let lastQuery = null;
let activeJob = null;
let libraryGeneration = 0;
let dialogGeneration = 0;
let toastTimer;

// Metadata is untrusted. Build text nodes instead of interpolating HTML.
function node(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'class') element.className = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.flat().filter(child => child != null));
  return element;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

function button(text, action, style = 'button subtle') {
  return node('button', { type: 'button', class: style, onclick: action }, text);
}

function report(target, message) {
  target.textContent = message;
  target.hidden = !message;
}

function toast(message) {
  clearTimeout(toastTimer);
  report($('toast'), message);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6500);
}

function empty(heading, message) {
  return node('div', { class: 'empty-state' }, icon('module-icon'), node('h3', {}, heading), node('p', {}, message));
}

function areaChoices(container, checked = []) {
  container.replaceChildren(...areas.map(area => {
    const input = node('input', { type: 'checkbox', value: area });
    input.checked = checked.includes(area);
    return node('label', { class: 'area-choice' }, input, node('span', {}, title(area)));
  }));
}

function checkedAreas(container) {
  return [...container.querySelectorAll('input:checked')].map(input => input.value);
}

function showView(view) {
  $('view-label').textContent = view === 'library' ? 'Module library' : 'Search';
  for (const name of ['workbench', 'library']) {
    $(`${name}-view`).hidden = name !== view;
    $(`nav-${name}`).classList.toggle('active', name === view);
    if (name === view) $(`nav-${name}`).setAttribute('aria-current', 'page');
    else $(`nav-${name}`).removeAttribute('aria-current');
  }
}

function updateSelection() {
  $('selection-tray').hidden = selected.size === 0;
  $('selection-summary').textContent = [...selected.keys()].join(' · ');
  for (const input of document.querySelectorAll('[data-module-ref]')) {
    input.checked = selected.has(input.dataset.moduleRef);
  }
}

const isExample = module => module.source.repository === 'https://github.com/example/agentforge-fixtures'
  && module.source.revision === 'a'.repeat(40);

function verificationLabel(module) {
  return { not_run: 'Unverified · Not run', skipped: 'Unverified · Skipped',
    passed: 'Passed · Stored record', failed: 'Failed · Stored record' }[module.verification.status];
}

function card(module, record, candidate = null, classificationError = false) {
  const classification = record?.classification;
  const checkbox = node('input', { type: 'checkbox', 'data-module-ref': key(module),
    'aria-label': `Select ${module.name} version ${module.version}` });
  checkbox.checked = selected.has(key(module));
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selected.set(key(module), { id: module.id, version: module.version });
    else selected.delete(key(module));
    updateSelection();
  });
  const mark = module.integration_mode === 'whole_agent' ? 'sky' : '';
  const tags = [...(classification?.categories || []), ...module.capabilities];
  return node('article', { class: 'module-card' },
    node('div', { class: 'card-heading' }, node('span', { class: `module-mark ${mark}` }, icon(module.integration_mode === 'whole_agent' ? 'registry-icon' : 'module-icon')),
      node('label', { class: 'select-module' }, checkbox, 'Select')),
    node('h3', {}, module.name), node('p', { class: 'module-version' }, `${module.id} · v${module.version}`),
    node('p', { class: 'module-description' }, classificationError ? 'Classification could not be loaded. Open details to retry.'
      : classification?.description || 'Registered module. Classification not assigned.'),
    node('div', { class: 'module-tags' }, tags.map(tag => node('span', { class: 'module-tag' }, tag))),
    node('p', { class: 'module-source' }, icon('registry-icon'),
      node('a', { href: module.source.repository, target: '_blank', rel: 'noopener noreferrer' },
        module.source.repository.replace('https://github.com/', ''))),
    node('div', { class: 'module-status' }, node('span', { class: `verification ${module.verification.status}` }, verificationLabel(module)),
      node('span', {}, module.languages.join(' / '))),
    candidate ? node('ul', { class: 'match-reasons' }, candidate.reasons.map(reason => node('li', {}, reason)),
      candidate.unmet_capabilities.length ? node('li', {}, `Missing capabilities: ${candidate.unmet_capabilities.join(', ')}`) : null,
      node('li', {}, `Prerequisites: ${candidate.prerequisite_status}. Execution not assessed.`)) : null,
    isExample(module) ? node('p', { class: 'sample-note' }, 'Example manifest · Illustrative source') : null,
    button('View details', () => openModule(module, candidate), 'text-button'));
}

async function classificationFor(module) {
  return (await catalog).classifications[key(module)] || null;
}

async function loadLibrary() {
  const generation = ++libraryGeneration;
  const offset = libraryOffset;
  $('library-list').replaceChildren(empty('Loading modules', 'Reading the published catalog snapshot.'));
  $('refresh-library').disabled = true;
  $('library-prev').disabled = true;
  $('library-next').disabled = true;
  try {
    const modules = (await catalog).modules.slice(offset, offset + pageSize + 1);
    const visible = modules.slice(0, pageSize);
    const classifications = await Promise.allSettled(visible.map(classificationFor));
    if (generation !== libraryGeneration) return;
    $('library-list').replaceChildren(...(visible.length ? visible.map((module, i) =>
      card(module, classifications[i].value, null, classifications[i].status === 'rejected'))
      : [empty('No modules registered', 'Register a module through the API, or expand Example setup to add interface fixtures.')]));
    $('library-range').textContent = visible.length ? `Showing ${offset + 1}–${offset + visible.length}` : '0 modules';
    $('library-page').textContent = `Page ${Math.floor(offset / pageSize) + 1}`;
    $('library-prev').disabled = offset === 0;
    $('library-next').disabled = modules.length <= pageSize;
  } catch (error) {
    if (generation === libraryGeneration) $('library-list').replaceChildren(empty('The library could not be opened', error.message));
  } finally {
    if (generation === libraryGeneration) $('refresh-library').disabled = false;
  }
}

function renderResults(result) {
  $('results-section').hidden = false;
  $('result-count').textContent = `${result.total} matching version${result.total === 1 ? '' : 's'} · Static metadata snapshot`;
  report($('coverage-note'), result.unmet_capabilities.length
    ? `No matching version supplies: ${result.unmet_capabilities.join(', ')}. Other results may cover only part of your request.`
    : 'Finding a match does not establish execution readiness or a solved task.');
  $('results-list').replaceChildren(...(result.candidates.length
    ? result.candidates.map(candidate => card(candidate.module, candidate.classification, candidate))
    : [empty('No matching modules', 'Try a different keyword or remove filters. External discovery is not connected.')]));
  $('results-prev').disabled = searchOffset === 0;
  $('results-next').disabled = searchOffset + pageSize >= result.total || searchOffset + pageSize > 10000;
  $('results-page').textContent = `Page ${Math.floor(searchOffset / pageSize) + 1}`;
}

async function search(query) {
  report($('search-error'), '');
  try { renderResults(await findModules(query, searchOffset, pageSize)); }
  catch (error) { report($('search-error'), error.message); }
}

function detailsSection(heading, content) {
  return node('section', { class: 'detail-section' }, node('h3', {}, heading), content);
}

function jsonDetails(heading, value) {
  return node('details', { class: 'detail-section' }, node('summary', {}, heading), node('pre', {}, JSON.stringify(value, null, 2)));
}

async function openModule(module, candidate = null) {
  const generation = ++dialogGeneration;
  const content = $('dialog-content');
  content.replaceChildren(...[node('h2', { id: 'dialog-title', class: 'dialog-title' }, module.name),
    node('p', { class: 'detail-meta' }, `${key(module)} · ${title(module.integration_mode)} · ${module.languages.join(', ')}`),
    detailsSection('Verification & evidence', node('div', {}, node('p', {}, verificationLabel(module)),
      node('p', {}, `Run references: ${module.verification.run_ids.join(', ') || 'None recorded'}`),
      node('p', {}, `Test suite: ${module.verification.test_suite_id || 'None recorded'}`),
      node('p', {}, module.verification.reason || 'Opening these details does not run or verify the module.'))),
    detailsSection('Source & rights', node('div', {}, node('p', {}, module.source.repository),
      node('p', {}, `Pinned revision: ${module.source.revision}`),
      node('p', {}, `License: ${module.source.license || 'Unknown; redistribution rights have not been assessed'}`),
      isExample(module) ? node('p', { class: 'sample-note' }, 'This is an illustrative fixture source, not a real imported agent.') : null)),
    candidate ? detailsSection('Why it matched', node('div', {}, node('ul', {}, candidate.reasons.map(reason => node('li', {}, reason))),
      node('p', {}, `Relevance score: ${candidate.score}. Deterministic metadata relevance; not measured quality.`),
      node('p', {}, `Unmet capabilities: ${candidate.unmet_capabilities.join(', ') || 'None in this query'}`),
      node('ul', {}, candidate.limitations.map(item => node('li', {}, item))))) : null,
    candidate ? detailsSection('Prerequisites reported by search', node('ul', {}, candidate.prerequisites.map(item =>
      node('li', {}, `${item.kind} · ${item.name} · ${item.status}: ${item.detail}`)))) : null,
    detailsSection('Runtime readiness', node('p', {}, 'Not assessed. No code is executed in this workspace. Installation, credentials and permissions below are declarations, not live checks.')),
    jsonDetails('Runtime, dependencies & configuration names', { runtime: module.runtime, dependencies: module.dependencies, required_env: module.required_env, permissions: module.permissions }),
    jsonDetails('Input & output schemas', { input_schema: module.input_schema, output_schema: module.output_schema }),
    jsonDetails('Canonical manifest', module)].filter(child => child != null));
  const editor = node('section', { class: 'detail-section' }, node('h3', {}, 'Classification'), node('p', {}, 'Loading classification…'));
  content.append(editor);
  if (!$('module-dialog').open) $('module-dialog').showModal();
  try {
    const record = await classificationFor(module);
    if (generation !== dialogGeneration) return;
    classificationEditor(editor, module, record);
  } catch (error) {
    if (generation !== dialogGeneration) return;
    editor.replaceChildren(node('p', { class: 'form-error', role: 'alert' }, `Classification unavailable: ${error.message}`),
      button('Retry classification', () => openModule(module, candidate)));
  }
}

function classificationEditor(container, module, record) {
  container.replaceChildren(node('h3', {}, 'Recorded classification'), node('p', {}, record?.classification.description || 'Not assigned'), node('p', {}, 'Read-only catalog snapshot. Editing is available in the local application.'));
}

areaChoices($('areas'));
$('nav-workbench').addEventListener('click', () => showView('workbench'));
$('nav-library').addEventListener('click', () => { showView('library'); void loadLibrary(); });
$('open-search').addEventListener('click', () => { showView('workbench'); $('search-text').focus(); });
$('refresh-library').addEventListener('click', loadLibrary);
$('library-prev').addEventListener('click', () => { libraryOffset = Math.max(0, libraryOffset - pageSize); void loadLibrary(); });
$('library-next').addEventListener('click', () => { libraryOffset += pageSize; void loadLibrary(); });
$('results-prev').addEventListener('click', () => { if (!activeJob) { searchOffset -= pageSize; void search(lastQuery); } });
$('results-next').addEventListener('click', () => { if (!activeJob) { searchOffset += pageSize; void search(lastQuery); } });
$('close-dialog').addEventListener('click', () => $('module-dialog').close());
$('module-dialog').addEventListener('close', () => { dialogGeneration += 1; });
$('clear-selection').addEventListener('click', () => { selected.clear(); updateSelection(); });
$('copy-selection').addEventListener('click', async () => {
  const text = JSON.stringify([...selected.values()], null, 2);
  try { await navigator.clipboard.writeText(text); toast('Exact module/version references copied.'); }
  catch {
    $('dialog-content').replaceChildren(node('h2', { id: 'dialog-title', class: 'dialog-title' }, 'Your module references'),
      node('p', {}, 'Clipboard access is unavailable. Select and copy these exact references.'), node('pre', {}, text));
    $('module-dialog').showModal();
  }
});
$('search-form').addEventListener('submit', event => {
  event.preventDefault();
  if (activeJob) return;
  const text = $('search-text').value.trim();
  const capabilities = words($('capabilities').value);
  const categories = checkedAreas($('areas'));
  const env = words($('env-names').value);
  if (!text && !capabilities.length && !categories.length) {
    report($('search-error'), 'Add search words, capability IDs, or a functional area.'); return;
  }
  if (env.some(name => !/^[A-Z][A-Z0-9_]*$/.test(name))) {
    report($('search-error'), 'Enter configuration names such as EXAMPLE_API_KEY, never key values.'); return;
  }
  lastQuery = { schema_version: '0.1', capabilities, categories,
    verification_statuses: $('verification').value ? [$('verification').value] : [],
    ...(text ? { text } : {}), ...(env.length ? { available_env_names: env } : {}) };
  searchOffset = 0;
  void search(lastQuery);
});

catalog.then(() => {
  $('connection').textContent = 'Static demo · Browser search';
  $('connection').classList.add('online');
}).catch(() => {
  $('connection').textContent = 'Catalog unavailable';
  $('connection').classList.add('offline');
});
void loadLibrary();
