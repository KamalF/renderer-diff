// Browser test for the plugin on a running Gerrit site.
// Usage: node e2e/test.mjs <gerrit-url> <screenshot-dir>
import {chromium} from 'playwright-core';

const [url, shots] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? '/usr/bin/chromium-browser';

// An AsciiDoc file with 12 sections. Version 2 changes some of them:
// section 3 changes a word, section 5 gets a new paragraph, section 7
// changes its code, section 9 loses a list item, the diagram changes, and
// section 11 loses its paragraph.
function adoc(version) {
  const lines = ['= AsciiDoc test', ''];
  for (let s = 1; s <= 12; s++) {
    lines.push(`== Section ${s}`, '');
    if (!(s === 11 && version === 2)) {
      lines.push(`Text of section ${s}, version ${s === 3 ? version : 1}.`);
      lines.push('Second line of the same paragraph.', '');
    }
    if (s === 5 && version === 2) lines.push('A new paragraph in section 5.', '');
    lines.push('* item one', '* item two');
    if (!(s === 9 && version === 2)) lines.push('* item three');
    lines.push('');
    lines.push('[source,c]', '----', `int section_${s};`);
    if (s === 7 && version === 2) lines.push('int added_line;');
    lines.push('----', '');
  }
  lines.push('[mermaid]', '....', 'graph TD', `  A[AsciiDoc] --> B[Diagram v${version}]`, '....', '');
  lines.push('See <<_section_2>>.', '');
  return lines.join('\n');
}

function markdown(version) {
  return [
    '# Markdown test',
    '',
    `Text, version ${version}.`,
    '',
    '```mermaid',
    'graph TD',
    `  A[Markdown] --> B[Diagram v${version}]`,
    '```',
    '',
  ].join('\n');
}

// Files that try to make the browser send requests. Each URL contains
// "evil", and the test fails if the browser requests one.
const EVIL_DIAGRAMS = [
  ['graph TD', `  A["<img src='https://evil.example/label.png'>"] --> B["<form action='https://evil.example/f'><input type='password'></form>"]`],
  ['flowchart LR', '  C@{ img: "https://evil.example/shape.png", label: "x", pos: "t", h: 60 }'],
  ['flowchart LR', '  L[Click me] --> M', '  click L href "https://evil.example/click"'],
  ['flowchart LR', `  N["<img src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' usemap='#mm' width='200' height='60'><map name='mm'><area shape='default' href='https://evil.example/area'></map>Map"] --> O`],
  ['graph TD', '  D --> E', '  classDef x fill:url(https://evil.example/css.png)', '  class D x'],
];
const EVIL_MD = [
  '# Evil',
  '',
  '![tracker](https://evil.example/md.png)',
  '',
  ...EVIL_DIAGRAMS.flatMap(d => ['```mermaid', ...d, '```', '']),
].join('\n');
const EVIL_ADOC = [
  '= Evil',
  '',
  'image::https://evil.example/adoc.png[tracker]',
  '',
  '++++',
  '<img src="https://evil.example/pass.png"><div class="diff-cell" data-side="left" data-line="1">fake</div>',
  '++++',
  '',
  ...EVIL_DIAGRAMS.flatMap(d => ['[mermaid]', '....', ...d, '....', '']),
].join('\n');

// The line of the first line of `adoc(2)` that starts with `text`.
const lineOf = text => adoc(2).split('\n').findIndex(l => l.startsWith(text)) + 1;

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
  if (!ok) failures++;
}

const browser = await chromium.launch({executablePath: CHROME});
const page = await browser.newPage({viewport: {width: 1600, height: 900}});
const pageErrors = [];
page.on('pageerror', e => {
  console.log('page error:', e.message);
  pageErrors.push(e.message);
});

// Development auth. `init --dev` creates the administrator account 1000000.
await page.goto(`${url}/login/?account_id=1000000`);
await page.waitForLoadState('networkidle');

const xsrf = (await page.context().cookies()).find(c => c.name === 'XSRF_TOKEN');
async function rest(method, path, data, contentType = 'application/json') {
  const response = await page.request.fetch(`${url}${path}`, {
    method,
    headers: {'X-Gerrit-Auth': xsrf.value, 'Content-Type': contentType},
    data: contentType === 'application/json' ? JSON.stringify(data) : data,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`);
  return text ? JSON.parse(text.replace(/^\)\]\}'\n/, '')) : undefined;
}

// Patchset 1 is the empty change. Patchset 2 adds doc.adoc, doc.md and
// main.c. Patchset 3 changes doc.adoc and doc.md. Patchset 4 adds evil.md
// and evil.adoc, and patchset 5 deletes evil.adoc.
await rest('PUT', '/projects/test', {create_empty_commit: true});
const {_number: id} = await rest('POST', '/changes/', {
  project: 'test',
  branch: 'master',
  subject: 'Add test documents',
});
const patchsets = [
  [['doc.adoc', adoc(1)], ['doc.md', markdown(1)], ['main.c', 'int main;\n']],
  [['doc.adoc', adoc(2)], ['doc.md', markdown(2)]],
  [['evil.md', EVIL_MD], ['evil.adoc', EVIL_ADOC]],
];
for (const files of patchsets) {
  for (const [path, content] of files) {
    await rest('PUT', `/changes/${id}/edit/${path}`, content, 'application/octet-stream');
  }
  await rest('POST', `/changes/${id}/edit:publish`, {notify: 'NONE'});
}
await rest('DELETE', `/changes/${id}/edit/evil.adoc`, {});
await rest('POST', `/changes/${id}/edit:publish`, {notify: 'NONE'});

const toggle = page.locator('renderer-diff-toggle gr-button');
const nativeToggle = page.locator('gr-diff-view #toggleRichMarkdown');
const viewer = page.locator('renderer-diff-asciidoc-viewer');
const nativeViewer = page.locator('gr-diff-view gr-diff-markdown-viewer');
const diffHost = page.locator('gr-diff-view gr-diff-host');

const hostHidden = () => diffHost.evaluate(h => h.style.display === 'none');

// Opens the rich diff of an AsciiDoc file and waits for its rows.
async function openRich(path) {
  await page.goto(`${url}/c/test/+/${id}/${path}`);
  await toggle.waitFor();
  await page.waitForTimeout(500);
  if ((await toggle.textContent()).includes('Rich diff')) await toggle.click();
  await viewer.locator('.diff-cell, .unified-block').first().waitFor();
}

// --- AsciiDoc: patchset 2 against patchset 3, side by side.
await page.goto(`${url}/c/test/+/${id}/2..3/doc.adoc`);
await toggle.waitFor();
check('AsciiDoc: the plugin shows its Rich diff button', (await toggle.textContent()).includes('Rich diff'));
check('AsciiDoc: Gerrit shows no Rich diff button', (await nativeToggle.count()) === 0);
await toggle.click();
await viewer.locator('.diff-cell').first().waitFor();
check('AsciiDoc: the button switches to Source diff', (await toggle.textContent()).includes('Source diff'));
check('AsciiDoc: the source diff hides', await hostHidden());
check(
  'AsciiDoc: the columns are Base and Revision',
  (await viewer.locator('.column-header').allTextContents()).join() === 'Base,Revision'
);
const cells = await viewer.evaluate(v =>
  [...v.shadowRoot.querySelectorAll('.diff-cell')].map(c => ({
    side: c.dataset.side,
    line: Number(c.dataset.line),
    cls: c.className,
    text: c.querySelector('.cell-content').textContent.replace(/\s+/g, ' ').trim(),
    ins: [...c.querySelectorAll('ins')].map(e => e.textContent),
    del: [...c.querySelectorAll('del')].map(e => e.textContent),
  }))
);
const cell = (side, pattern) => cells.find(c => c.side === side && pattern.test(c.text));
check('AsciiDoc: the title renders', cell('right', /^AsciiDoc test$/)?.cls.includes('diff-cell') === true);
const s3 = cell('right', /section 3, version 2/);
check('AsciiDoc: a changed paragraph is modified', s3?.cls.includes('modified-right'), s3?.cls);
check('AsciiDoc: the changed word is highlighted', s3?.ins.join() === '2', `ins=${s3?.ins}`);
const s3Left = cell('left', /section 3, version 1/);
check('AsciiDoc: the old word is highlighted', s3Left?.del.join() === '1', `del=${s3Left?.del}`);
const added = cell('right', /A new paragraph in section 5/);
check('AsciiDoc: a new paragraph is added', added?.cls.includes(' added'), added?.cls);
const removed = cells.find(c => c.side === 'left' && c.cls.includes(' deleted'));
check('AsciiDoc: a removed paragraph is deleted', /section 11/.test(removed?.text ?? ''), removed?.text);
const code = await viewer.evaluate(v =>
  [...v.shadowRoot.querySelectorAll('.diff-cell.right .diff-highlight-add')].map(e => e.textContent)
);
check('AsciiDoc: a new line of code is highlighted', code.includes('int added_line;'), code.join('|'));
const item = await viewer.evaluate(
  v => v.shadowRoot.querySelectorAll('.diff-cell.left li.diff-list-item-del').length
);
check('AsciiDoc: a removed list item is marked', item === 1, `items=${item}`);
check(
  'AsciiDoc: a block starts at its line',
  cell('right', /^Section 4$/)?.line === lineOf('== Section 4'),
  `line=${cell('right', /^Section 4$/)?.line}`
);
await page.screenshot({path: `${shots}/1-asciidoc-side-by-side.png`});

// Mermaid in the AsciiDoc rich diff: the diagram changed, so both sides
// show it.
// A diagram loads when it comes near the window.
await viewer.locator('.mermaid').nth(1).scrollIntoViewIfNeeded();
const diagrams = viewer.locator('.rd-diagram iframe');
await diagrams.nth(1).waitFor();
await diagrams.nth(0).contentFrame().locator('svg').waitFor();
await diagrams.nth(1).contentFrame().locator('svg').waitFor();
const labels = [];
for (let i = 0; i < 2; i++) {
  labels.push(await diagrams.nth(i).contentFrame().locator('svg').textContent());
}
check(
  'AsciiDoc: Mermaid renders the old and the new diagram',
  /Diagram v1/.test(labels[0]) && /Diagram v2/.test(labels[1]),
  labels.map(l => l.match(/Diagram v\d/)?.[0]).join()
);
await page.waitForTimeout(500);
const codeHidden = await viewer.evaluate(v =>
  [...v.shadowRoot.querySelectorAll('.rd-diagram + pre')].map(p => p.hidden)
);
check('AsciiDoc: the diagram replaces its code', codeHidden.length === 2 && codeHidden.every(h => h), codeHidden.join());
await viewer.locator('.rd-diagram button.rd-source').nth(1).click();
check(
  'AsciiDoc: Show source shows the changed lines',
  await viewer.locator('.diff-cell.right .rd-diagram + pre .diff-code-line-add').isVisible()
);
await viewer.locator('.rd-diagram').nth(1).scrollIntoViewIfNeeded();
await page.screenshot({path: `${shots}/2-asciidoc-mermaid.png`});

// A cross reference goes to the section on the same side, and the URL of
// the page stays.
const before = page.url();
await viewer.locator('.diff-cell.right a[href="#_section_2"]').click();
await page.waitForTimeout(500);
const target = await viewer.evaluate(v => {
  const h = v.shadowRoot.querySelector('.diff-cell.right h2[id="_section_2"]');
  return h.getBoundingClientRect().top;
});
check('AsciiDoc: a cross reference scrolls to its section', target > 0 && target < 900, `top=${target}`);
check('AsciiDoc: a cross reference keeps the URL', page.url() === before, page.url());

// A comment from the rich diff goes to the first line of its block.
const s4 = viewer.locator('.diff-cell.right', {hasText: 'Text of section 4'});
await s4.scrollIntoViewIfNeeded();
await s4.hover();
await s4.locator('.add-comment-btn').click();
await s4.locator('gr-comment-thread').waitFor();
await page.waitForTimeout(500);
await page.keyboard.type('Comment from the rich diff');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(1500);
let drafts = (await rest('GET', `/changes/${id}/drafts`))['doc.adoc'] ?? [];
check(
  'AsciiDoc: the Comment button saves a draft on the block line',
  drafts.length === 1 && drafts[0].line === lineOf('Text of section 4') && drafts[0].patch_set === 3,
  JSON.stringify(drafts.map(d => [d.line, d.patch_set, d.message]))
);
check('AsciiDoc: the draft shows in its block', (await s4.locator('gr-comment-thread').count()) === 1);
await page.screenshot({path: `${shots}/3-asciidoc-comment.png`});

// The key "c" on a block makes one draft, on that block.
const s6 = viewer.locator('.diff-cell.right', {hasText: 'Text of section 6'});
await s6.scrollIntoViewIfNeeded();
await s6.hover();
await page.keyboard.press('c');
await s6.locator('gr-comment-thread').waitFor();
await page.waitForTimeout(500);
await page.keyboard.type('Comment with the key');
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(1500);
drafts = (await rest('GET', `/changes/${id}/drafts`))['doc.adoc'] ?? [];
check(
  'AsciiDoc: the key "c" makes one draft on the block line',
  drafts.length === 2 && drafts.some(d => d.line === lineOf('Text of section 6')),
  JSON.stringify(drafts.map(d => d.line))
);

// --- Navigation in the diff view keeps the rich diff mode, and Gerrit
// shows its own rich diff for Markdown, with the diagram.
await page.keyboard.press(']');
await page.waitForURL(/doc\.md$/);
await nativeViewer.waitFor();
check('navigation: Gerrit shows the rich diff of doc.md', await nativeViewer.isVisible());
check('navigation: the plugin button hides on doc.md', (await toggle.count()) === 0);
await nativeViewer.locator('code.language-mermaid').nth(1).scrollIntoViewIfNeeded();
const nativeDiagrams = nativeViewer.locator('.rd-diagram iframe');
await nativeDiagrams.nth(1).waitFor();
await nativeDiagrams.nth(1).contentFrame().locator('svg').waitFor();
check(
  'Markdown: Mermaid renders in the rich diff of Gerrit',
  /v2/.test(await nativeDiagrams.nth(1).contentFrame().locator('svg').textContent())
);
await page.screenshot({path: `${shots}/4-markdown-mermaid.png`});
// Patchset 3 against its parent has the 3 files. A reload ends the rich
// diff mode: switch it on again with the button of Gerrit.
await page.goto(`${url}/c/test/+/${id}/3/doc.md`);
await nativeToggle.click();
await nativeViewer.waitFor();
await page.keyboard.press(']');
await page.waitForURL(/main\.c$/);
await page.locator('gr-diff').waitFor();
await page.waitForTimeout(1000);
check('navigation: no button on main.c', (await toggle.count()) === 0);
check('navigation: the diff of main.c shows', !(await hostHidden()));
check('navigation: no AsciiDoc viewer on main.c', (await viewer.count()) === 0);
await page.keyboard.press('[');
await page.waitForURL(/doc\.md$/);
await page.keyboard.press('[');
await page.waitForURL(/doc\.adoc$/);
await viewer.locator('.diff-cell').first().waitFor();
check('navigation: doc.adoc comes back in the rich diff', await hostHidden());
await toggle.click();
await page.waitForTimeout(500);
check('Source diff shows the diff again', !(await hostHidden()) && (await viewer.count()) === 0);
check('Source diff: the button switches back', (await toggle.textContent()).includes('Rich diff'));

// --- The change page: the rich diff of Gerrit in the file list shows the
// diagram too.
await page.goto(`${url}/c/test/+/${id}/2..3`);
const mdRow = page.locator('gr-file-list .file-row', {hasText: 'doc.md'});
await mdRow.waitFor();
await mdRow.hover();
await mdRow.locator('gr-button.toggleRichMarkdown').click();
const listViewer = page.locator('gr-file-list gr-diff-markdown-viewer');
await listViewer.locator('.diff-cell').first().waitFor();
await listViewer.locator('code.language-mermaid').first().scrollIntoViewIfNeeded();
const listDiagram = listViewer.locator('.rd-diagram iframe').first();
await listDiagram.contentFrame().locator('svg').waitFor();
check(
  'change page: Mermaid renders in the rich diff of the file list',
  /Diagram v1/.test(await listDiagram.contentFrame().locator('svg').textContent())
);
await page.screenshot({path: `${shots}/5-change-page.png`});

// --- Unified view.
await rest('PUT', '/accounts/self/preferences', {diff_view: 'UNIFIED_DIFF'});
await openRich('2..3/doc.adoc');
const unified = await viewer.evaluate(v => ({
  added: v.shadowRoot.querySelectorAll('.unified-block.added').length,
  deleted: v.shadowRoot.querySelectorAll('.unified-block.deleted').length,
  grid: v.shadowRoot.querySelectorAll('.diff-grid').length,
}));
check('unified: the rows are blocks in one column', unified.grid === 0 && unified.added > 0 && unified.deleted > 0, JSON.stringify(unified));
await page.screenshot({path: `${shots}/6-asciidoc-unified.png`});
await rest('PUT', '/accounts/self/preferences', {diff_view: 'SIDE_BY_SIDE'});

// --- A new file: all blocks are added.
await openRich('2/doc.adoc');
const statuses = await viewer.evaluate(v => ({
  right: v.shadowRoot.querySelectorAll('.diff-cell.right.added').length,
  other: v.shadowRoot.querySelectorAll('.diff-cell.right:not(.added)').length,
}));
check('new file: each block is added', statuses.right > 0 && statuses.other === 0, JSON.stringify(statuses));

// --- Files that try to send requests. No request leaves the page, also
// from a Mermaid label or image shape.
const evilRequests = [];
const isEvil = r => r.url().includes('evil.example');
page.on('requestfinished', r => isEvil(r) && evilRequests.push(r.url()));
page.on('requestfailed', r => isEvil(r) && r.failure()?.errorText !== 'csp' && evilRequests.push(r.url()));
const mermaidLoads = [];
page.on('request', r => r.url().endsWith('/mermaid.min.js') && mermaidLoads.push(r.url()));

async function clickInDiagram(frames, selector) {
  for (let i = 0; i < (await frames.count()); i++) {
    const target = frames.nth(i).contentFrame().locator(selector);
    if (await target.count()) {
      await frames.nth(i).scrollIntoViewIfNeeded();
      await target.click({force: true});
      return true;
    }
  }
  return false;
}

// Renders all diagrams: each loads when it comes near the window.
async function scrollThrough() {
  for (let y = 0; y < 6000; y += 600) {
    await page.evaluate(top => window.scrollTo(0, top), y);
    await page.waitForTimeout(200);
  }
}

await openRich('4/evil.adoc');
await scrollThrough();
const evilFrames = viewer.locator('.rd-diagram iframe');
await evilFrames.first().contentFrame().locator('svg').waitFor();
await page.waitForTimeout(2000);
check('evil.adoc: the diagram with a link renders', await clickInDiagram(evilFrames, 'text=Click me'));
check('evil.adoc: the diagram with an image map renders', await clickInDiagram(evilFrames, 'img[usemap]'));
const fake = await viewer.evaluate(v =>
  [...v.shadowRoot.querySelectorAll('.cell-content .diff-cell, .cell-content [data-side]')].length
);
check('evil.adoc: passthrough HTML cannot fake a diff cell', fake === 0, `fake=${fake}`);
check('evil.adoc: Mermaid loads once for all diagrams', mermaidLoads.length === 1, `loads=${mermaidLoads.length}`);
mermaidLoads.length = 0;
await page.screenshot({path: `${shots}/7-evil-adoc.png`});

await page.goto(`${url}/c/test/+/${id}/4/evil.md`);
await nativeViewer.waitFor({timeout: 5000}).catch(async () => {
  await nativeToggle.click();
  await nativeViewer.waitFor();
});
await scrollThrough();
const evilMdFrames = nativeViewer.locator('.rd-diagram iframe');
await evilMdFrames.first().contentFrame().locator('svg').waitFor();
await page.waitForTimeout(2000);
check('evil.md: the diagram with a link renders', await clickInDiagram(evilMdFrames, 'text=Click me'));
await page.waitForTimeout(1000);
check('evil.md: Mermaid loads once for all diagrams', mermaidLoads.length === 1, `loads=${mermaidLoads.length}`);
check('evil: no request to the URLs in the files', evilRequests.length === 0, evilRequests.join(' '));
await page.screenshot({path: `${shots}/8-evil-md.png`});

// --- A deleted file: each block is deleted, and Gerrit shows no error.
await openRich('4..5/evil.adoc');
const deleted = await viewer.evaluate(v => ({
  left: v.shadowRoot.querySelectorAll('.diff-cell.left.deleted').length,
  right: v.shadowRoot.querySelectorAll('.diff-cell.right:not(.empty)').length,
}));
check('deleted file: each block is deleted', deleted.left > 0 && deleted.right === 0, JSON.stringify(deleted));
check('deleted file: no error dialog', !(await page.locator('dialog#errorModal').evaluate(d => d.open)));

// --- The sidebar of the old plugin version closes.
await rest('PUT', '/accounts/self/preferences', {diff_page_sidebar: 'plugin-renderer-diff'});
await page.goto(`${url}/c/test/+/${id}/3/doc.adoc`);
await toggle.waitFor();
await page.waitForTimeout(1500);
const prefs = await rest('GET', '/accounts/self/preferences');
check('the old sidebar closes', prefs.diff_page_sidebar === 'NONE', prefs.diff_page_sidebar);
check(
  'the old sidebar takes no space',
  (await page.locator('gr-diff-view .sidebarContents').count()) === 0
);

check('no page error', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
