/**
 * The first page of Origin Trail. The products and their stops live in the
 * `trail` contract; its address comes from the record that Tellop writes when
 * the person publishes it, read here on every request. This server code asks
 * no network: every question to Stellar goes out from the browser.
 */

import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { BeforePublishing } from './before-publishing.tsx';
import { productNumber } from './product-number.ts';
import { TrailArea } from './trail-area.tsx';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { readonly searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const locale = getLocale();
  const record = await loadContractRecord('trail');
  const asked = (await searchParams)?.product;

  return (
    <main className="trail-page" data-tellop-app-marker="ok">
      <header className="trail-head" data-print-hidden="">
        <h1>{t('app.title', locale)}</h1>
        <p>{t('app.tagline', locale)}</p>
        <Badge className="trail-network" variant="outline">
          {t('stellar.testNetwork', locale)}
        </Badge>
      </header>

      {/* A contract published again has a new address: the working part starts afresh for it. */}
      {record.published ? (
        <TrailArea contractId={record.contractId} first={typeof asked === 'string' ? productNumber(asked) : null} key={record.contractId} locale={locale} />
      ) : (
        <BeforePublishing locale={locale} />
      )}

      <section className="part part-how" data-print-hidden="">
        <h2>{t('trail.how.title', locale)}</h2>
        <ul>
          <li>{t('trail.how.holder', locale)}</li>
          <li>{t('trail.how.forever', locale)}</li>
          <li>{t('trail.how.organizer', locale)}</li>
          <li>{t('trail.how.number', locale)}</li>
          <li>
            {t('trail.how.cleared', locale)} {t('stellar.testMoneyApp', locale)}
          </li>
        </ul>
      </section>
    </main>
  );
}
