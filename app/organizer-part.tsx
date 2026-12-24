'use client';

/** What only the organizer's wallet may do: allow a maker or change their name, stop allowing one, and name a new holder for a product whose holder may not write any more. */

import { useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { isAccountAddress } from '../lib/stellar/network.ts';
import { MAKERS_MOST, NAME_MOST_BYTES, PLACE_MOST_BYTES, allowMaker, hasRoom, readWaitingProducts, rescueProduct, stopAllowing, textFits } from '../lib/stellar/trail.ts';
import type { Maker, Trail } from '../lib/stellar/trail.ts';

import { NoticeLine } from './notice-line.tsx';
import { FurtherBack, ProductRows } from './products-list.tsx';
import { useReading } from './reading.ts';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useAskedAgain } from './trail-desk.ts';
import type { TrailDesk } from './trail-desk.ts';
import { MakerChoice, TextLine } from './trail-fields.tsx';
import { holderOf, named, refusalWords } from './trail-words.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';

type Shown = {
  readonly desk: TrailDesk;
  /** The connected wallet, which is the organizer's. */
  readonly wallet: string;
  readonly makers: readonly Maker[];
  readonly locale: Locale;
};

export function OrganizerPart(props: Shown & { readonly trail: Trail | null; readonly onShow: (number: number, look?: boolean) => void }) {
  return (
    <section className="part part-organizer" data-print-hidden="">
      <h2>{t('trail.organizer.title', props.locale)}</h2>
      {props.desk.broke ? <NoticeLine kind="flag">{t('trail.makers.needsTestMoney', props.locale)}</NoticeLine> : null}
      <Makers {...props} />
      <Waiting {...props} />
    </section>
  );
}

function Makers({ desk, wallet, makers, locale }: Shown) {
  const allowing = useChange(desk, (end) => refusalWords(end, locale));
  const stopping = useChange(desk, (end) => refusalWords(end, locale));
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [place, setPlace] = useState('');
  /** The maker whose "Stop allowing" was pressed once: the second press does it. */
  const [asked, setAsked] = useState<string | null>(null);

  const typed = address.trim();
  const known = makers.some((maker) => maker.wallet === typed);
  const full = makers.length >= MAKERS_MOST && !known;
  const fits = isAccountAddress(typed) && textFits(name, NAME_MOST_BYTES) && textFits(place, PLACE_MOST_BYTES);
  // Names come in any order from the contract: the list keeps one order of its own.
  const sorted = [...makers].sort((one, other) => one.name.localeCompare(other.name, locale) || (one.wallet < other.wallet ? -1 : 1));

  /** A field's own setter; an edit begins something new, so the end of the last change leaves it alone. */
  const edit =
    <Value,>(set: (value: Value) => void) =>
    (value: Value) => {
      allowing.clear();
      set(value);
    };
  const allow = (event: FormEvent) => {
    event.preventDefault();
    stopping.clear();
    void allowing.start((onStage) => allowMaker(desk.contractId, wallet, { wallet: typed, name: name.trim(), place: place.trim() }, onStage), t('trail.allow.done', locale), () => {
      setAddress('');
      setName('');
      setPlace('');
    });
  };
  const stop = async (maker: string) => {
    allowing.clear();
    await stopping.start((onStage) => stopAllowing(desk.contractId, wallet, maker, onStage), t('trail.stop.done', locale));
    setAsked(null);
  };
  const change = (maker: Maker) => {
    allowing.clear();
    setAddress(maker.wallet);
    setName(maker.name);
    setPlace(maker.place);
  };

  return (
    <>
      <section className="job">
        <h3>{t('trail.organizer.count', locale, { count: String(makers.length), most: String(MAKERS_MOST) })}</h3>
        {makers.length === 0 ? <p>{t('trail.organizer.none', locale)}</p> : null}
        <ul className="makers" role="list">
          {sorted.map((maker) => (
            <li key={maker.wallet}>
              <p>
                <strong dir="auto">{maker.name}</strong> <span dir="auto">{maker.place}</span> <span title={maker.wallet}>{shortAddress(maker.wallet)}</span>
              </p>
              {asked === maker.wallet ? (
                <div className="makers-ask">
                  <p>{t('trail.stop.ask', locale, { name: named(maker.name) })}</p>
                  <div className="makers-press">
                    <WaitButton busy={desk.busy} locale={locale} onClick={() => void stop(maker.wallet)} size="sm" wait={stopping.wait}>
                      {t('trail.stop.yes', locale)}
                    </WaitButton>
                    <Button disabled={desk.busy} onClick={() => setAsked(null)} size="sm" variant="outline">
                      {t('trail.stop.no', locale)}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="makers-press">
                  <Button onClick={() => change(maker)} size="sm" variant="outline">
                    {t('trail.allow.change', locale)}
                  </Button>
                  <Button disabled={desk.busy} onClick={() => setAsked(maker.wallet)} size="sm" variant="outline">
                    {t('trail.stop.action', locale)}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <OutcomeLine locale={locale} outcome={stopping.outcome} />
      </section>
      <form className="job" onSubmit={allow}>
        <h3>{known ? t('trail.allow.changeTitle', locale) : t('trail.allow.title', locale)}</h3>
        <TextLine label={t('trail.allow.wallet', locale)} onType={edit(setAddress)} value={address} wrong={isAccountAddress(typed) ? null : t('trail.allow.badWallet', locale)} />
        <TextLine label={t('trail.allow.name', locale)} onType={edit(setName)} value={name} wrong={textFits(name, NAME_MOST_BYTES) ? null : t('trail.refused.makerName', locale)} />
        <TextLine label={t('trail.allow.place', locale)} onType={edit(setPlace)} value={place} wrong={textFits(place, PLACE_MOST_BYTES) ? null : t('trail.refused.place', locale)} />
        {known ? <p className="st-quiet">{t('trail.allow.oldStops', locale)}</p> : null}
        {full ? <p>{t('trail.refused.full', locale)}</p> : null}
        <WaitButton busy={desk.busy || !fits || full} locale={locale} type="submit" wait={allowing.wait}>
          {known ? t('trail.allow.changeAction', locale) : t('trail.allow.action', locale)}
        </WaitButton>
        <OutcomeLine locale={locale} outcome={allowing.outcome} />
      </form>
    </>
  );
}

function Waiting({ desk, wallet, makers, trail, onShow, locale }: Shown & { readonly trail: Trail | null; readonly onShow: (number: number, look?: boolean) => void }) {
  const rescuing = useChange(desk, (end) => refusalWords(end, locale));
  const [before, setBefore] = useState(0);
  const [to, setTo] = useState('');
  const { state, again } = useReading(`${desk.contractId} ${before}`, () => readWaitingProducts(desk.contractId, before));
  useAskedAgain(desk, again);
  const waits = trail !== null && !trail.closed && !makers.some((maker) => maker.wallet === trail.holder) ? trail : null;
  const none = state.kind === 'read' && state.value.products.length === 0;

  const rescue = (event: FormEvent) => {
    event.preventDefault();
    if (waits === null) return;
    void rescuing.start((onStage) => rescueProduct(desk.contractId, wallet, waits.number, to, onStage), t('trail.rescue.done', locale), () => setTo(''));
  };

  return (
    <form className="job" onSubmit={rescue}>
      <h3>{t('trail.waiting.title', locale)}</h3>
      {state.kind === 'problem' ? <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine> : null}
      {state.kind === 'reading' ? <p role="status">{t('trail.list.reading', locale)}</p> : null}
      {none ? <p>{before === 0 && state.value.next === null ? t('trail.waiting.none', locale) : t('trail.list.noneHere', locale)}</p> : null}
      {state.kind === 'read' && !none ? (
        <>
          <p>{t('trail.waiting.words', locale)}</p>
          <ProductRows locale={locale} makers={makers} onShow={(number) => onShow(number, false)} products={state.value.products} shown={trail?.number ?? null} />
        </>
      ) : null}
      <FurtherBack before={before} locale={locale} next={state.kind === 'read' ? state.value.next : null} onBefore={setBefore} />
      {waits === null ? null : !hasRoom('rescued', waits.stopCount) ? (
        <p>{t('trail.rescue.noRoom', locale, { name: named(holderOf(waits).name) })}</p>
      ) : makers.length === 0 ? null : (
        <>
          <h4>{t('trail.rescue.title', locale, { number: String(waits.number) })}</h4>
          <MakerChoice
            chosen={to}
            locale={locale}
            makers={makers}
            onChoose={(next) => {
              rescuing.clear();
              setTo(next);
            }}
          />
          <p className="st-quiet">{t('trail.rescue.words', locale)}</p>
          <WaitButton busy={desk.busy || to === ''} locale={locale} type="submit" wait={rescuing.wait}>
            {t('trail.rescue.action', locale)}
          </WaitButton>
        </>
      )}
      <OutcomeLine locale={locale} outcome={rescuing.outcome} />
    </form>
  );
}
