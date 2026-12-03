/** The cardinals from two to twelve, as a pattern: the numbers a sentence points at a few with. */
export const CARDINAL_WORDS = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';

export const NUMBER_TOKEN = /[-+]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)/g;

export const TOKEN = /[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu;

export const IDENTIFIER_LIKE = /[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu;

export const QUOTED = /"([^"]+)"/g;

export const CAPITALISED = /\p{Lu}[\p{L}]*/gu;
