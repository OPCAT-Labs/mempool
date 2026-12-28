export interface TimeParts { day: string; clock: string }

export function clockFields(epoch: number, local: boolean): TimeParts {
  const instant = new Date(epoch * 1000);
  if (local) { instant.setTime(instant.getTime() - instant.getTimezoneOffset() * 60000); }
  const iso = instant.toISOString();
  return { day: iso.slice(0, 10), clock: iso.slice(11, 19) };
}

// The calendar only accepts times which round-trip. Reject impossible dates and
// local wall times skipped by a daylight-saving transition.
export function calendarSecond(day: string, clock: string, local: boolean): number {
  const seconds = clock.length === 5 ? clock + ':00' : clock;
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^\d\d:\d\d:\d\d$/.test(seconds)) { return NaN; }
  const epoch = Date.parse(day + 'T' + seconds + (local ? '' : 'Z')) / 1000;
  if (!Number.isSafeInteger(epoch)) { return NaN; }
  const parts = clockFields(epoch, local);
  return parts.day === day && parts.clock === seconds ? epoch : NaN;
}

// undefined means this is not a date query. NaN means a recognizable but invalid date.
export function dateQuery(raw: string): number | undefined {
  const text = raw.normalize('NFKC').replace(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/, '$1-$2-$3');
  if (/^\d{10}(?:\d{3})?$/.test(text)) { return Number(text.slice(0, 10)); }
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d{1,3})?)?(?:\s*(?:Z|UTC|([+-])(\d\d):?(\d\d)))?)?$/i.exec(text);
  if (!match) { return undefined; }
  const [, year, month, day, hour, minute, second, sign, zoneH, zoneM] = match;
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const time = [(hour ?? '0').padStart(2, '0'), minute ?? '00', second ?? '00'].join(':');
  const utc = calendarSecond(date, time, false);
  if (!sign) { return utc; }
  if (+zoneH > 14 || +zoneM > 59 || (+zoneH === 14 && +zoneM !== 0)) { return NaN; }
  return utc - (sign === '-' ? -1 : 1) * (Number(zoneH) * 3600 + Number(zoneM) * 60);
}

export function foldedHash(text: string): {scope: string; head: string; tail: string} | null {
  const parts = /^(?:(tx|block):\s*)?([a-f0-9]{4,})\s*(?:…|\.\.\.)\s*([a-f0-9]{4,})$/i.exec(text);
  if (!parts || parts[2].length + parts[3].length >= 64) { return null; }
  return { scope: parts[1]?.toLowerCase() ?? '', head: parts[2].toLowerCase(), tail: parts[3].toLowerCase() };
}

export function hasPrivateData(text: string): boolean {
  const cleaned = text.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/g, '');
  return /(?:^|[^\p{L}\p{N}])(?:[xtyuzv]prv[1-9A-HJ-NP-Za-km-z]{24,}|[5KL9c][1-9A-HJ-NP-Za-km-z]{50,51})(?=$|[^\p{L}\p{N}])/u.test(cleaned)
    || /(?:^|[\s:,;、"'])(?:\p{L}+[\s,;、]+){11,}\p{L}+(?:$|[\s,;、."'])/u.test(cleaned);
}
