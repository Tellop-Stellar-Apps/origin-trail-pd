/**
 * The app's calls to its trail contract (`lib/stellar/trail.ts`), against the
 * kit's stand-in networks. Nothing reaches the network.
 *
 * Held here: each reading is checked part by part; a trail is told by its own
 * stops, and one that contradicts itself is refused; an empty note goes to the
 * contract and comes back as an empty note; a call that needs another wallet's
 * signature never reaches the wallet; refusals keep their numbers; a slow
 * network never writes a second stop.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';

import { list, record, text, times, u32 } from './fixtures/press/answers.mjs';
import { browser, standInNetwork } from './fixtures/press/page.mjs';
import {
  BENEFICIARY,
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scU64,
  simulationError,
  simulationSuccess,
  sourceAccountSignatureEntry,
} from './fixtures/stellar/fake-network.mjs';

const trail = await import('../lib/stellar/trail.ts');
const { LISTED_MOST, MAKERS_MOST, NO_MAKER_ROLE, STOPS_MOST, STOP_KINDS, TRAIL_REFUSALS } = trail;

const ME = WALLET.publicKey();
const ADA = FRIEND.publicKey();
const OWNER = BENEFICIARY.publicKey();
const SECONDS = 1_798_100_000;
const VOID = xdr.ScVal.scvVoid();

const makerAnswer = (wallet, name, place = `${name}’s place`) => record({ wallet: scAddress(wallet), name: text(name), place: text(place) });
const ada = makerAnswer(ADA, 'Ada');
const me = makerAnswer(ME, 'Me');
const kind = (name) => u32(STOP_KINDS.indexOf(name));
const overviewAnswer = (changed = {}) =>
  record({ organizer: scAddress(OWNER), group_name: text('Olive Hill Makers'), maker_count: u32(2), product_count: u32(3), newest: u32(7), ...changed });
/** Product 7, which Ada started and handed over. */
const productAnswer = (changed = {}) =>
  record({ number: u32(7), before: u32(2), name: text('Olive oil'), holder: scAddress(ME), stop_count: u32(3), closed: scBool(false), ...changed });
const numbered = (number, before = 0, holder = ADA) => productAnswer({ number: u32(number), before: u32(before), holder: scAddress(holder) });
/** A stop that Ada describes. */
const stopAnswer = (changed = {}) =>
  record({ kind: kind('grown'), by: ada, to: list([]), place: text('Ayvalık'), note: text(''), time: scU64(SECONDS), ...changed });
const moved = (name, by, to, changed = {}) => stopAnswer({ kind: kind(name), by, to: list([to]), place: text(''), ...changed });
const JOURNEY = [stopAnswer({ note: text('Picked by hand') }), moved('handedOver', ada, me), stopAnswer({ kind: kind('packed'), by: me })];

/** Runs `check` on a network that answers every trial run by `answer(call)`, and gives the calls it was asked. */
async function onNetwork(answer, check) {
  const network = installFakeNetwork();
  const asked = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET));
  network.rpc('simulateTransaction', ({ transaction }) => {
    const call = invocationOf(readBack(transaction));
    asked.push({ name: call.name, args: call.args.map(scValToNative) });
    const value = answer(call);
    return value instanceof xdr.ScVal ? simulationSuccess(value) : value;
  });
  try {
    await check(network);
  } finally {
    network.restore();
  }
  assert.deepEqual(network.unexpected, []);
  return asked;
}

const UNEXPECTED = { ok: false, reason: 'unexpected-answer' };
const INVALID = { ok: false, reason: 'invalid-value' };

/** `read` answers `unexpected-answer` for each of these answers. */
async function refusesEach(read, answers) {
  for (const [what, answer] of answers) {
    await onNetwork(typeof answer === 'function' ? answer : () => answer, async () => assert.deepEqual(await read(), UNEXPECTED, what));
  }
}

/** Each wrong part in turn, in an answer that is right otherwise. */
const eachWrong = (answer, wrong) =>
  Object.entries(wrong).flatMap(([name, values]) => values.map((value, at) => [`${name} ${at}`, answer({ [name]: value })]));

const readTrail = (number = 7) => trail.readTrail(CONTRACT_ID, number, ENDPOINTS);
/** The network's answers for one product: the product itself, and its stops. */
const trailOf = (stops, product = productAnswer()) => ({ name }) => (name === 'stops' ? list(stops) : product);

test('the contract and this file agree on every limit, kind and refusal number', () => {
  const source = readFileSync(new URL('../contracts/trail/src/lib.rs', import.meta.url), 'utf8');
  const limit = (name) => Number(new RegExp(`const ${name}: u32 = ([\\d_]+);`, 'u').exec(source)[1].replaceAll('_', ''));
  assert.deepEqual(
    ['MOST_MAKERS', 'MOST_STOPS', 'MOST_LISTED', 'MOST_NAME_BYTES', 'MOST_PLACE_BYTES', 'MOST_PRODUCT_BYTES', 'MOST_NOTE_BYTES', 'MOST_NUMBER'].map(limit),
    [MAKERS_MOST, STOPS_MOST, LISTED_MOST, trail.NAME_MOST_BYTES, trail.PLACE_MOST_BYTES, trail.PRODUCT_MOST_BYTES, trail.NOTE_MOST_BYTES, trail.NUMBER_MOST],
  );
  const lower = (name) => name[0].toLowerCase() + name.slice(1);
  const refusals = [...source.matchAll(/^ {4}([A-Z]\w+) = (9\d\d),$/gmu)].map(([, name, number]) => [lower(name), Number(number)]);
  assert.equal(refusals.length, 16);
  assert.deepEqual(Object.fromEntries(refusals.filter(([, number]) => number > 900)), { ...TRAIL_REFUSALS });
  const kinds = [...source.matchAll(/^ {4}([A-Z]\w+) = (\d),$/gmu)];
  assert.deepEqual(kinds.map(([, name]) => lower(name)), [...STOP_KINDS]);
  assert.deepEqual(kinds.map(([, , number]) => Number(number)), [...STOP_KINDS.keys()]);
});

/* ---- Readings ---- */

test('the group and its makers are one reading each', async () => {
  const asked = await onNetwork(({ name }) => (name === 'overview' ? overviewAnswer() : list([ada, me])), async () => {
    const overview = { organizer: OWNER, groupName: 'Olive Hill Makers', makerCount: 2, productCount: 3, newest: 7 };
    assert.deepEqual(await trail.readOverview(CONTRACT_ID, ENDPOINTS), { ok: true, overview });
    const makers = [{ wallet: ADA, name: 'Ada', place: 'Ada’s place' }, { wallet: ME, name: 'Me', place: 'Me’s place' }];
    assert.deepEqual(await trail.readMakers(CONTRACT_ID, ENDPOINTS), { ok: true, makers });
  });
  assert.deepEqual(asked, [{ name: 'overview', args: [] }, { name: 'makers', args: [] }]);
  await refusesEach(() => trail.readOverview(CONTRACT_ID, ENDPOINTS), [
    ['nothing', VOID],
    ...eachWrong(overviewAnswer, {
      organizer: [text('a wallet')],
      group_name: [VOID, text('x'.repeat(41))],
      maker_count: [u32(MAKERS_MOST + 1)],
      product_count: [scBool(true)],
      newest: [scBool(true), u32(1_000_000)],
    }),
  ]);
  await refusesEach(() => trail.readMakers(CONTRACT_ID, ENDPOINTS), [
    ['not a list', ada],
    ['a long name', list([makerAnswer(ADA, 'x'.repeat(41), 'Izmir')])],
    ['a long place', list([makerAnswer(ADA, 'Ada', 'x'.repeat(41))])],
    ['a place that is too long', list([makerAnswer(ADA, 'Ada', 'x'.repeat(41))])],
    ['too many', list(Array.from({ length: MAKERS_MOST + 1 }, () => ada))],
  ]);
});

test('products come newest first, and any wrong part is an unexpected answer', async () => {
  const asked = await onNetwork(() => list([numbered(7, 300), numbered(300)]), async () => {
    const reading = await trail.readProducts(CONTRACT_ID, 9, ENDPOINTS);
    assert.deepEqual(reading.products[0], { number: 7, before: 300, name: 'Olive oil', holder: ADA, stopCount: 3, closed: false });
    assert.deepEqual(reading.products.map(({ number }) => number), [7, 300]);
  });
  assert.deepEqual(asked, [{ name: 'products', args: [9, LISTED_MOST] }]);
  const read = () => trail.readProducts(CONTRACT_ID, 9, ENDPOINTS);
  const wrong = {
    number: [u32(0), u32(1_000_000)],
    before: [u32(1_000_000), VOID],
    name: [VOID, text('x'.repeat(61))],
    holder: [text('a wallet')],
    stop_count: [u32(0), u32(STOPS_MOST + 1)],
    closed: [u32(1)],
  };
  await refusesEach(read, [
    ['not a list', productAnswer()],
    ['a product that the one above it does not name', list([numbered(7, 2), numbered(3)])],
    ['one after the first', list([numbered(7), numbered(3)])],
    ...eachWrong(productAnswer, wrong).map(([what, product]) => [what, list([product])]),
  ]);
  const long = Array.from({ length: LISTED_MOST + 1 }, (_, at) => numbered(40 - at, 39 - at));
  await refusesEach(() => trail.readProducts(CONTRACT_ID, 0, ENDPOINTS), [['too many', list(long)]]);
  for (const before of [-1, 1.5, '3']) assert.deepEqual(await trail.readProducts(CONTRACT_ID, before, ENDPOINTS), INVALID);
});

test('words that read as nothing hide only themselves: the list, the trail and the makers are still read', async () => {
  // Three bytes that the contract takes for a text, and that a text reader drops.
  const blank = text(Buffer.from([0xef, 0xbb, 0xbf]));
  const named = record({ wallet: scAddress(ADA), name: blank, place: blank });
  await onNetwork(() => list([productAnswer({ name: blank, before: u32(3) }), numbered(3)]), async () => {
    assert.deepEqual((await trail.readProducts(CONTRACT_ID, 0, ENDPOINTS)).products?.map(({ name }) => name), ['', 'Olive oil']);
  });
  await onNetwork(trailOf([stopAnswer({ by: named, place: blank }), moved('handedOver', named, me)]), async () => {
    assert.deepEqual((await readTrail()).trail?.stops.map(({ place }) => place), ['', '']);
  });
  await onNetwork(() => list([named, me]), async () => assert.equal((await trail.readMakers(CONTRACT_ID, ENDPOINTS)).makers?.length, 2));
});

test('a wallet’s products are looked for in the newest hundred, and then further back', async () => {
  // Of 130 products, every seventh is mine.
  const page = ({ args }) => {
    const [before, most] = args.map(scValToNative);
    const newest = before === 0 ? 130 : before - 1;
    const numbers = Array.from({ length: Math.min(most, newest) }, (_, at) => newest - at);
    return list(numbers.map((number) => numbered(number, number - 1, number % 7 === 0 ? ME : ADA)));
  };
  const sevens = (from, to) => Array.from({ length: 130 }, (_, at) => 130 - at).filter((number) => number % 7 === 0 && number <= from && number >= to);
  const asked = await onNetwork(page, async () => {
    const first = await trail.readHeldProducts(CONTRACT_ID, ME, 0, ENDPOINTS);
    assert.deepEqual([first.products.map(({ number }) => number), first.next], [sevens(130, 31), 31]);
    const rest = await trail.readHeldProducts(CONTRACT_ID, ME, first.next, ENDPOINTS);
    assert.deepEqual([rest.products.map(({ number }) => number), rest.next], [sevens(30, 1), null]);
  });
  assert.deepEqual(asked.map(({ args }) => args[0]), [0, 111, 91, 71, 51, 31, 11]);
  await onNetwork(() => list([]), async () => {
    assert.deepEqual(await trail.readHeldProducts(CONTRACT_ID, ME, 0, ENDPOINTS), { ok: true, products: [], next: null });
  });
  await onNetwork(() => list([numbered(20), numbered(20)]), async () => assert.deepEqual(await trail.readHeldProducts(CONTRACT_ID, ME, 0, ENDPOINTS), UNEXPECTED));
  assert.deepEqual(await trail.readHeldProducts(CONTRACT_ID, 'nobody', 0, ENDPOINTS), { ok: false, reason: 'invalid-address' });
});

test('a trail gives each stop with its writer, and an empty note stays empty', async () => {
  const asked = await onNetwork(trailOf(JOURNEY), async () => {
    const reading = await readTrail();
    const time = SECONDS * 1000;
    const Ada = { wallet: ADA, name: 'Ada', place: 'Ada’s place' };
    const Me = { wallet: ME, name: 'Me', place: 'Me’s place' };
    assert.deepEqual(reading, {
      ok: true,
      trail: {
        number: 7,
        before: 2,
        name: 'Olive oil',
        holder: ME,
        stopCount: 3,
        closed: false,
        stops: [
          { kind: 'grown', by: Ada, to: null, place: 'Ayvalık', note: 'Picked by hand', time },
          { kind: 'handedOver', by: Ada, to: Me, place: '', note: '', time },
          { kind: 'packed', by: Me, to: null, place: 'Ayvalık', note: '', time },
        ],
      },
    });
  });
  assert.deepEqual(asked.map(({ name, args }) => [name, args]).sort(), [['product', [7]], ['stops', [7]]]);
  await onNetwork(({ name }) => (name === 'stops' ? list([]) : VOID), async () => assert.deepEqual(await readTrail(), { ok: true, trail: null }));
  assert.deepEqual(await readTrail(1.5), INVALID);
});

test('the stops tell the holder and the end, also when a stop lands between the two readings', async () => {
  const group = makerAnswer(OWNER, 'Olive Hill Makers', '');
  const rescued = [stopAnswer(), moved('rescued', group, me)];
  const sold = stopAnswer({ kind: kind('sold'), by: me });
  const answers = [
    [[stopAnswer()], ADA, false],
    [rescued, ME, false],
    [[...rescued, sold], ME, true],
    [[...rescued, moved('handedOver', me, ada)], ADA, false],
  ];
  // The product reading is from before those stops: one stop, held by Ada, open.
  const earlier = productAnswer({ stop_count: u32(1), holder: scAddress(ADA) });
  for (const [stops, holder, closed] of answers) {
    await onNetwork(trailOf(stops, earlier), async () => {
      const { trail: found } = await readTrail();
      assert.deepEqual([found.holder, found.closed, found.stopCount], [holder, closed, stops.length]);
    });
  }
});

test('a trail with any wrong part, or one that contradicts itself, is an unexpected answer', async () => {
  const only = (stop) => trailOf([stop]);
  const wrong = {
    kind: [u32(8), text('grown')],
    by: [scAddress(ADA), makerAnswer(ADA, 'x'.repeat(41), 'Izmir'), makerAnswer(ADA, 'Ada', 'x'.repeat(41))],
    to: [VOID, list([me]), scAddress(ME)],
    place: [VOID, text('x'.repeat(41))],
    note: [text('x'.repeat(121)), VOID],
    time: [u32(1), scU64('18446744073709551615')],
  };
  const sold = stopAnswer({ kind: kind('sold') });
  await refusesEach(readTrail, [
    ...eachWrong(stopAnswer, wrong).map(([what, stop]) => [what, only(stop)]),
    ['no stop', trailOf([])],
    ['another product', trailOf(JOURNEY, numbered(8))],
    ['a hand over to nobody', trailOf([stopAnswer(), stopAnswer({ kind: kind('handedOver'), place: text('') })])],
    ['a hand over to two', trailOf([stopAnswer(), moved('handedOver', ada, me, { to: list([me, me]) })])],
    ['a hand over with a place of its own', trailOf([stopAnswer(), moved('handedOver', ada, me, { place: text('Izmir') })])],
    ['a stop of someone who does not hold it', trailOf([stopAnswer(), stopAnswer({ by: me })])],
    ['a stop after "sold"', trailOf([sold, stopAnswer()])],
    ['too many stops', trailOf(Array.from({ length: STOPS_MOST + 1 }, () => stopAnswer()))],
  ]);
});

/* ---- Plain rules ---- */

test('texts are counted in bytes, and only a note may be empty', () => {
  const fits = (words) => trail.textFits(words, 40);
  assert.deepEqual(['', '  ', 'a', 'x'.repeat(40), 'x'.repeat(41), 'ş'.repeat(20), 'ş'.repeat(21)].map(fits), [false, false, true, true, false, true, false]);
  assert.deepEqual(['', 'x'.repeat(120), 'x'.repeat(121), 'ğ'.repeat(61)].map(trail.noteFits), [true, true, false, false]);
});

test('the last three places are kept, as the contract keeps them', () => {
  const kinds = ['sent', 'handedOver', 'rescued', 'sold'];
  const rooms = [26, 27, 28, 29, 30].map((count) => kinds.filter((name) => trail.hasRoom(name, count)));
  assert.deepEqual(rooms, [kinds, kinds.slice(1), kinds.slice(2), ['sold'], []]);
});

/* ---- Changes ---- */

const FIRST = { number: 4207, name: 'Zeytinyağı', kind: 'grown', place: 'Ayvalık', note: '' };
const STOP = { kind: 'sold', place: 'Pazar', note: 'Son kavanoz' };
const ADA_MAKER = { wallet: ADA, name: 'Ada', place: 'Ayvalık' };
const CHANGES = [
  ['allow', (...rest) => trail.allowMaker(CONTRACT_ID, ME, ADA_MAKER, ...rest), [ADA, 'Ada', 'Ayvalık']],
  ['stop_allowing', (...rest) => trail.stopAllowing(CONTRACT_ID, ME, ADA, ...rest), [ADA]],
  ['rescue', (...rest) => trail.rescueProduct(CONTRACT_ID, ME, 7, ADA, ...rest), [7, ADA]],
  // The empty note goes to the contract as an empty text.
  ['start_product', (...rest) => trail.startProduct(CONTRACT_ID, ME, FIRST, ...rest), [ME, 4207, 'Zeytinyağı', 0, 'Ayvalık', '']],
  ['add_stop', (...rest) => trail.addStop(CONTRACT_ID, ME, 7, STOP, ...rest), [ME, 7, 5, 'Pazar', 'Son kavanoz']],
  ['hand_over', (...rest) => trail.handOver(CONTRACT_ID, ME, 7, ADA, ...rest), [ME, 7, ADA]],
];

/** The connected wallet on the stand-in network of the press tests; `calls` are the trial runs' calls in order. */
async function inBrowser(check) {
  const calls = [];
  const network = standInNetwork(({ name, args }) => {
    calls.push({ name, args: args.map(scValToNative) });
    return VOID;
  });
  try {
    browser().openTab();
    await check(network, calls);
  } finally {
    network.restore();
  }
}

for (const [name, change, args] of CHANGES) {
  test(`${name}: one call with one approval, and on a slow network a second press sends no second one`, async () => {
    await inBrowser(async ({ state }, calls) => {
      const stages = [];
      const end = await change((stage) => stages.push(stage));
      assert.equal(end.ok, true);
      assert.deepEqual(calls, [{ name, args }]);
      assert.deepEqual([...new Set(stages)], ['preparing', 'approving', 'sending']);
      assert.equal(state.approvals, 1);
    });
    await inBrowser(async (network) => {
      network.state.slow = true;
      const first = await change();
      const second = await change();
      assert.deepEqual([first.reason, second.reason], ['still-pending', 'another-change']);
      assert.equal(second.hash, first.hash);
      network.land();
      assert.equal(times(network.state, name), 1);
      assert.equal(network.state.approvals, 1);
    });
  });
}

test('what the contract would refuse for its size is refused before the network is asked', async () => {
  const nothing = { ...INVALID, hash: null };
  const nobody = { ok: false, reason: 'invalid-address', hash: null };
  await inBrowser(async ({ state }, calls) => {
    for (const wrong of [{ number: 0 }, { number: 1_000_000 }, { name: '' }, { name: 'x'.repeat(61) }, { kind: 'grew' }, { place: ' ' }, { place: 'x'.repeat(41) }, { note: 'x'.repeat(121) }]) {
      assert.deepEqual(await trail.startProduct(CONTRACT_ID, ME, { ...FIRST, ...wrong }), nothing);
      if (!('name' in wrong) && !('number' in wrong)) assert.deepEqual(await trail.addStop(CONTRACT_ID, ME, 7, { ...STOP, ...wrong }), nothing);
    }
    for (const wrong of [{ name: '' }, { name: 'x'.repeat(41) }, { place: '' }]) {
      assert.deepEqual(await trail.allowMaker(CONTRACT_ID, ME, { ...ADA_MAKER, ...wrong }), nothing);
    }
    assert.deepEqual(await trail.addStop(CONTRACT_ID, ME, 1.5, STOP), nothing);
    assert.deepEqual(await trail.handOver(CONTRACT_ID, ME, -1, ADA), nothing);
    assert.deepEqual(await trail.rescueProduct(CONTRACT_ID, ME, -1, ADA), nothing);
    // A contract's address could never sign the next stop here.
    for (const to of ['nobody', CONTRACT_ID]) {
      assert.deepEqual(await trail.allowMaker(CONTRACT_ID, ME, { ...ADA_MAKER, wallet: to }), nobody);
      assert.deepEqual(await trail.handOver(CONTRACT_ID, ME, 7, to), nobody);
      assert.deepEqual(await trail.rescueProduct(CONTRACT_ID, ME, 7, to), nobody);
    }
    assert.deepEqual(await trail.stopAllowing(CONTRACT_ID, ME, 'nobody'), nobody);
    assert.deepEqual(calls, []);
    assert.equal(state.approvals, 0);
  });
});

test('a refusal keeps its number, the contract’s own or the roles’', async () => {
  for (const [name, change] of CHANGES) {
    for (const code of [...Object.values(TRAIL_REFUSALS), NO_MAKER_ROLE]) {
      await onNetwork(
        () => simulationError(`Error(Contract, #${code})`),
        async () => assert.deepEqual(await change(undefined, ENDPOINTS), { ok: false, reason: 'call-refused', code, hash: null }, `${name} ${code}`),
      );
    }
  }
});

test('the organizer’s changes from another wallet end before the wallet opens', async () => {
  const byOwner = ({ name, args }) => {
    const entry = sourceAccountSignatureEntry(CONTRACT_ID, name, args);
    const who = new xdr.SorobanAddressCredentials({
      address: new Address(OWNER).toScAddress(),
      nonce: new xdr.Int64(7),
      signatureExpirationLedger: 0,
      signature: VOID,
    });
    entry.credentials(xdr.SorobanCredentials.sorobanCredentialsAddress(who));
    return simulationSuccess(VOID, { authEntries: [entry] });
  };
  for (const [name, change] of CHANGES.slice(0, 3)) {
    const stages = [];
    await onNetwork(byOwner, async () => {
      const end = await change((stage) => stages.push(stage), ENDPOINTS);
      assert.deepEqual(end, { ok: false, reason: 'needs-another-signature', hash: null }, name);
    });
    assert.deepEqual(stages, ['preparing'], name);
  }
});
