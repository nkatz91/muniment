import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SIGNIN_HTML } from '../src/qtr-dash-workspace.mjs';

const site = new URL('../site/', import.meta.url);
test('all public pages have a keyboard bypass, unique main destination, language and help route', () => {
  for (const page of readdirSync(site).filter((name) => name.endsWith('.html'))) {
    const html = readFileSync(new URL(page, site), 'utf8');
    assert.match(html, /<html[^>]+lang="en"/, page);
    assert.match(html, /<a [^>]*href="#main"[^>]*>Skip to content<\/a>/, page);
    assert.equal(html.match(/<main\b[^>]*id="main"/g)?.length, 1, page);
    assert.match(html, /href="\/accessibility"/, page);
    for (const img of html.match(/<img\b[^>]*>/gi) || []) assert.match(img, /\salt="[^"]*"/, page);
  }
});
test('sign-in and recovery fields have labels, allow paste and announce errors', () => {
  for (const field of SIGNIN_HTML.match(/<input\b[^>]*>/g)) {
    const id = /\bid="([^"]+)"/.exec(field)?.[1];
    assert.ok(id && SIGNIN_HTML.includes(`for="${id}"`), field);
  }
  assert.doesNotMatch(SIGNIN_HTML, /onpaste\s*=/i);
  for (const form of SIGNIN_HTML.match(/<form id="(?:loginform|ownerreset)"[\s\S]*?<\/form>/g)) assert.match(form, /role="alert"/);
});
