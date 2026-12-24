'use client';

/** The fields of this app's forms: a text that must fit in the contract, the kind of a stop, and one of the makers. */

import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Maker, StopKind } from '../lib/stellar/trail.ts';

import { shortAddress } from './short-address.ts';
import { KindMark } from './trail-map.tsx';
import { kindWords } from './trail-words.ts';

export function TextLine(props: {
  readonly label: string;
  readonly value: string;
  readonly onType: (value: string) => void;
  /** What is wrong with the text, said while something is typed. */
  readonly wrong: string | null;
  readonly long?: boolean;
}) {
  const id = useId();
  const wrong = props.value === '' ? null : props.wrong;
  const field = { id, value: props.value, 'aria-invalid': wrong !== null, 'aria-describedby': wrong === null ? undefined : `${id}-wrong` };
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.long === true ? (
        <Textarea {...field} className="field-long" onChange={(event: { target: { value: string } }) => props.onType(event.target.value)} rows={2} />
      ) : (
        <Input {...field} autoComplete="off" onChange={(event) => props.onType(event.target.value)} />
      )}
      {wrong === null ? null : (
        <p className="field-wrong" id={`${id}-wrong`} role="status">
          {wrong}
        </p>
      )}
    </div>
  );
}

export function KindChoice<K extends StopKind>(props: { readonly label: string; readonly kinds: readonly K[]; readonly chosen: K | null; readonly onChoose: (kind: K) => void; readonly locale: Locale }) {
  const id = useId();
  return (
    <div aria-labelledby={id} className="field" role="group">
      <span className="field-label" id={id}>
        {props.label}
      </span>
      <div className="kinds">
        {props.kinds.map((kind) => (
          <Button aria-pressed={props.chosen === kind} className="kinds-press" key={kind} onClick={() => props.onChoose(kind)} type="button" variant="outline">
            <KindMark kind={kind} />
            {kindWords(kind, props.locale)}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function MakerChoice(props: { readonly makers: readonly Maker[]; readonly chosen: string; readonly onChoose: (wallet: string) => void; readonly locale: Locale }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{t('trail.hand.to', props.locale)}</label>
      <NativeSelect className="field-select" id={id} onChange={(event: { target: { value: string } }) => props.onChoose(event.target.value)} value={props.chosen}>
        <NativeSelectOption className="" value="">
          {t('trail.hand.choose', props.locale)}
        </NativeSelectOption>
        {props.makers.map(({ wallet, name, place }) => (
          <NativeSelectOption className="" key={wallet} value={wallet}>
            {name}, {place} ({shortAddress(wallet)})
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}
