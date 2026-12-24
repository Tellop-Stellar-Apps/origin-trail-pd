/** The app's own words for what the contract answers: the kinds of stops, the moments, and why it said no. */

import { formatDate, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeEnd } from '../lib/stellar/change.ts';
import { NO_MAKER_ROLE, TRAIL_REFUSALS } from '../lib/stellar/trail.ts';
import type { Maker, StopKind, Trail } from '../lib/stellar/trail.ts';

export function kindWords(kind: StopKind, locale: Locale): string {
  switch (kind) {
    case 'grown':
      return t('trail.kind.grown', locale);
    case 'made':
      return t('trail.kind.made', locale);
    case 'packed':
      return t('trail.kind.packed', locale);
    case 'stored':
      return t('trail.kind.stored', locale);
    case 'sent':
      return t('trail.kind.sent', locale);
    case 'sold':
      return t('trail.kind.sold', locale);
    case 'handedOver':
      return t('trail.kind.handedOver', locale);
    case 'rescued':
      return t('trail.kind.rescued', locale);
  }
}

export function whenWords(time: number, locale: Locale): string {
  const moment = new Date(time);
  return `${formatDate(moment, locale)}, ${formatTime(moment, locale)}`;
}

/** Another person's name inside a sentence of the page: neither letters that run from right to left nor hidden marks for that can turn the rest of the sentence round. */
export function named(name: string): string {
  return `\u2068${name.replaceAll(/[\u202A-\u202E\u2066-\u2069]/gu, '')}\u2069`;
}

/** Who holds the product, under the name of the last stop: the last stop was written by the holder, or gave it to them. */
export function holderOf(trail: Trail): Maker {
  const last = trail.stops[trail.stops.length - 1];
  return last.to ?? last.by;
}

type Refused = Extract<ChangeEnd, { readonly ok: false }>;

/** Why the contract turned a change down, or `undefined` for the kit's own words. */
export function refusalWords(end: Refused, locale: Locale): string | undefined {
  if (end.reason !== 'call-refused') return undefined;
  switch (end.code) {
    case NO_MAKER_ROLE:
      return t('trail.refused.notAllowed', locale);
    case TRAIL_REFUSALS.makerNameOutOfRange:
      return t('trail.refused.makerName', locale);
    case TRAIL_REFUSALS.placeOutOfRange:
      return t('trail.refused.place', locale);
    case TRAIL_REFUSALS.tooManyMakers:
      return t('trail.refused.full', locale);
    case TRAIL_REFUSALS.notAMaker:
      return t('trail.refused.notAMaker', locale);
    case TRAIL_REFUSALS.productNameOutOfRange:
      return t('trail.refused.productName', locale);
    case TRAIL_REFUSALS.noteTooLong:
      return t('trail.refused.note', locale);
    case TRAIL_REFUSALS.kindNotAllowed:
      return t('trail.refused.kind', locale);
    case TRAIL_REFUSALS.noSuchProduct:
      return t('trail.refused.noSuchProduct', locale);
    case TRAIL_REFUSALS.notYourProduct:
      return t('trail.refused.notYours', locale);
    case TRAIL_REFUSALS.trailClosed:
      return t('trail.refused.closed', locale);
    case TRAIL_REFUSALS.noRoomLeft:
      return t('trail.refused.noRoom', locale);
    case TRAIL_REFUSALS.alreadyYours:
      return t('trail.refused.alreadyYours', locale);
    case TRAIL_REFUSALS.holderStillAllowed:
      return t('trail.refused.stillAllowed', locale);
    case TRAIL_REFUSALS.numberOutOfRange:
      return t('trail.refused.numberRange', locale);
    case TRAIL_REFUSALS.numberTaken:
      return t('trail.refused.numberTaken', locale);
    default:
      return undefined;
  }
}
