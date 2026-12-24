'use client';

/**
 * What a maker does: choose a product they hold, write its next stop, hand it
 * to another maker, start a new product. The product they work on is the one on
 * the map, so a person always sees what they are writing on.
 */

import { useState } from 'react';
import type { FormEvent } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import {
  PLACE_MOST_BYTES,
  PRODUCT_MOST_BYTES,
  STOP_KINDS,
  addStop,
  handOver,
  hasRoom,
  noteFits,
  readHeldProducts,
  startProduct,
  textFits,
} from '../lib/stellar/trail.ts';
import type { FirstKind, GroupOverview, Maker, Trail, WrittenKind } from '../lib/stellar/trail.ts';

import { CopyLine } from './copy-line.tsx';
import { NoticeLine } from './notice-line.tsx';
import { pickNumber } from './product-number.ts';
import { FurtherBack, ProductRows } from './products-list.tsx';
import { useReading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import { useAskedAgain } from './trail-desk.ts';
import type { TrailDesk } from './trail-desk.ts';
import { KindChoice, MakerChoice, TextLine } from './trail-fields.tsx';
import { refusalWords } from './trail-words.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import { walletFirst } from './wallet-first.ts';

const WRITTEN_KINDS: readonly WrittenKind[] = STOP_KINDS.filter((kind): kind is WrittenKind => kind !== 'handedOver' && kind !== 'rescued');
const FIRST_KINDS: readonly FirstKind[] = WRITTEN_KINDS.filter((kind): kind is FirstKind => kind !== 'sold');

type Shown = {
  readonly desk: TrailDesk;
  readonly makers: readonly Maker[] | null;
  /** The product on the map. */
  readonly trail: Trail | null;
  readonly onShow: (number: number, look?: boolean) => void;
  readonly locale: Locale;
};

export function MakerPart({ group, ...shown }: Shown & { readonly group: GroupOverview | null }) {
  const { desk, makers, locale } = shown;
  if (desk.wallet.kind === 'checking') return null;
  if (desk.wallet.kind !== 'connected') return <p className="part-words">{walletFirst(desk.wallet, t('trail.makers.connect', locale), locale)}</p>;
  if (makers === null) return <p className="part-words">{t('trail.makers.reading', locale)}</p>;
  const { address } = desk.wallet;
  const me = makers.find(({ wallet }) => wallet === address);
  if (me === undefined) {
    const runs = group?.organizer === address;
    return (
      <div className="part-words">
        <p>{runs ? t('trail.makers.organizerToo', locale) : t('trail.refused.notAllowed', locale)}</p>
        <CopyLine label={runs ? t('guide.yourAddress', locale) : t('trail.makers.giveAddress', locale)} locale={locale} value={address} />
      </div>
    );
  }
  return (
    <div className="part-work">
      {desk.broke ? <NoticeLine kind="flag">{t('trail.makers.needsTestMoney', locale)}</NoticeLine> : null}
      <MakerDesk {...shown} key={address} makers={makers} me={me} productCount={group?.productCount ?? 0} />
    </div>
  );
}

function MakerDesk(props: Shown & { readonly makers: readonly Maker[]; readonly me: Maker; readonly productCount: number }) {
  const { desk, me, makers, trail, onShow, locale } = props;
  const [before, setBefore] = useState(0);
  const { state, again } = useReading(`${desk.contractId} ${me.wallet} ${before}`, () => readHeldProducts(desk.contractId, me.wallet, before));
  useAskedAgain(desk, again);

  const showStarted = (number: number) => {
    setBefore(0);
    onShow(number, false);
  };

  const working = trail !== null && trail.holder === me.wallet && !trail.closed;
  const some = state.kind === 'read' && state.value.products.length > 0;

  return (
    <>
      <section className="job">
        <h3>{t('trail.mine.title', locale)}</h3>
        {some && !working ? <p>{t('trail.mine.choose', locale)}</p> : null}
        {state.kind === 'problem' ? <NoticeLine kind="refused">{problemWords(state.reason, locale)}</NoticeLine> : null}
        {state.kind === 'reading' ? <p role="status">{t('trail.list.reading', locale)}</p> : null}
        {state.kind !== 'read' ? null : some ? (
          <ProductRows locale={locale} makers={makers} onShow={(number) => onShow(number, false)} products={state.value.products} shown={trail?.number ?? null} />
        ) : (
          <p>{before === 0 && state.value.next === null ? t('trail.mine.none', locale) : t('trail.list.noneHere', locale)}</p>
        )}
        <FurtherBack before={before} locale={locale} next={state.kind === 'read' ? state.value.next : null} onBefore={setBefore} />
      </section>
      <WorkOn key={trail?.number ?? 'none'} {...props} />
      <StartForm desk={desk} locale={locale} me={me} onStarted={showStarted} productCount={props.productCount} />
    </>
  );
}

/** The next stop of the product on the map, and handing it over. How a change ended stays here after its form has gone. */
function WorkOn({ desk, me, makers, trail, locale }: Shown & { readonly makers: readonly Maker[]; readonly me: Maker }) {
  const writing = useChange(desk, (end) => refusalWords(end, locale));
  const handing = useChange(desk, (end) => refusalWords(end, locale));
  const [kind, setKind] = useState<WrittenKind | null>(null);
  const [place, setPlace] = useState(me.place);
  const [note, setNote] = useState('');
  const [to, setTo] = useState('');

  const outcomes = (
    <>
      <OutcomeLine locale={locale} outcome={writing.outcome} />
      <OutcomeLine locale={locale} outcome={handing.outcome} />
    </>
  );
  if (trail === null || trail.holder !== me.wallet || trail.closed) {
    return writing.outcome === null && handing.outcome === null ? null : <section className="job">{outcomes}</section>;
  }

  const { number, stopCount } = trail;
  const kinds = WRITTEN_KINDS.filter((each) => hasRoom(each, stopCount));
  // With one kind left there is nothing to choose.
  const chosen = kinds.length === 1 ? kinds[0] : kind;
  const others = makers.filter(({ wallet }) => wallet !== me.wallet);
  const placeFits = textFits(place, PLACE_MOST_BYTES);

  /** A field's own setter; an edit begins something new, so the end of the last change leaves it alone. */
  const edit =
    <Value,>(set: (value: Value) => void) =>
    (value: Value) => {
      writing.clear();
      set(value);
    };
  const write = (event: FormEvent) => {
    event.preventDefault();
    if (chosen === null) return;
    handing.clear();
    void writing.start((onStage) => addStop(desk.contractId, me.wallet, number, { kind: chosen, place: place.trim(), note: note.trim() }, onStage), t('trail.next.done', locale), () => {
      setKind(null);
      setNote('');
    });
  };
  const hand = async (event: FormEvent) => {
    event.preventDefault();
    writing.clear();
    await handing.start((onStage) => handOver(desk.contractId, me.wallet, number, to, onStage), t('trail.hand.done', locale));
  };

  return (
    <>
      <form className="job" onSubmit={write}>
        <h3>{t('trail.next.title', locale, { number: String(number) })}</h3>
        <p className="job-about" dir="auto">
          {trail.name}
        </p>
        {kinds.length === 1 ? <p>{t('trail.next.onlySold', locale)}</p> : null}
        <KindChoice chosen={chosen} kinds={kinds} label={t('trail.next.what', locale)} locale={locale} onChoose={edit(setKind)} />
        <TextLine label={t('trail.next.place', locale)} onType={edit(setPlace)} value={place} wrong={placeFits ? null : t('trail.refused.place', locale)} />
        <TextLine label={t('trail.next.note', locale)} long onType={edit(setNote)} value={note} wrong={noteFits(note.trim()) ? null : t('trail.refused.note', locale)} />
        <p className="st-quiet">{chosen === 'sold' ? <strong>{t('trail.next.soldWarning', locale)}</strong> : t('trail.next.forever', locale)}</p>
        <WaitButton busy={desk.busy || chosen === null || !placeFits || !noteFits(note.trim())} locale={locale} type="submit" wait={writing.wait}>
          {t('trail.next.action', locale)}
        </WaitButton>
        {outcomes}
      </form>
      {!hasRoom('handedOver', stopCount) ? null : (
        <form className="job" onSubmit={(event) => void hand(event)}>
          <h3>{t('trail.hand.title', locale, { number: String(number) })}</h3>
          {others.length === 0 ? (
            <p>{t('trail.hand.nobody', locale)}</p>
          ) : (
            <>
              <MakerChoice chosen={to} locale={locale} makers={others} onChoose={setTo} />
              <p className="st-quiet">{t('trail.hand.words', locale)}</p>
              <WaitButton busy={desk.busy || to === ''} locale={locale} type="submit" variant="outline" wait={handing.wait}>
                {t('trail.hand.action', locale)}
              </WaitButton>
            </>
          )}
        </form>
      )}
    </>
  );
}

function StartForm(props: {
  readonly desk: TrailDesk;
  readonly me: Maker;
  readonly productCount: number;
  readonly onStarted: (number: number) => void;
  readonly locale: Locale;
}) {
  const { desk, me, locale } = props;
  const starting = useChange(desk, (end) => refusalWords(end, locale));
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FirstKind | null>(null);
  const [place, setPlace] = useState(me.place);
  const [note, setNote] = useState('');
  const nameFits = textFits(name, PRODUCT_MOST_BYTES);
  const placeFits = textFits(place, PLACE_MOST_BYTES);

  /** A field's own setter; an edit begins something new, so the end of the last change leaves it alone. */
  const edit =
    <Value,>(set: (value: Value) => void) =>
    (value: Value) => {
      starting.clear();
      set(value);
    };
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (kind === null) return;
    const number = pickNumber(props.productCount);
    void starting.start(
      (onStage) => startProduct(desk.contractId, me.wallet, { number, name: name.trim(), kind, place: place.trim(), note: note.trim() }, onStage),
      t('trail.start.done', locale),
      () => {
        setName('');
        setKind(null);
        setNote('');
        props.onStarted(number);
      },
    );
  };

  return (
    <form className="job" onSubmit={send}>
      <h3>{t('trail.start.title', locale)}</h3>
      <TextLine label={t('trail.start.name', locale)} onType={edit(setName)} value={name} wrong={nameFits ? null : t('trail.refused.productName', locale)} />
      <KindChoice chosen={kind} kinds={FIRST_KINDS} label={t('trail.start.what', locale)} locale={locale} onChoose={edit(setKind)} />
      <TextLine label={t('trail.next.place', locale)} onType={edit(setPlace)} value={place} wrong={placeFits ? null : t('trail.refused.place', locale)} />
      <TextLine label={t('trail.next.note', locale)} long onType={edit(setNote)} value={note} wrong={noteFits(note.trim()) ? null : t('trail.refused.note', locale)} />
      <WaitButton busy={desk.busy || kind === null || !nameFits || !placeFits || !noteFits(note.trim())} locale={locale} type="submit" variant="outline" wait={starting.wait}>
        {t('trail.start.action', locale)}
      </WaitButton>
      <OutcomeLine locale={locale} outcome={starting.outcome} />
    </form>
  );
}
