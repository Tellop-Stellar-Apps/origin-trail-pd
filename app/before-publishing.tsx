'use client';

/** The page before its contract is published: one made-up jar on the map, marked as an example, and what to fill in to publish. It asks no contract. */

import { useState } from 'react';

import { Badge } from '@/components/ui/badge';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Maker, Stop, Trail } from '../lib/stellar/trail.ts';

import { PublishGuide } from './publish-guide.tsx';
import { MapSheet, ProductFacts, TrailMap } from './trail-map.tsx';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

/** One jar from a grove to a shelf: three makers, five stops. The wallets are words that nobody can take for real ones. */
export function exampleTrail(locale: Locale): Trail {
  const grove: Maker = { wallet: 'EXAMPLE-WALLET-GROVE', name: t('trail.example.grove', locale), place: t('trail.example.grovePlace', locale) };
  const mill: Maker = { wallet: 'EXAMPLE-WALLET-MILL', name: t('trail.example.mill', locale), place: t('trail.example.millPlace', locale) };
  const shop: Maker = { wallet: 'EXAMPLE-WALLET-SHOP', name: t('trail.example.shop', locale), place: t('trail.example.shopPlace', locale) };
  const wrote = (kind: Stop['kind'], by: Maker, note: string, time: string): Stop => ({ kind, by, to: null, place: by.place, note, time: Date.parse(time) });
  const handed = (by: Maker, to: Maker, time: string): Stop => ({ kind: 'handedOver', by, to, place: '', note: '', time: Date.parse(time) });
  const stops = [
    wrote('grown', grove, t('trail.example.groveNote', locale), '2026-10-28T08:10:00Z'),
    handed(grove, mill, '2026-10-28T15:40:00Z'),
    wrote('made', mill, t('trail.example.millNote', locale), '2026-10-28T19:05:00Z'),
    handed(mill, shop, '2026-11-06T09:30:00Z'),
    wrote('sold', shop, t('trail.example.shopNote', locale), '2026-11-14T14:20:00Z'),
  ];
  return { number: 4207, before: 0, name: t('trail.example.product', locale), holder: shop.wallet, stopCount: stops.length, closed: true, stops };
}

export function ExampleSheet({ locale }: { readonly locale: Locale }) {
  const trail = exampleTrail(locale);
  return (
    <MapSheet
      group={t('trail.example.group', locale)}
      locale={locale}
      plate={
        <>
          <Badge className="sheet-example" variant="outline">
            {t('trail.example.badge', locale)}
          </Badge>
          <ProductFacts holderAllowed={null} locale={locale} trail={trail} />
          <p>{t('trail.example.words', locale)}</p>
        </>
      }
    >
      <TrailMap holderAllowed={null} links={false} locale={locale} trail={trail} />
    </MapSheet>
  );
}

export function BeforePublishing({ locale }: { readonly locale: Locale }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  return (
    <>
      <ExampleSheet locale={locale} />
      <div className="part part-publish">
        <WalletCard locale={locale} onWallet={setWallet} />
        <PublishGuide
          locale={locale}
          values={[
            { input: 'owner', words: t('stellarValue.trail.owner', locale), copy: 'own-wallet' },
            { input: 'group_name', words: t('stellarValue.trail.group_name', locale) },
          ]}
          wallet={wallet}
        />
      </div>
    </>
  );
}
