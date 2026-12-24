'use client';

/** The group's products, newest first, twenty at a time. Pressing one puts it on the map. */

import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readProducts } from '../lib/stellar/trail.ts';
import type { Maker, Product } from '../lib/stellar/trail.ts';

import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import { useAskedAgain } from './trail-desk.ts';
import type { TrailDesk } from './trail-desk.ts';

/** Rows of products. A product whose holder may not write any more waits for the organizer. */
export function ProductRows(props: {
  readonly products: readonly Product[];
  readonly makers: readonly Maker[] | null;
  readonly shown: number | null;
  readonly onShow: (number: number) => void;
  readonly locale: Locale;
}) {
  const { locale, makers } = props;
  return (
    <ol className="rows" role="list">
      {props.products.map(({ number, name, holder, stopCount, closed }) => {
        const waits = !closed && makers !== null && !makers.some(({ wallet }) => wallet === holder);
        return (
          <li data-state={closed ? 'sold' : waits ? 'waits' : 'open'} key={number}>
            <Button aria-pressed={props.shown === number} className="rows-press" type="button" onClick={() => props.onShow(number)} size="sm" variant="outline">
              {t('trail.product', locale, { number: String(number) })}
            </Button>
            <strong dir="auto">{name}</strong>
            <span>
              {closed ? t('trail.kind.sold', locale) : waits ? t('trail.waits', locale) : t('trail.list.open', locale)} · {t('trail.stops', locale, { count: String(stopCount) })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "Back to the newest" and "Look further back". `next` is where the older ones start, or `null` when there are none. */
export function FurtherBack(props: { readonly before: number; readonly next: number | null; readonly onBefore: (before: number) => void; readonly locale: Locale }) {
  const { before, next, locale } = props;
  if (before === 0 && next === null) return null;
  return (
    <div className="rows-more">
      {before === 0 ? null : (
        <Button onClick={() => props.onBefore(0)} type="button" variant="outline">
          {t('trail.list.newest', locale)}
        </Button>
      )}
      {next === null ? null : (
        <Button onClick={() => props.onBefore(next)} type="button" variant="outline">
          {t('trail.list.older', locale)}
        </Button>
      )}
    </div>
  );
}

export function ProductsList(props: {
  readonly desk: TrailDesk;
  readonly makers: readonly Maker[] | null;
  readonly shown: number | null;
  readonly onShow: (number: number) => void;
  readonly locale: Locale;
}) {
  const { desk, locale } = props;
  const [before, setBefore] = useState(0);
  const { state, again } = useReading(`${desk.contractId} ${before}`, () => readProducts(desk.contractId, before));
  useAskedAgain(desk, again);
  const products = state.kind === 'read' ? state.value.products : [];
  const last = products.at(-1);
  return (
    <section className="part part-list" data-print-hidden="">
      <h2>{t('trail.list.title', locale)}</h2>
      {state.kind === 'problem' ? (
        <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine>
      ) : state.kind === 'read' ? (
        <ProductRows locale={locale} makers={props.makers} onShow={props.onShow} products={products} shown={props.shown} />
      ) : (
        <p role="status">{t('trail.list.reading', locale)}</p>
      )}
      <FurtherBack before={before} locale={locale} next={last !== undefined && last.before !== 0 ? last.number : null} onBefore={setBefore} />
    </section>
  );
}
