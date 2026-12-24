/**
 * The page as the server draws it, before and after publishing, with nothing
 * asked of the network; the example's own trail; and the app's words in
 * English and in Turkish.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { productOf, trailContract } from './fixtures/press/answers.mjs';
import { standInNetwork } from './fixtures/press/page.mjs';
import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { t } = await import('../lib/i18n/index.js');
const { NAME_MOST_BYTES, PLACE_MOST_BYTES, PRODUCT_MOST_BYTES, noteFits, readWaitingProducts, textFits } = await import('../lib/stellar/trail.ts');
const { BeforePublishing, exampleTrail } = await import('../app/before-publishing.tsx');
const { pickNumber, productNumber } = await import('../app/product-number.ts');
const { TrailMap } = await import('../app/trail-map.tsx');
const { holderOf, named } = await import('../app/trail-words.ts');
const { default: Page } = await import('../app/page.tsx');

const root = fileURLToPath(new URL('../', import.meta.url));
const wordsOf = (locale) => JSON.parse(readFileSync(`${root}lib/i18n/locales/${locale}.json`, 'utf8'));
const plain = (html) => html.replaceAll(/<!--.*?-->/gu, '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

/** Draws as the server does, and holds that nothing was asked or written to the console meanwhile. */
function drawn(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return plain(renderToString(element));
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual([network.requests, quiet.seen], [[], []]);
  }
}

test('before publishing: a trail of five stops, marked as an example, and what to fill in', () => {
  for (const locale of ['en', 'tr']) {
    const page = drawn(createElement(BeforePublishing, { locale }));
    for (const key of ['trail.example.badge', 'trail.example.words', 'trail.example.product', 'trail.state.sold', 'trail.honest.shows', 'trail.honest.cannot', 'guide.title', 'stellarValue.trail.owner', 'stellarValue.trail.group_name']) {
      assert.ok(page.includes(t(key, locale)), `${locale} ${key}`);
    }
    assert.equal(page.split('class="way-mark ').length - 1, 5);
    // The made-up wallets lead nowhere, and nothing here can read or write a trail.
    assert.ok(!page.includes('stellar.expert') && !page.includes(t('trail.find.action', locale)) && !page.includes(t('trail.next.action', locale)));
  }
});

test('the example keeps the contract’s own rules: only the holder writes, and every text fits', () => {
  for (const locale of ['en', 'tr']) {
    const trail = exampleTrail(locale);
    let holder = trail.stops[0].by.wallet;
    let last = 0;
    for (const { by, to, place, note, time } of trail.stops) {
      assert.equal(by.wallet, holder);
      assert.ok(time > last && textFits(by.name, NAME_MOST_BYTES) && textFits(by.place, PLACE_MOST_BYTES) && textFits(to === null ? place : to.place, PLACE_MOST_BYTES) && noteFits(note));
      holder = to?.wallet ?? holder;
      last = time;
    }
    assert.deepEqual([trail.holder, holderOf(trail).wallet, trail.stops.at(-1).kind, textFits(trail.name, PRODUCT_MOST_BYTES)], [holder, holder, 'sold', true]);
  }
});

test('the first page shows the example with no record, and the number field once Tellop has written one', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'origin-trail-'));
  const here = process.cwd();
  try {
    process.chdir(folder);
    const before = drawn(await Page({}));
    for (const key of ['app.title', 'app.tagline', 'stellar.testNetwork', 'stellar.testMoneyApp', 'trail.example.badge', 'trail.how.number', 'trail.how.cleared']) assert.ok(before.includes(t(key, 'en')), key);
    assert.ok(before.includes('data-tellop-app-marker="ok"') && !before.includes(t('trail.find.label', 'en')));
    mkdirSync('stellar/contracts', { recursive: true });
    writeFileSync('stellar/contracts/trail.json', JSON.stringify({ contractId: CONTRACT_ID, publishedAt: '2026-12-01T09:00:00Z', wasmSha256: 'a'.repeat(64), checked: false }));
    const after = drawn(await Page({ searchParams: Promise.resolve({ product: '7' }) }));
    assert.ok(after.includes(t('trail.find.label', 'en')) && after.includes(t('trail.makers.title', 'en')) && !after.includes(t('trail.example.badge', 'en')));
  } finally {
    process.chdir(here);
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a product’s number: digits alone, from 1 to the contract’s last one', () => {
  const read = ['7', ' 12 ', '999999', '1000000', '0', '', '-1', '+1', '1.0', '1e3', '٧', '0x1', '7 8'].map(productNumber);
  assert.deepEqual(read, [7, 12, 999_999, null, null, null, null, null, null, null, null, null, null]);
});

test('a new product’s number has four digits, and more once the group has a thousand products', () => {
  const random = crypto.getRandomValues;
  const pick = (value, count) => {
    crypto.getRandomValues = (list) => list.fill(value);
    return pickNumber(count);
  };
  try {
    assert.deepEqual([pick(0, 0), pick(8_999, 0), pick(9_000, 999), pick(0, 1_000), pick(989_999, 5_000)], [1_000, 9_999, 1_000, 10_000, 999_999]);
  } finally {
    crypto.getRandomValues = random;
  }
});

test('another person’s words are drawn as plain words, and no note leaves no empty line', () => {
  const by = { wallet: WALLET.publicKey(), name: '<b>me</b>', place: '\u202Egrove' };
  const stop = { kind: 'grown', by, to: null, place: by.place, note: '<script>1</script>', time: 1_798_100_000_000 };
  const draw = (stops, links = true) => drawn(createElement(TrailMap, { holderAllowed: true, links, locale: 'en', trail: { number: 1, name: 'x', holder: by.wallet, stopCount: stops.length, closed: false, stops } }));
  const page = draw([stop]);
  assert.ok(page.includes('&lt;b&gt;me&lt;/b&gt;') && page.includes('&lt;script&gt;') && !page.includes('<script>'));
  assert.ok(page.includes(`https://stellar.expert/explorer/testnet/account/${by.wallet}`));
  // A note stands in quotation marks: it is the maker's, and never the page's own voice.
  assert.ok(page.includes('<q>&lt;script&gt;1&lt;/script&gt;</q>'));
  // A name cannot leave its place in a sentence and turn the rest round.
  assert.equal(named('A\u2069\u202Eda'), '\u2068Ada\u2069');
  const bare = draw([{ ...stop, note: '  ' }], false);
  assert.ok(!bare.includes('way-note') && !bare.includes('stellar.expert'));
});

test('the products that wait for the organizer: open ones of a holder who is not allowed, further back too', async () => {
  const [me, gone] = [WALLET, FRIEND].map((one, at) => ({ wallet: one.publicKey(), name: `Maker ${at}`, place: 'Hill' }));
  const products = Array.from({ length: 130 }, (_, at) => productOf(`Oil ${at + 1}`, at === 4 || at === 119 || at === 120 ? gone : me, at === 120 ? [['grown'], ['sold']] : [['grown']]));
  const network = standInNetwork(trailContract({ organizer: BENEFICIARY.publicKey(), makers: [me], products }));
  try {
    const numbers = ({ products: found, next }) => [found.map(({ number }) => number), next];
    assert.deepEqual(numbers(await readWaitingProducts(CONTRACT_ID)), [[120], 31]);
    assert.deepEqual(numbers(await readWaitingProducts(CONTRACT_ID, 31)), [[5], null]);
  } finally {
    network.restore();
  }
});

test('the app’s own words: the same names in both languages, each used, each with the same places to fill', () => {
  const [en, tr] = [wordsOf('en'), wordsOf('tr')];
  const own = Object.keys(en).filter((key) => key.startsWith('trail.'));
  assert.deepEqual(Object.keys(tr).filter((key) => key.startsWith('trail.')).sort(), [...own].sort());
  const code = readdirSync(`${root}app`).filter((name) => /\.tsx?$/u.test(name)).map((name) => readFileSync(`${root}app/${name}`, 'utf8')).join('\n');
  const places = (words) => (words.match(/\{\w+\}/gu) ?? []).sort();
  for (const key of own) {
    assert.ok(code.includes(`t('${key}'`), `${key} is used`);
    assert.deepEqual(places(tr[key]), places(en[key]), key);
    assert.notEqual(tr[key], en[key], `${key} is written in Turkish`);
  }
});

test('the page promises nothing about a product, in either language', () => {
  const promises = {
    en: /\b(real|genuine|original|authentic|safe|safety|health\w*|guarantee\w*|certif\w*|verif\w*|proof|proves?)\b/iu,
    tr: /gerçek|orijinal|güven|garanti|onayl|doğrulan|sertifika|sağlık|kanıt/iu,
  };
  for (const [locale, promise] of Object.entries(promises)) {
    const words = wordsOf(locale);
    for (const key of Object.keys(words)) {
      if (!key.startsWith('trail.') && !key.startsWith('stellarValue.') && !['app.title', 'app.tagline', 'wallet.introStart'].includes(key)) continue;
      assert.ok(!promise.test(words[key]), `${locale} ${key}: ${words[key]}`);
      if (key.startsWith('stellarValue.')) assert.ok([...words[key]].length <= 160, `${locale} ${key} is short enough for Tellop to show`);
    }
  }
});
