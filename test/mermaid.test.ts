// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {renderDiagrams} from '../src/mermaid';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function frameOf(root: ParentNode) {
  const frame = root.querySelector('iframe')!;
  const key = /key: "([^"]+)"/.exec(frame.srcdoc)![1];
  const send = (data: object) =>
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {rendererDiff: true, key, ...data},
        source: frame.contentWindow,
      })
    );
  return {frame, send};
}

describe('renderDiagrams', () => {
  let root: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('window.mermaid = {};', {status: 200}))
    );
    root = document.createElement('div');
    root.innerHTML = '<p>x</p><pre><code class="language-mermaid">graph TD\nA--&gt;B</code></pre>';
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  test('renders a diagram in a sandboxed frame before the code block', async () => {
    renderDiagrams(root);
    await flush();
    const holder = root.querySelector('pre')!.previousElementSibling!;
    expect(holder.className).toBe('rd-diagram');
    const {frame} = frameOf(root);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.srcdoc).toContain('"graph TD\\nA-->B"');
    expect(frame.srcdoc).toContain('window.mermaid = {};');
  });

  test('hides the code block when the diagram renders, and shows it on request', async () => {
    renderDiagrams(root);
    await flush();
    const pre = root.querySelector('pre')!;
    expect(pre.hidden).toBe(false);
    const {frame, send} = frameOf(root);
    send({height: 42});
    expect(frame.style.height).toBe('42px');
    expect(pre.hidden).toBe(true);
    const button = root.querySelector<HTMLButtonElement>('button.rd-source')!;
    expect(button.textContent).toBe('Show source');
    button.click();
    expect(pre.hidden).toBe(false);
    expect(button.textContent).toBe('Hide source');
  });

  test('ignores a message without the key of the frame', async () => {
    renderDiagrams(root);
    await flush();
    const {frame} = frameOf(root);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {rendererDiff: true, key: 'other', height: 42},
        source: frame.contentWindow,
      })
    );
    expect(frame.style.height).toBe('0px');
  });

  test('keeps a diagram whose source did not change', async () => {
    renderDiagrams(root);
    await flush();
    const frame = root.querySelector('iframe');
    renderDiagrams(root);
    await flush();
    expect(root.querySelectorAll('.rd-diagram')).toHaveLength(1);
    expect(root.querySelector('iframe')).toBe(frame);
  });

  test('renders again when the source changes, and stops when the block is no diagram', async () => {
    renderDiagrams(root);
    await flush();
    const {send} = frameOf(root);
    send({height: 42});
    const code = root.querySelector('code')!;
    code.textContent = 'graph LR\nC-->D';
    renderDiagrams(root);
    await flush();
    expect(root.querySelectorAll('.rd-diagram')).toHaveLength(1);
    expect(root.querySelector('iframe')!.srcdoc).toContain('graph LR');
    expect(root.querySelector('pre')!.hidden).toBe(false);
    code.className = 'language-c';
    renderDiagrams(root);
    expect(root.querySelectorAll('.rd-diagram')).toHaveLength(0);
  });

  test('shows an error and keeps the code block if the frame fails', async () => {
    renderDiagrams(root);
    await flush();
    frameOf(root).send({error: 'Parse error'});
    expect(root.querySelector('.rd-error')!.textContent).toBe('Cannot render the diagram: Parse error');
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelector('pre')!.hidden).toBe(false);
  });

  test('renders an AsciiDoc [mermaid] block', async () => {
    root.innerHTML = '<div class="literalblock mermaid"><div class="content"><pre>graph TD</pre></div></div>';
    renderDiagrams(root);
    await flush();
    expect(root.querySelector('.content > .rd-diagram + pre')).not.toBeNull();
  });
});
