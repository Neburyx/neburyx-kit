/** An entity an element is or joins: its entity type and its stable id. */
export type EntityEnd = readonly [type: string, id: string];

export interface Sentence {
  readonly text: string;
  readonly cites: readonly string[];
}

/** What the checks read of the text that was sent: plain data, so that it crosses a worker thread. */
export interface CheckedText {
  readonly text: string;
  readonly keys: ReadonlyMap<string, unknown>;
  readonly lines: ReadonlyMap<string, string>;
  readonly inexactCounts: readonly { readonly phrase: string; readonly value: string }[];
  readonly unknownCountKeys: ReadonlySet<string>;
  readonly readKeys?: ReadonlySet<string>;
  readonly descriptionKeys?: ReadonlySet<string>;
  readonly elementTypes?: ReadonlyMap<string, string>;
  readonly knownWords?: readonly string[];
  readonly elementNames?: ReadonlyMap<string, readonly string[]>;
  readonly readWordNumbers?: boolean;
  readonly propertyKeys?: ReadonlyMap<string, readonly string[]>;
  readonly readElements?: ReadonlyMap<string, readonly string[]>;
  readonly elementEnds?: ReadonlyMap<string, readonly EntityEnd[]>;
  readonly rankedValues?: ReadonlyMap<string, readonly RankedProperty[]>;
  /** The keys of the source reads whose zero remainder, `lowerBound` or `estimated`, the line renders no phrase for; present only when a read used the opt-in. No check of a sentence reads it. */
  readonly omittedRemainders?: ReadonlySet<string>;
  /** The remainder of each source read and coverage line, by key. A sentence that says what remains is checked against these; when the map is absent the rule does not run. `checkedTextOf` always fills it. */
  readonly remainders?: ReadonlyMap<string, Remainder>;
  readonly elementValues?: ReadonlyMap<string, readonly { readonly key: string; readonly text: string; readonly masked: boolean }[]>;
}

/** The remainder (`coverage.notRetrieved`) of one source read or coverage line: its quality, its value (none when unknown), its scope, and whether its line renders no phrase for it by the opt-in. */
export interface Remainder {
  readonly quality: 'exact' | 'estimated' | 'lowerBound' | 'unknown';
  readonly value?: number;
  readonly scope: string;
  readonly omitted?: true;
}

/** A property of an element that a ranking may rest on: its key and data class, and its value as exact text when it is shown, not masked and valid in its class. */
export interface RankedProperty {
  readonly key: string;
  readonly dataClass: string;
  readonly value?: string;
}

export const REMOVAL_REASONS = ['verdict', 'key', 'citation', 'number', 'count', 'comparison', 'name', 'label', 'cell', 'row'] as const;
export type RemovalReason = (typeof REMOVAL_REASONS)[number];

export interface RejectedSentence {
  readonly text: string;
  readonly reason: RemovalReason;
}

export interface Judged {
  readonly kept: readonly Sentence[];
  readonly removed: number;
  readonly rejected: readonly RejectedSentence[];
  /** How many kept sentences had a key written in parentheses or brackets taken out of their text. */
  readonly keysStripped: number;
  /** How many sentences were removed because a key stood in their text outside parentheses. */
  readonly keysRemoved: number;
  readonly verdictFound: boolean;
}
