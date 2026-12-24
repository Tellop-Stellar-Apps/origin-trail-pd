'use client';

/** A paper label for one product: its name, its number, and the contract that keeps its trail. Printing the page prints only the label. */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Product } from '../lib/stellar/trail.ts';

import { PrintButton } from './print-button.jsx';

export function ProductLabel(props: { readonly product: Product; readonly group: string; readonly contractId: string; readonly locale: Locale }) {
  const { product, locale } = props;
  return (
    <section className="part-label">
      <div className="label-words" data-print-hidden="">
        <h2>{t('trail.label.title', locale)}</h2>
        <p>{t('trail.label.words', locale)}</p>
        <PrintButton locale={locale} />
      </div>
      <div className="print-page label-paper">
        <div className="label-card">
          <p className="label-number">{product.number}</p>
          <div>
            <h3 dir="auto">{product.name}</h3>
            <p dir="auto">{props.group}</p>
            <p>
              {t('trail.label.where', locale)} <span className="label-address">{props.contractId}</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
