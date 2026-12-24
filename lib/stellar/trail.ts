/**
 * The app's calls to its `trail` contract (`contracts/trail/`): the products of
 * a group of makers, each with a trail of stops that nobody can change later.
 *
 *  - Readings, nothing signed: {@link readOverview}, {@link readMakers},
 *    {@link readProducts}, {@link readHeldProducts}, {@link readWaitingProducts}
 *    and {@link readTrail}.
 *  - The organizer's changes: {@link allowMaker}, {@link stopAllowing} and
 *    {@link rescueProduct}.
 *  - A maker's changes: {@link startProduct}, {@link addStop} and
 *    {@link handOver}.
 *
 * Each change is signed in the connected wallet and goes through
 * `changeContract`, so a slow network never writes the same stop twice.
 *
 * Every answer from the network is checked for its shape; any other shape is
 * `unexpected-answer`. The contract's address comes from
 * `loadContractRecord('trail')` on the server; never written here.
 */

import { changeContract } from './change.ts';
import type { ChangeEnd, OnStage } from './change.ts';
import { readContract } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* The contract's own limits (`contracts/trail/src/lib.rs`). Texts are counted in bytes: a letter such as ş or ğ counts as two. */
export const MAKERS_MOST = 30;
export const STOPS_MOST = 30;
export const NAME_MOST_BYTES = 40;
export const PLACE_MOST_BYTES = 40;
export const PRODUCT_MOST_BYTES = 60;
export const NOTE_MOST_BYTES = 120;
/** The largest number a product can have. */
export const NUMBER_MOST = 999_999;
/** The most products one reading answers. */
export const LISTED_MOST = 20;

/** Every kind of stop, in the order of the contract's own numbers. */
export const STOP_KINDS = Object.freeze(['grown', 'made', 'packed', 'stored', 'sent', 'sold', 'handedOver', 'rescued'] as const);
export type StopKind = (typeof STOP_KINDS)[number];
/** The kinds a maker chooses with {@link addStop}. "Sold" closes the trail, so no product starts with it. */
export type WrittenKind = Exclude<StopKind, 'handedOver' | 'rescued'>;
export type FirstKind = Exclude<WrittenKind, 'sold'>;

/** Why the contract said no: the `code` beside `call-refused`. 900 can only meet the one who publishes. */
export const TRAIL_REFUSALS = Object.freeze({
  makerNameOutOfRange: 901,
  placeOutOfRange: 902,
  tooManyMakers: 903,
  notAMaker: 904,
  productNameOutOfRange: 905,
  noteTooLong: 906,
  kindNotAllowed: 907,
  noSuchProduct: 908,
  notYourProduct: 909,
  trailClosed: 910,
  noRoomLeft: 911,
  alreadyYours: 912,
  holderStillAllowed: 913,
  numberOutOfRange: 914,
  numberTaken: 915,
});

/** OpenZeppelin's own number, in the same `code`: the connected wallet does not have the maker role. */
export const NO_MAKER_ROLE = 2000;

/** A reading that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type TrailProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

export type GroupOverview = {
  /** The organizer's wallet: only this one allows makers and rescues products. */
  readonly organizer: string;
  readonly groupName: string;
  readonly makerCount: number;
  readonly productCount: number;
  /** The number of the product that was started last; 0 while there is none. */
  readonly newest: number;
};

export type Maker = {
  readonly wallet: string;
  readonly name: string;
  /** Empty only for the organizer who wrote a rescue. */
  readonly place: string;
};

/** One product. Its holder is allowed to write only while {@link readMakers} lists that wallet. */
export type Product = {
  /** Picked by the one who started it, from 1 to {@link NUMBER_MOST}. */
  readonly number: number;
  /** The number of the product that was started before this one; 0 for the first. */
  readonly before: number;
  readonly name: string;
  readonly holder: string;
  readonly stopCount: number;
  /** Whether it was sold. */
  readonly closed: boolean;
};

export type Stop = {
  readonly kind: StopKind;
  /** Who signed it, with the name and place of that moment. */
  readonly by: Maker;
  /** The new holder after a hand over or a rescue, with the name and place of that moment. */
  readonly to: Maker | null;
  /** Where it happened. Empty for a hand over and a rescue. */
  readonly place: string;
  readonly note: string;
  /** When it was written, in milliseconds, for `new Date(time)`. */
  readonly time: number;
};

/** One product with every stop, from the first. */
export type Trail = Product & { readonly stops: readonly Stop[] };

export type OverviewReading = { readonly ok: true; readonly overview: GroupOverview } | TrailProblem;
export type MakersReading = { readonly ok: true; readonly makers: readonly Maker[] } | TrailProblem;
export type ProductsReading = { readonly ok: true; readonly products: readonly Product[] } | TrailProblem;
/** `next` is what to ask with for older products, or `null` when all were looked at. */
export type HeldReading = { readonly ok: true; readonly products: readonly Product[]; readonly next: number | null } | TrailProblem;
/** `trail` is `null` when no product has the number. */
export type TrailReading = { readonly ok: true; readonly trail: Trail | null } | TrailProblem;

const UNEXPECTED: TrailProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const INVALID_READING: TrailProblem = Object.freeze({ ok: false, reason: 'invalid-value' });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): TrailProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/* ------------------------------------------------------------------------ */
/* Plain rules                                                              */
/* ------------------------------------------------------------------------ */

/** Whether a name or a place fits: not blank, and at most `mostBytes` bytes. */
export function textFits(text: string, mostBytes: number): boolean {
  return text.trim() !== '' && new TextEncoder().encode(text).length <= mostBytes;
}

/** Whether a note fits. It may be empty. */
export function noteFits(note: string): boolean {
  return new TextEncoder().encode(note).length <= NOTE_MOST_BYTES;
}

/**
 * Whether a trail with `stopCount` stops still has a place for one of this kind,
 * by the contract's own rule: the last three places are kept for a hand over, a
 * rescue and "sold", so that every trail can still be closed.
 */
export function hasRoom(kind: StopKind, stopCount: number): boolean {
  const kept = kind === 'sold' ? 0 : kind === 'rescued' ? 1 : kind === 'handedOver' ? 2 : 3;
  return stopCount < STOPS_MOST - kept;
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

/** A whole number as the network gives a 32-bit one. */
function isWhole(value: unknown, least = 0, most = 4_294_967_295): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;
}

/**
 * A text that the contract can hold. It counts bytes, and some bytes read as
 * nothing here: one maker's blank name must not hide everybody's products.
 */
function isText(value: unknown, mostBytes: number): value is string {
  return typeof value === 'string' && value.length <= mostBytes;
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** Every item of a list through `itemFrom`, or `null` when one of them, or the list, is wrong. */
function listFrom<T>(value: unknown, most: number, itemFrom: (item: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value) || value.length > most) return null;
  const items: T[] = [];
  for (const each of value) {
    const item = itemFrom(each);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}

function overviewFrom(value: unknown): GroupOverview | null {
  if (!isRecord(value)) return null;
  const { organizer, group_name: groupName, maker_count: makerCount, product_count: productCount, newest } = value;
  if (!isAddress(organizer) || !isText(groupName, NAME_MOST_BYTES)) return null;
  if (!isWhole(makerCount, 0, MAKERS_MOST) || !isWhole(productCount) || !isWhole(newest, 0, NUMBER_MOST)) return null;
  return { organizer, groupName, makerCount, productCount, newest };
}

function makerFrom(value: unknown): Maker | null {
  if (!isRecord(value)) return null;
  const { wallet, name, place } = value;
  if (!isAddress(wallet) || !isText(name, NAME_MOST_BYTES) || !isText(place, PLACE_MOST_BYTES)) return null;
  return { wallet, name, place };
}

function productFrom(value: unknown): Product | null {
  if (!isRecord(value)) return null;
  const { number, before, name, holder, stop_count: stopCount, closed } = value;
  if (!isWhole(number, 1, NUMBER_MOST) || !isWhole(before, 0, NUMBER_MOST) || !isText(name, PRODUCT_MOST_BYTES) || !isAddress(holder)) return null;
  if (!isWhole(stopCount, 1, STOPS_MOST) || typeof closed !== 'boolean') return null;
  return { number, before, name, holder, stopCount, closed };
}

function stopFrom(value: unknown): Stop | null {
  if (!isRecord(value)) return null;
  const { kind: kindNumber, by: writer, to: receivers, place, note, time } = value;
  if (!isWhole(kindNumber, 0, STOP_KINDS.length - 1) || typeof time !== 'bigint') return null;
  const kind = STOP_KINDS[kindNumber];
  const moves = kind === 'handedOver' || kind === 'rescued';
  const by = makerFrom(writer);
  const to = listFrom(receivers, 1, makerFrom);
  if (by === null || to === null || to.length !== (moves ? 1 : 0)) return null;
  if (!isText(place, moves ? 0 : PLACE_MOST_BYTES) || !isText(note, NOTE_MOST_BYTES)) return null;
  const milliseconds = Number(time) * 1000;
  // The last moment that a date can hold.
  if (milliseconds > 8_640_000_000_000_000) return null;
  return { kind, by, to: to[0] ?? null, place, note, time: milliseconds };
}

/** The product as its own stops tell it: the two readings may come from either side of a new stop. */
function trailFrom(product: Product, stops: readonly Stop[]): Trail | null {
  if (stops.length === 0) return null;
  let holder = stops[0].by.wallet;
  let closed = false;
  for (const { kind, by, to } of stops) {
    // Only the holder writes, except for a rescue, and nobody writes after "sold".
    if (closed || (kind !== 'rescued' && by.wallet !== holder)) return null;
    closed = kind === 'sold';
    if (to !== null) holder = to.wallet;
  }
  return { ...product, holder, closed, stopCount: stops.length, stops };
}

const address = (value: string): ContractArgument => ({ type: 'address', value });
const whole = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });
const text = (value: string): ContractArgument => ({ type: 'string', value });
const kindOf = (kind: StopKind): ContractArgument => whole(STOP_KINDS.indexOf(kind));

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The group's name and organizer, and how many makers and products it has. */
export async function readOverview(contractId: string, endpoints?: Endpoints): Promise<OverviewReading> {
  const reading = await readContract(contractId, 'overview', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const overview = overviewFrom(reading.value);
  return overview === null ? UNEXPECTED : { ok: true, overview };
}

/** Every wallet that is allowed now, in no fixed order. A holder who is not here can write nothing. */
export async function readMakers(contractId: string, endpoints?: Endpoints): Promise<MakersReading> {
  const reading = await readContract(contractId, 'makers', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const makers = listFrom(reading.value, MAKERS_MOST, makerFrom);
  return makers === null ? UNEXPECTED : { ok: true, makers };
}

/**
 * The newest products first, at most {@link LISTED_MOST} for a call. For the
 * next ones, ask again with `before` as the last number so far. A product whose
 * own `before` is 0 is the first one, and nothing comes after it.
 */
export async function readProducts(contractId: string, before = 0, endpoints?: Endpoints): Promise<ProductsReading> {
  if (!isWhole(before)) return INVALID_READING;
  const reading = await readContract(contractId, 'products', [whole(before), whole(LISTED_MOST)], endpoints);
  if (!reading.ok) return problemOf(reading);
  // Each product names the one that was started before it, so the list is one chain.
  let next: number | null = null;
  const products = listFrom(reading.value, LISTED_MOST, (item) => {
    const product = productFrom(item);
    if (product === null || (next !== null && product.number !== next)) return null;
    next = product.before;
    return product;
  });
  return products === null ? UNEXPECTED : { ok: true, products };
}

/** How many pages of products one search looks through. */
const SEARCHED_PAGES = 5;

/** The products that `wanted` picks out of the newest 100 before `before`, newest first. The contract keeps no list for each wallet. */
async function searchProducts(contractId: string, wanted: (product: Product) => boolean, before: number, endpoints?: Endpoints): Promise<HeldReading> {
  const found: Product[] = [];
  let from = before;
  for (let page = 0; page < SEARCHED_PAGES; page += 1) {
    const reading = await readProducts(contractId, from, endpoints);
    if (!reading.ok) return reading;
    const { products } = reading;
    found.push(...products.filter(wanted));
    const last = products.at(-1);
    if (last === undefined || last.before === 0) return { ok: true, products: found, next: null };
    from = last.number;
  }
  return { ok: true, products: found, next: from };
}

/**
 * The products that `wallet` holds, newest first, sold ones too, among the
 * newest 100; when there are more, ask again with `before` as the answer's `next`.
 */
export async function readHeldProducts(contractId: string, wallet: string, before = 0, endpoints?: Endpoints): Promise<HeldReading> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  return searchProducts(contractId, ({ holder }) => holder === wallet, before, endpoints);
}

/** The open products whose holder is not allowed any more: each waits for {@link rescueProduct}. Older ones as in {@link readHeldProducts}. */
export async function readWaitingProducts(contractId: string, before = 0, endpoints?: Endpoints): Promise<HeldReading> {
  const reading = await readMakers(contractId, endpoints);
  if (!reading.ok) return reading;
  const allowed = new Set(reading.makers.map(({ wallet }) => wallet));
  return searchProducts(contractId, ({ closed, holder }) => !closed && !allowed.has(holder), before, endpoints);
}

/** One product with all its stops, or `null` when no product has this number. */
export async function readTrail(contractId: string, number: number, endpoints?: Endpoints): Promise<TrailReading> {
  if (!isWhole(number)) return INVALID_READING;
  const [found, written] = await Promise.all([
    readContract(contractId, 'product', [whole(number)], endpoints),
    readContract(contractId, 'stops', [whole(number)], endpoints),
  ]);
  if (!found.ok) return problemOf(found);
  if (!written.ok) return problemOf(written);
  if (found.value === null || found.value === undefined) return { ok: true, trail: null };
  const product = productFrom(found.value);
  const stops = listFrom(written.value, STOPS_MOST, stopFrom);
  const trail = product === null || product.number !== number || stops === null ? null : trailFrom(product, stops);
  return trail === null ? UNEXPECTED : { ok: true, trail };
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

const NO_STAGES: OnStage = () => {};
const INVALID_VALUE: ChangeEnd = Object.freeze({ ok: false, reason: 'invalid-value', hash: null });
const INVALID_ADDRESS: ChangeEnd = Object.freeze({ ok: false, reason: 'invalid-address', hash: null });

/**
 * The organizer lets a wallet write under this name and place, or changes them
 * for a wallet that is allowed already. From any other wallet it ends as
 * `needs-another-signature`, before the wallet opens. So do the organizer's
 * other two changes.
 */
export async function allowMaker(
  contractId: string,
  wallet: string,
  maker: Maker,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isAccountAddress(maker.wallet)) return INVALID_ADDRESS;
  if (!textFits(maker.name, NAME_MOST_BYTES) || !textFits(maker.place, PLACE_MOST_BYTES)) return INVALID_VALUE;
  return changeContract(contractId, 'allow', [address(maker.wallet), text(maker.name), text(maker.place)], wallet, onStage, endpoints);
}

/** The organizer takes the maker role from a wallet. Its stops stay, and its open products wait for {@link rescueProduct}. */
export async function stopAllowing(
  contractId: string,
  wallet: string,
  maker: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isAddress(maker)) return INVALID_ADDRESS;
  return changeContract(contractId, 'stop_allowing', [address(maker)], wallet, onStage, endpoints);
}

/** The organizer names a new holder for an open product whose holder is not allowed any more. */
export async function rescueProduct(
  contractId: string,
  wallet: string,
  product: number,
  to: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isAccountAddress(to)) return INVALID_ADDRESS;
  if (!isWhole(product)) return INVALID_VALUE;
  return changeContract(contractId, 'rescue', [whole(product), address(to)], wallet, onStage, endpoints);
}

/** The connected maker starts a product under a number that no product has yet, with its first stop. A taken number is refused with `numberTaken`. */
export async function startProduct(
  contractId: string,
  wallet: string,
  first: { readonly number: number; readonly name: string; readonly kind: FirstKind; readonly place: string; readonly note: string },
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  const { number, name, kind, place, note } = first;
  if (!isWhole(number, 1, NUMBER_MOST) || !textFits(name, PRODUCT_MOST_BYTES) || !textFits(place, PLACE_MOST_BYTES) || !noteFits(note)) return INVALID_VALUE;
  const args = [address(wallet), whole(number), text(name), kindOf(kind), text(place), text(note)];
  return changeContract(contractId, 'start_product', args, wallet, onStage, endpoints);
}

/** The maker who holds the product writes its next stop. "Sold" closes the trail for good. */
export async function addStop(
  contractId: string,
  wallet: string,
  product: number,
  stop: { readonly kind: WrittenKind; readonly place: string; readonly note: string },
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  const { kind, place, note } = stop;
  if (!isWhole(product) || !textFits(place, PLACE_MOST_BYTES) || !noteFits(note)) return INVALID_VALUE;
  const args = [address(wallet), whole(product), kindOf(kind), text(place), text(note)];
  return changeContract(contractId, 'add_stop', args, wallet, onStage, endpoints);
}

/** The maker who holds the product hands it over to another maker. Only that maker can hand it back. */
export async function handOver(
  contractId: string,
  wallet: string,
  product: number,
  to: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isAccountAddress(to)) return INVALID_ADDRESS;
  if (!isWhole(product)) return INVALID_VALUE;
  return changeContract(contractId, 'hand_over', [address(wallet), whole(product), address(to)], wallet, onStage, endpoints);
}
