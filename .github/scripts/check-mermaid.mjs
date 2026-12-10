import { JSDOM } from 'jsdom';
import fs from 'fs';
const dom = new JSDOM('<!DOCTYPE html><body></body>');
global.window = dom.window; global.document = dom.window.document;
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
global.DOMParser = dom.window.DOMParser; global.Element = dom.window.Element;
const mermaid = (await import('mermaid')).default;
mermaid.initialize({ startOnLoad: false });
for (const f of process.argv.slice(2)) {
  const s = fs.readFileSync(f, 'utf8');
  const blocks = [...s.matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1]);
  for (let i = 0; i < blocks.length; i++) {
    try { await mermaid.parse(blocks[i]); console.log(f, i, 'OK', blocks[i].split('\n')[0]); }
    catch (e) { process.exitCode = 1; console.log(f, i, 'ERR', blocks[i].split('\n')[0], String(e.message || e).slice(0, 300)); }
  }
}
