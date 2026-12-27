import type { DurationObject, ParseOptions, ParseResult } from "../types.js";
import { getLocale } from "../locales/index.js";
import { buildUnitPattern, normalize, trimInput } from "../utils.js";

const MAX_INPUT_LENGTH = 1000;

type UnitKey = keyof Omit<DurationObject, "ms">;

function buildParser(locale: ReturnType<typeof getLocale>) {
  const unitMap: Array<[UnitKey, string[]]> = [
    ["years", locale.units.year],
    ["months", locale.units.month],
    ["weeks", locale.units.week],
    ["days", locale.units.day],
    ["hours", locale.units.hour],
    ["minutes", locale.units.minute],
    ["seconds", locale.units.second],
  ];

  // Locale aliases already include plurals. Adding an optional "s" turns "ms" into minutes.
  const units = new Map<string, UnitKey>();
  for (const [key, words] of unitMap) {
    for (const word of words) units.set(word.toLowerCase(), key);
  }
  const unitAlts = buildUnitPattern([...units.keys()]);
  const number = String.raw`(?:\d*\.\d+|(?:\d+\s+)?\d+/\d+|\d+)`;
  const amounts = [
    String.raw`(?<number>${number})(?<andHalf>\s+and\s+a\s+half(?=\s))?\s*`,
    String.raw`\b(?<half>half\s+)?an?\s+`,
    String.raw`\bone\s+`,
  ];

  // A following number can start another term without a space, as in "12h30m".
  const terms = new RegExp(
    String.raw`(?:${amounts.join("|")})(?<unit>${unitAlts})(?=\s|$|,|\d|\.\d)`,
    "gi"
  );
  const andWords = buildUnitPattern(locale.specials.andWord);
  const separator = new RegExp(
    String.raw`^(?:\s+|\s*,\s*)(?:(?:${andWords})\s+)?$`,
    "i"
  );
  return { units, terms, separator };
}

function parseNumber(raw: string): number {
  if (!raw.includes("/")) return Number(raw);
  const [first, second] = raw.split(" ");
  const [num, den] = (second ?? first!).split("/");
  const whole = second ? Number(first) : 0;
  return whole + Number(num) / Number(den);
}

export function parseDuration(
  input: string,
  options: ParseOptions = {}
): DurationObject {
  if (input.length > MAX_INPUT_LENGTH) {
    throw new Error(`Input exceeds maximum length of ${MAX_INPUT_LENGTH} characters`);
  }
  const locale = getLocale(options.locale ?? "en");
  const raw = trimInput(input);
  const { units, terms, separator } = buildParser(locale);
  const bareUnit = units.get(raw);
  if (bareUnit) return normalize({ [bareUnit]: 1 });

  const acc: Partial<Record<UnitKey, number>> = {};
  let end = 0;
  for (const match of raw.matchAll(terms)) {
    const { number, andHalf, half, unit } = match.groups!;
    const key = units.get(unit!);
    let value = half ? 0.5 : 1;
    if (number) value = parseNumber(number) + (andHalf ? 0.5 : 0);
    if (!key || !Number.isFinite(value)) continue;

    if (options.strict && match.index !== end) {
      // Only allow separators between terms, never before the first term.
      if (!end || !separator.test(raw.slice(end, match.index))) {
        throw new Error(`Could not parse duration from: "${input}"`);
      }
    }
    acc[key] = (acc[key] ?? 0) + value;
    end = match.index! + match[0].length;
  }

  if (options.strict && (!end || end !== raw.length)) {
    throw new Error(`Could not parse duration from: "${input}"`);
  }

  return normalize(acc);
}

export function parseDurationSafe(
  input: string,
  options: ParseOptions = {}
): ParseResult<DurationObject> {
  try {
    const value = parseDuration(input, options);
    const wordCount = trimInput(input).split(/\s+/).length;
    const confidence = value.ms > 0 ? Math.min(1, 1 / Math.max(1, wordCount - 1)) : 0;
    return { value, confidence, input };
  } catch {
    return { value: { ms: 0 }, confidence: 0, input };
  }
}
