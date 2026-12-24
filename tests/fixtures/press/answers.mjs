/** What the stand-in test network answers to this app's own questions; `state.landed` names the calls that went through. */

import { scValToNative, xdr } from '@stellar/stellar-sdk';

import { scAddress, scBool, scU64 } from '../stellar/fake-network.mjs';

export const nothing = xdr.ScVal.scvVoid();
export const u32 = (value) => xdr.ScVal.scvU32(value);
export const text = (value) => xdr.ScVal.scvString(value);
export const list = (values) => xdr.ScVal.scvVec(values);
/** A record as a contract answers it: its names in order. */
export const record = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
export const XLM = BigInt(10_000_000);
export const times = (state, name) => state.landed.filter((landed) => landed === name).length;

const SECONDS = 1_798_100_000;
const KINDS = ['grown', 'made', 'packed', 'stored', 'sent', 'sold', 'handedOver', 'rescued'];
const makerValue = ({ wallet, name, place }) => record({ wallet: scAddress(wallet), name: text(name), place: text(place) });
const stopValue = ({ kind, by, to = null, place = '', note = '', time }) =>
  record({ kind: u32(KINDS.indexOf(kind)), by: makerValue(by), to: list(to === null ? [] : [makerValue(to)]), place: text(place), note: text(note), time: scU64(time) });
const productValue = ({ number, before, name, holder, stops }) =>
  record({ number: u32(number), before: u32(before), name: text(name), holder: scAddress(holder), stop_count: u32(stops.length), closed: scBool(stops.at(-1).kind === 'sold') });

/** A product as {@link trailContract} keeps it: `steps` are `[kind, note]`, and `['handedOver', maker]` gives it to that maker. */
export function productOf(name, first, steps, number = 0) {
  let holder = first;
  const stops = steps.map(([kind, more = ''], at) => {
    const time = SECONDS + at * 93_000;
    if (kind !== 'handedOver') return { kind, by: holder, place: holder.place, note: more, time };
    const stop = { kind, by: holder, to: more, time };
    holder = more;
    return stop;
  });
  return { number, name, holder: holder.wallet, stops };
}

/**
 * The trail contract, kept in memory for one stand-in network: its readings,
 * and its changes once the network says that they went through. A new network
 * starts it again. It turns down only what the page can meet: a wallet that is
 * not allowed (2000), a product of another holder (909), a full group (903), a
 * number that another product has (915). Its first products have the numbers 1, 2, 3, or those they bring.
 */
export function trailContract({ organizer, group = 'Olive Hill Makers', makers = [], products = [] }) {
  let of = null;
  let kept = null;
  let next = null;
  let done = 0;
  const begin = (state) => {
    of = state;
    next = null;
    done = state.landed.length;
    kept = { makers: makers.map((maker) => ({ ...maker })), products: products.map((product, at) => ({ ...product, number: product.number || at + 1, before: at === 0 ? 0 : products[at - 1].number || at, stops: [...product.stops] })) };
  };
  return ({ name, args }, state) => {
    if (of !== state) begin(state);
    if (state.landed.length > done) {
      next?.();
      next = null;
      done = state.landed.length;
    }
    const given = args.map(scValToNative);
    const makerOf = (wallet) => kept.makers.find((maker) => maker.wallet === wallet);
    const product = (wanted) => kept.products.find(({ number }) => number === wanted);
    const newest = kept.products.at(-1)?.number ?? 0;
    const time = SECONDS + 9_000_000 + done * 60;
    const writes = (wallet, number, work) => {
      if (makerOf(wallet) === undefined) return { refused: 2000 };
      if (product(number).holder !== wallet) return { refused: 909 };
      next = work;
      return nothing;
    };
    switch (name) {
      case 'overview':
        return record({ organizer: scAddress(organizer), group_name: text(group), maker_count: u32(kept.makers.length), product_count: u32(kept.products.length), newest: u32(newest) });
      case 'makers':
        return list(kept.makers.map(makerValue));
      case 'products': {
        const [before, most] = given;
        const from = before === 0 ? kept.products.length : kept.products.indexOf(product(before));
        return list(kept.products.slice(0, from).reverse().slice(0, most).map(productValue));
      }
      case 'product':
        return product(given[0]) === undefined ? nothing : productValue(product(given[0]));
      case 'stops':
        return list((product(given[0])?.stops ?? []).map(stopValue));
      case 'allow': {
        const [wallet, makerName, place] = given;
        if (makerOf(wallet) === undefined && kept.makers.length === 30) return { refused: 903 };
        next = () => {
          kept.makers = [...kept.makers.filter((maker) => maker.wallet !== wallet), { wallet, name: makerName, place }];
        };
        return nothing;
      }
      case 'stop_allowing':
        next = () => {
          kept.makers = kept.makers.filter((maker) => maker.wallet !== given[0]);
        };
        return nothing;
      case 'rescue':
        next = () => {
          const to = makerOf(given[1]);
          product(given[0]).stops.push({ kind: 'rescued', by: { wallet: organizer, name: group, place: '' }, to, time });
          product(given[0]).holder = to.wallet;
        };
        return nothing;
      case 'start_product': {
        const [wallet, number, productName, kind, place, note] = given;
        if (makerOf(wallet) === undefined) return { refused: 2000 };
        if (product(number) !== undefined) return { refused: 915 };
        next = () => kept.products.push({ number, before: newest, name: productName, holder: wallet, stops: [{ kind: KINDS[kind], by: makerOf(wallet), place, note, time }] });
        return nothing;
      }
      case 'add_stop': {
        const [wallet, number, kind, place, note] = given;
        return writes(wallet, number, () => product(number).stops.push({ kind: KINDS[kind], by: makerOf(wallet), place, note, time }));
      }
      case 'hand_over': {
        const [wallet, number, to] = given;
        return writes(wallet, number, () => {
          product(number).stops.push({ kind: 'handedOver', by: makerOf(wallet), to: makerOf(to), time });
          product(number).holder = to;
        });
      }
      default:
        throw new Error(`no answer written for ${name}`);
    }
  };
}
