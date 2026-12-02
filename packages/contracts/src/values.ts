import { z } from 'zod';
import { parseWith, type ParseResult } from './parse.ts';
import type { SemanticIssue } from './shapes.ts';
import { elementRefSchema } from './references.ts';
import { isValidDate } from './temporal.ts';

const DATE = '[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])';
const TIME = '([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,9})?';

export const INSTANT_PATTERN = `^${DATE}T${TIME}Z$`;
export const LOCAL_DATE_TIME_PATTERN = `^${DATE}T${TIME}$`;
export const DATE_PATTERN = `^${DATE}$`;
export const NUMBER_PATTERN = '^(0|-?[1-9][0-9]*|-?0\\.[0-9]*[1-9]|-?[1-9][0-9]*\\.[0-9]*[1-9])$';
export const AMOUNT_PATTERN = '^(0|[1-9][0-9]*|0\\.[0-9]*[1-9]|[1-9][0-9]*\\.[0-9]*[1-9])$';
export const UNIT_PATTERN = '^[A-Za-z0-9._-]{1,32}$';

/** An instant: UTC, with an optional fraction of up to nine digits. Whether the day exists is checked by `isValidInstant`. */
export const instantSchema = z.string().regex(new RegExp(INSTANT_PATTERN));

/** An exact non-negative decimal with the unit it is in. */
export const amountSchema = z.strictObject({ value: z.string().regex(new RegExp(AMOUNT_PATTERN)), unit: z.string().regex(new RegExp(UNIT_PATTERN)) });
export type Amount = z.infer<typeof amountSchema>;

const key = z.string().min(1);

/**
 * A value of a property of an element. A `present` value carries its text in the canonical form of its class; a `masked` or `unavailable` value
 * carries nothing, so it can never be read or compared as a value.
 */
const maskedValue = z.strictObject({ key, state: z.literal('masked') });
const unavailableValue = z.strictObject({ key, state: z.literal('unavailable') });
const numberValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.literal('number'), text: z.string().regex(new RegExp(NUMBER_PATTERN)) });
const booleanValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.literal('boolean'), text: z.enum(['true', 'false']) });
const dateValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.literal('date'), text: z.string().regex(new RegExp(DATE_PATTERN)) });
const dateTimeValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.literal('dateTime'), text: z.string().regex(new RegExp(INSTANT_PATTERN)) });
const localDateTimeValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.literal('localDateTime'), text: z.string().regex(new RegExp(LOCAL_DATE_TIME_PATTERN)) });
const freeTextValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.enum(['text', 'other']), text: z.string() });
const otherClassValue = z.strictObject({ key, state: z.literal('present'), dataClass: z.enum(['time', 'localTime', 'duration', 'point', 'list']), text: z.string().min(1) });

export const propertyValueSchema = z.union([maskedValue, unavailableValue, numberValue, booleanValue, dateValue, dateTimeValue, localDateTimeValue, freeTextValue, otherClassValue]);

/** A value a ranking statement can rest on: the classes that have an order (`text` and `other` are carried for display and equality and are never ordered). */
export const rankedValueSchema = z.union([maskedValue, unavailableValue, numberValue, dateValue, dateTimeValue, localDateTimeValue, freeTextValue]);
export type RankedValue = z.infer<typeof rankedValueSchema>;
export type PropertyValue = z.infer<typeof propertyValueSchema>;

/** One element of a projection: its reference, the role the host gave it from its mapping (none when unmapped) and its values. */
export const nodeSchema = z.strictObject({ ref: elementRefSchema, role: z.string().min(1).optional(), values: z.array(propertyValueSchema) });
export type ProjectionNode = z.infer<typeof nodeSchema>;

const hasCalendarText = (value: PropertyValue): value is PropertyValue & { state: 'present'; dataClass: 'date' | 'dateTime' | 'localDateTime' } =>
  value.state === 'present' && (value.dataClass === 'date' || value.dataClass === 'dateTime' || value.dataClass === 'localDateTime');

/** The rule on one value: a date or instant names a day that exists. */
export function checkValue(value: PropertyValue): SemanticIssue[] {
  return hasCalendarText(value) && !isValidDate(value.text) ? [{ code: 'invalid-instant', path: 'text' }] : [];
}

/** The rules on a list of values that a schema cannot state: one value per key, and every date names a day that exists. */
export function checkValues(values: readonly PropertyValue[], prefix = 'values'): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value.key)) issues.push({ code: 'duplicate-value-key', path: `${prefix}.${index}.key` });
    seen.add(value.key);
    issues.push(...checkValue(value).map((issue) => ({ code: issue.code, path: `${prefix}.${index}.${issue.path}` })));
  });
  return issues;
}

export const checkNode = (node: ProjectionNode): SemanticIssue[] => checkValues(node.values);
export const checkInstant = (text: string): SemanticIssue[] => (isValidDate(text) ? [] : [{ code: 'invalid-instant', path: '' }]);

export function parseNode(input: unknown): ParseResult<ProjectionNode> {
  const parsed = parseWith(nodeSchema, input);
  if (!parsed.ok) return parsed;
  const issues = checkNode(parsed.value);
  return issues.length === 0 ? parsed : { ok: false, issues: issues.map((issue) => ({ path: issue.path, code: issue.code })) };
}
export const parseAmount = (input: unknown): ParseResult<Amount> => parseWith(amountSchema, input);
export const parseInstant = (input: unknown): ParseResult<string> => {
  const parsed = parseWith(instantSchema, input);
  if (!parsed.ok) return parsed;
  return isValidDate(parsed.value) ? parsed : { ok: false, issues: [{ path: '', code: 'invalid-instant' }] };
};
