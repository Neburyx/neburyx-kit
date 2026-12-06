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
  /** The labelled counts of each line, by key: those of its coverage and those the host gave for it. A figure is checked against their scopes when the host gives words of scope; when the map is absent the rule does not run. `checkedTextOf` fills it when the host gives words of scope. */
  readonly lineCounts?: ReadonlyMap<string, readonly LineCount[]>;
  /** The parts of what a read or an analysis examined, by the key of its line, with how far each was examined; only for lines the host gave parts for. A statement of absence that cites such a line must name a part that was examined in full. */
  readonly readParts?: ReadonlyMap<string, readonly ReadPart[]>;
  /** The words that place a figure, when the host opts in to the rule of scope: a figure of a count whose scope is not the source's total is then kept only when the sentence states its scope, and never beside a word of the whole source. */
  readonly scopeWords?: ScopeWords;
  /** True when the host opts in to the rule of comparison: a comparison of two values is then kept only when both are shown and the order holds. */
  readonly comparisons?: boolean;
}

/** The words that place a figure: phrases that say it is a total of the whole source, and, for each count scope, phrases that say a figure is of that scope. Phrases are matched whole, case aside, any white space between their words. */
export interface ScopeWords {
  readonly sourceWide: readonly string[];
  readonly byScope: Readonly<Record<string, readonly string[]>>;
}

/** One labelled count of a line: its quality, its value (none when unknown) and the scope it was counted over. */
export interface LineCount {
  readonly quality: 'exact' | 'estimated' | 'lowerBound' | 'unknown';
  readonly value?: number;
  readonly scope: string;
}

/** One part of what a read or an analysis examined: its name as the line writes it, and whether it was examined in full, in part or not at all. */
export interface ReadPart {
  readonly name: string;
  readonly examined: 'full' | 'partial' | 'none';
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
