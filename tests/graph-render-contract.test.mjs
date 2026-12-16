import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('guessed rebase annotation renderer, SVG layer and styles stay removed', () => {
  for (const name of ['app.js', 'index.html', 'style.css', 'bauhaus.css']) {
    const source = readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /rebaseLinks|rebaseLinkPath|rebase-link|rebase-label|copyGroups|namedCommit/, name);
  }
});

test('difference highlight rectangles and their layout padding stay removed in both themes', () => {
  for (const name of ['app.js', 'index.html', 'style.css', 'bauhaus.css']) {
    const source = readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /panelColor|panelHtml|panelPad|divOlder|id="panels"|class="glass|\.panels\b|\.glass\b/, name);
  }
});
