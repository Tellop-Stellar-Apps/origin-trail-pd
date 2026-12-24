/** A product's number: read from what a person types, and picked for a new product. */

import { NUMBER_MOST } from '../lib/stellar/trail.ts';

/** The number as a person types it or as the page's address carries it (`?product=4207`), or `null` when it is no such number. */
export function productNumber(typed: string): number | null {
  const digits = typed.trim();
  if (!/^[0-9]{1,10}$/u.test(digits)) return null;
  const number = Number(digits);
  return number >= 1 && number <= NUMBER_MOST ? number : null;
}

/**
 * A number for a new product, short enough for a label: four digits, and more
 * once the group has a thousand products. It is picked and not counted, so that
 * two makers at work at once do not want the same one.
 */
export function pickNumber(productCount: number): number {
  const [least, most] = productCount < 1_000 ? [1_000, 9_999] : [10_000, NUMBER_MOST];
  const [any] = crypto.getRandomValues(new Uint32Array(1));
  return least + (any % (most - least + 1));
}
