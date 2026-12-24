'use client';

/**
 * The working part of the page once the contract is published. Reading comes
 * first and needs no wallet: a product's number, and its trail on the map. The
 * makers' and the organizer's parts stand after it.
 *
 * It keeps what they share: which product is on the map, the wallet, one
 * change at a time, and the list of questions to ask again after a change.
 */

import { useCallback, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import { readMakers, readOverview, readTrail } from '../lib/stellar/trail.ts';

import { ExampleSheet } from './before-publishing.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { MakerPart } from './maker-part.tsx';
import { NoticeLine } from './notice-line.tsx';
import { OrganizerPart } from './organizer-part.tsx';
import { ProductLabel } from './product-label.tsx';
import { productNumber } from './product-number.ts';
import { ProductsList } from './products-list.tsx';
import { useReading } from './reading.ts';
import type { Reading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import { useAskedAgain } from './trail-desk.ts';
import type { Again, TrailDesk } from './trail-desk.ts';
import { MapSheet, ProductFacts, TrailMap } from './trail-map.tsx';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

/** Why a question has no answer, or none that is new. */
function missedBy(reading: Reading<unknown>): StellarProblem | null {
  if (reading.kind === 'problem') return reading.reason;
  return reading.kind === 'read' ? reading.missed : null;
}

export function TrailArea({ contractId, first, locale }: { readonly contractId: string; readonly first: number | null; readonly locale: Locale }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [working, setWorking] = useState(false);
  const [changes, setChanges] = useState(0);
  /** The product a person asked for; `null` is the newest one. */
  const [asked, setAsked] = useState(first);
  const questions = useRef(new Set<Again>());
  const sheet = useRef<HTMLDivElement>(null);

  const keepAsking = useCallback((again: Again) => {
    questions.current.add(again);
    return () => {
      questions.current.delete(again);
    };
  }, []);
  const askAll = useCallback(async () => {
    await Promise.all([...questions.current].map((again) => again()));
  }, []);
  const onChanged = useCallback(async () => {
    setChanges((count) => count + 1);
    await askAll();
  }, [askAll]);

  const held = useHeldChange(wallet.kind === 'connected' ? wallet.address : null, () => void onChanged());
  const broke = wallet.kind === 'connected' && wallet.testMoney === BigInt(0);
  const desk: TrailDesk = { contractId, wallet, broke, busy: working || held.hash !== null || broke, onBusy: setWorking, holds: held.holds, wentThrough: held.wentThrough, onChanged, keepAsking };

  const overview = useReading(contractId, () => readOverview(contractId));
  const makers = useReading(contractId, () => readMakers(contractId));
  const group = overview.state.kind === 'read' ? overview.state.value.overview : null;
  const newest = group === null || group.newest === 0 ? null : group.newest;
  const number = asked ?? newest;
  const trail = useReading(number === null ? null : `${contractId} ${number}`, () => readTrail(contractId, number ?? 0));
  useAskedAgain(desk, overview.again);
  useAskedAgain(desk, makers.again);
  useAskedAgain(desk, trail.again);

  /**
   * Puts a product on the map and its number in the page's address, so that
   * loading the page again keeps it. The number that is there already is asked again.
   */
  const show = useCallback((next: number, look = true) => {
    if (next === number) void askAll();
    setAsked(next);
    try {
      window.history.replaceState(null, '', `?product=${next}`);
    } catch {
      // A window that keeps its address as it is: the product is on the map all the same.
    }
    if (look) sheet.current?.scrollIntoView({ block: 'start' });
  }, [askAll, number]);

  const missed = missedBy(overview.state) ?? missedBy(trail.state) ?? missedBy(makers.state);
  const gone = missed === 'contract-not-found';
  const shown = trail.state.kind === 'read' ? trail.state.value.trail : null;
  const allowed = makers.state.kind === 'read' ? makers.state.value.makers : null;
  const holderAllowed = shown === null || allowed === null ? null : allowed.some(({ wallet: maker }) => maker === shown.holder);

  const flag =
    missed === null ? null : (
      <div className="trail-missed" data-print-hidden="">
        <NoticeLine kind="flag">{problemWords(missed, locale)}</NoticeLine>
        <Button onClick={() => void askAll()} variant="outline">
          {t('trail.tryAgain', locale)}
        </Button>
      </div>
    );
  // With no contract there is nothing to read or to write: the example shows what the page is for.
  if (gone) {
    return (
      <>
        {flag}
        <ExampleSheet locale={locale} />
      </>
    );
  }

  return (
    <>
      {flag}
      <div ref={sheet}>
        <MapSheet
          group={group?.groupName ?? null}
          locale={locale}
          plate={
            <>
              {/* With no product yet, every number would only be refused. */}
              {group !== null && newest === null ? null : <FindForm locale={locale} onAsk={show} showsNewest={asked === null && shown !== null} />}
              {shown === null ? null : <ProductFacts holderAllowed={holderAllowed} locale={locale} trail={shown} />}
            </>
          }
        >
          {shown !== null ? (
            <TrailMap holderAllowed={holderAllowed} links={!insideTellopPreview()} locale={locale} trail={shown} />
          ) : trail.state.kind === 'read' ? (
            <div className="sheet-empty" role="status">
              <h2 className="font-heading">{t('trail.product', locale, { number: String(number) })}</h2>
              <p>
                {t('trail.refused.noSuchProduct', locale)} {newest === null ? null : t('trail.newestNumber', locale, { number: String(newest) })}
              </p>
            </div>
          ) : group !== null && number === null ? (
            <div className="sheet-empty">
              <h2 className="font-heading">{t('trail.noneTitle', locale)}</h2>
              <p>{t('trail.noneWords', locale)}</p>
            </div>
          ) : missed === null ? (
            <p className="sheet-empty" role="status">
              {t('trail.reading', locale)}
            </p>
          ) : null}
        </MapSheet>
      </div>

      {shown !== null && group !== null ? <ProductLabel contractId={contractId} group={group.groupName} locale={locale} product={shown} /> : null}
      {newest === null ? null : <ProductsList desk={desk} locale={locale} makers={allowed} onShow={show} shown={number} />}

      <section className="part part-makers" data-print-hidden="">
        <h2>{t('trail.makers.title', locale)}</h2>
        <div className="part-side">
          <WalletCard locale={locale} onWallet={setWallet} readAgain={changes} />
          <HeldChangeLine busy={working} held={held} locale={locale} />
        </div>
        <MakerPart desk={desk} group={group} locale={locale} makers={allowed} onShow={show} trail={shown} />
      </section>

      {group !== null && allowed !== null && wallet.kind === 'connected' && wallet.address === group.organizer ? (
        <OrganizerPart desk={desk} key={wallet.address} locale={locale} makers={allowed} onShow={show} trail={shown} wallet={wallet.address} />
      ) : null}
    </>
  );
}

function FindForm(props: { readonly showsNewest: boolean; readonly onAsk: (number: number) => void; readonly locale: Locale }) {
  const { locale } = props;
  const [typed, setTyped] = useState('');
  const number = productNumber(typed);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (number !== null) props.onAsk(number);
  };
  return (
    <form className="find" onSubmit={send}>
      <label htmlFor="find-number">{t('trail.find.label', locale)}</label>
      <div className="find-row">
        <Input autoComplete="off" id="find-number" inputMode="numeric" maxLength={12} onChange={(event) => setTyped(event.target.value)} value={typed} />
        <Button disabled={number === null} type="submit">
          {t('trail.find.action', locale)}
        </Button>
      </div>
      {typed.trim() !== '' && number === null ? (
        <p className="field-wrong" role="status">
          {t('trail.find.bad', locale)}
        </p>
      ) : props.showsNewest ? (
        <p className="st-quiet">{t('trail.find.newest', locale)}</p>
      ) : null}
    </form>
  );
}
