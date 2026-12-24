/**
 * A product's trail, drawn as a route on a map: one stop after another, and at
 * its end who holds the product now. It only draws. Where each stop stands and
 * how the route bends between two of them is in `trail-look.css`.
 */

import { Flag, Hammer, Handshake, LifeBuoy, MapPin, Package, Sprout, Truck, Warehouse } from 'lucide-react';
import type { ReactNode } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { explorerAccountUrl } from '../lib/stellar/network.ts';
import type { Stop, StopKind, Trail } from '../lib/stellar/trail.ts';

import { shortAddress } from './short-address.ts';
import { holderOf, kindWords, named, whenWords } from './trail-words.ts';

const MARKS = { grown: Sprout, made: Hammer, packed: Package, stored: Warehouse, sent: Truck, sold: Flag, handedOver: Handshake, rescued: LifeBuoy } satisfies Record<StopKind, unknown>;

export function KindMark({ kind }: { readonly kind: StopKind }) {
  const Mark = MARKS[kind];
  return <Mark aria-hidden="true" />;
}

/** The route to the next stop. The style sheet shows the one shape that fits where the stop stands. */
function Way() {
  return (
    <svg aria-hidden="true" className="way-line" preserveAspectRatio="none" viewBox="0 0 100 100">
      <path className="way-across" d="M0 50C16 -6 32 -6 50 50S84 106 100 50" />
      <path className="way-bend-right" d="M0 0C26 -14 52 12 74 0C108 -12 108 112 74 100C52 88 26 114 0 100" />
      <path className="way-bend-left" d="M100 0C-34 -4 -34 104 100 100" />
      <path className="way-down" d="M50 0C96 24 4 72 50 100" />
    </svg>
  );
}

function StopWords({ stop, at, links, locale }: { readonly stop: Stop; readonly at: number; readonly links: boolean; readonly locale: Locale }) {
  const { by, to, note } = stop;
  const from = by.place !== '' && by.place !== to?.place ? by.place : null;
  const who =
    to === null
      ? by.name
      : stop.kind === 'rescued'
        ? t('trail.rescuedLine', locale, { group: named(by.name), to: named(to.name) })
        : t('trail.handedLine', locale, { from: named(by.name), to: named(to.name) });
  return (
    <div className="way-words">
      <p className="way-kind">{`${at + 1} · ${kindWords(stop.kind, locale)}`}</p>
      <h3 dir="auto">
        {to === null ? (
          stop.place
        ) : (
          <>
            {from === null ? null : <>{named(from)} → </>}
            {named(to.place)}
          </>
        )}
      </h3>
      <p className="way-who" dir="auto">
        {who}
      </p>
      <p className="way-when">
        <time dateTime={new Date(stop.time).toISOString()}>{whenWords(stop.time, locale)}</time>
        {links ? (
          <a className="way-wallet" href={explorerAccountUrl(by.wallet) ?? undefined} rel="noopener noreferrer" target="_blank" title={by.wallet}>
            {t('trail.onExpert', locale, { address: shortAddress(by.wallet) })}
          </a>
        ) : null}
      </p>
      {note.trim() === '' ? null : (
        <p className="way-note" dir="auto">
          <q>{note}</q>
        </p>
      )}
    </div>
  );
}

export function TrailMap(props: {
  readonly trail: Trail;
  /** Whether the holder may still write; `null` while nobody knows. */
  readonly holderAllowed: boolean | null;
  /** Whether each wallet leads to Stellar Expert: not for made-up ones, nor inside Tellop's preview. */
  readonly links: boolean;
  readonly locale: Locale;
}) {
  const { trail, locale } = props;
  const holder = holderOf(trail);
  const waits = props.holderAllowed === false;
  return (
    <div className="way-field">
      {/* A list without its marks is no list to some screen readers unless it says so. */}
      <ol className="way" role="list">
        {trail.stops.map((stop, at) => (
          <li data-kind={stop.kind} data-next={at === trail.stops.length - 1 ? 'now' : 'stop'} key={at}>
            {trail.closed && at === trail.stops.length - 1 ? null : <Way />}
            <span className="way-mark rounded-full">
              <KindMark kind={stop.kind} />
            </span>
            <StopWords at={at} links={props.links} locale={locale} stop={stop} />
          </li>
        ))}
        {trail.closed ? null : (
          <li data-kind={waits ? 'waits' : 'now'}>
            <span className="way-mark rounded-full">
              <MapPin aria-hidden="true" />
            </span>
            <div className="way-words">
              <p className="way-kind">{t('trail.now', locale)}</p>
              <h3 dir="auto">{holder.name}</h3>
              <p className="way-who" dir="auto">
                {holder.place}
              </p>
              <p className="way-when">{waits ? t('trail.nowWaits', locale) : t('trail.nowNext', locale)}</p>
            </div>
          </li>
        )}
      </ol>
    </div>
  );
}

/** The product's name, its number and where it stands: what a person reads before the route. */
export function ProductFacts({ trail, holderAllowed, locale }: { readonly trail: Trail; readonly holderAllowed: boolean | null; readonly locale: Locale }) {
  const name = named(holderOf(trail).name);
  const state = trail.closed ? 'sold' : holderAllowed === false ? 'waits' : 'open';
  return (
    <div className="sheet-facts">
      <p className="sheet-number">{t('trail.product', locale, { number: String(trail.number) })}</p>
      <h2 className="font-heading" dir="auto">
        {trail.name}
      </h2>
      <p className="sheet-state" data-state={state}>
        {state === 'sold' ? t('trail.state.sold', locale) : state === 'waits' ? t('trail.state.waits', locale, { name }) : t('trail.state.with', locale, { name })}
      </p>
      <p className="sheet-count">{t('trail.stops', locale, { count: String(trail.stopCount) })}</p>
    </div>
  );
}

/** The map: a plate with what it is about, and the route or the words that stand in its place. */
export function MapSheet(props: { readonly group: string | null; readonly plate: ReactNode; readonly locale: Locale; readonly children: ReactNode }) {
  return (
    <section className="sheet" data-print-hidden="">
      <div className="sheet-plate">
        {props.group === null ? null : (
          <p className="sheet-group" dir="auto">
            {props.group}
          </p>
        )}
        {props.plate}
        <p className="sheet-honest">
          {t('trail.honest.shows', props.locale)} <strong>{t('trail.honest.cannot', props.locale)}</strong>
        </p>
      </div>
      <div className="sheet-way">{props.children}</div>
    </section>
  );
}
