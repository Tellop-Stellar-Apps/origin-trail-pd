/** What the parts of the page share: the contract, the wallet, one change at a time, and the questions to ask again after a change. */

import { useEffect } from 'react';

import type { ChangeDesk } from './use-change.ts';
import type { WalletSeen } from './wallet-seen.ts';

export type Again = () => Promise<unknown>;

export type TrailDesk = ChangeDesk & {
  readonly contractId: string;
  readonly wallet: WalletSeen;
  /** The connected wallet has no test XLM: a change costs a small fee, so every change rests and each part says why. */
  readonly broke: boolean;
  /** Keeps a question to ask again after each change; answers how to forget it. */
  readonly keepAsking: (again: Again) => () => void;
};

/** Asks `again` after each change on the page, for as long as this part is drawn. */
export function useAskedAgain({ keepAsking }: Pick<TrailDesk, 'keepAsking'>, again: Again): void {
  useEffect(() => keepAsking(again), [keepAsking, again]);
}
