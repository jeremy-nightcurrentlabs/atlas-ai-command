// The weather of the next days, and the official warnings.
//
//   - Places and forecasts come from Open-Meteo (https://open-meteo.com): no key, free for non-commercial use, under
//     CC BY 4.0, with a link next to the data. Its places come from GeoNames. So the credit is part of every answer.
//   - Warnings come from the United States National Weather Service (https://api.weather.gov), for places in the United
//     States. It is open data and asks for a User-Agent that names the program.
//   - Only the place is sent. No model takes part.
import { HomeError } from './search.ts';
import { STATES, townOf } from './events.ts';

type Deps = { now: () => number; allowUrl: (url: string) => Promise<unknown>; fetch: typeof fetch };
type Spot = { name: string; lat: number; lon: number; us: boolean };
type Day = { day: string; code: number; high: number; low: number; rain: number | null; wind: number | null };
type Forecast = { spot: Spot; days: Day[]; now: { temp: number; code: number } | null; at: number };
/** The next hours, one by one, in the time of the place itself ("2026-12-24T15:00"). */
export type Soon = { name: string; us: boolean; hours: { at: string; temp: number; code: number; rain: number | null; wind: number | null }[]; warnings: string };
export type Ask = { place: string; when: string };
export const CREDIT = 'Weather data by Open-Meteo.com (https://open-meteo.com/), CC BY 4.0. Places from GeoNames.';
const FRESH = 10 * 60_000, A_DAY = 500, AHEAD = 8, HELP = 'Say it like this: .weather Austin tomorrow, or .weather Dallas TX week.';
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SKY: Record<number, string> = { 0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'cloudy', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'light freezing drizzle', 57: 'freezing drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'light freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'violent showers', 85: 'light snow showers', 86: 'heavy snow showers', 95: 'thunderstorms', 96: 'thunderstorms with hail', 97: 'heavy thunderstorms', 99: 'thunderstorms with heavy hail' };
const line = (v: unknown, max = 120) => (typeof v === 'string' ? v : '').slice(0, max * 2).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** "Austin tomorrow", "week", "for Dallas TX on friday": the place and which days. The day stands at the end, or at the start. */
export function readWeather(input: string): Ask {
  let s = input.slice(0, 200).replace(/[\p{Cc}"<>]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, ''), when = '';
  const NAMED = 'today|now|tonight|tomorrow|(?:this |the |all |next |coming )*(?:week|weekend)|(?:the )?next (?:few|seven|7) days', DAY = `(?:next |this )?(?:${WEEK.join('|')})`;
  const end = new RegExp(`(?:^| )(?:(?:on|for|over|during) )?(${NAMED}|${DAY})(?: (?:morning|afternoon|evening|night))?$`, 'i').exec(s);
  if (end) { when = end[1]; s = s.slice(0, end.index).trim(); }
  else { const first = new RegExp(`^(?:(${NAMED}) (?:(?:for|in|at|near) )?|(?:on )?(${DAY}) (?:for|in|at|near) )(?=\\S)`, 'i').exec(s); if (first) { when = first[1] ?? first[2]; s = s.slice(first[0].length); } }
  when = when.toLowerCase().replace(/^(?:(?:this|the|all|coming) )+(?=week|next)/, '');
  if (when === 'next week') throw new HomeError(400, `I can only look ${AHEAD - 1} days ahead. ${HELP}`);
  if (/ days$/.test(when)) when = 'week';
  if (when === 'now' || when === 'tonight') when = 'today';
  const place = s.replace(/^(?:(?:for|in|at|near|around) )+/i, '').replace(/ (?:for|on|in)$/i, '').trim();
  if (place && !/^[\p{L}\p{M}\d .,'’()-]{2,80}$/u.test(place)) throw new HomeError(400, `Which town? ${HELP}`);
  return { place, when: when.replace(/^(?:this|next) (?=\w+day$)/, m => (m === 'this ' ? '' : m)) };
}

export class Weather {
  private d: Deps; private kept = new Map<string, Forecast>(); private asked = { day: '', n: 0 }; private halt = new AbortController();
  constructor(d: Deps) { this.d = d; }
  stop() { this.halt.abort(); }
  /** Is this place's forecast at hand, so that nothing has to be asked? */
  fresh(place: string): boolean { const f = this.kept.get(place.toLowerCase()); return !!f && Math.abs(this.d.now() - f.at) < FRESH; }

  private async get(u: URL, who: string, accept: string): Promise<any> {
    const day = new Date(this.d.now()).toDateString(); if (this.asked.day !== day) this.asked = { day, n: 0 };
    if (++this.asked.n > A_DAY) throw new HomeError(429, 'I have asked for the weather very often today. More tomorrow.');
    await this.d.allowUrl(u.href);
    let r: Response, body: string;
    try { r = await this.d.fetch(u.href, { redirect: 'error', signal: AbortSignal.any([this.halt.signal, AbortSignal.timeout(20_000)]), headers: { 'User-Agent': 'atlas-ai-command', Accept: accept } }); body = await r.text(); }
    catch { throw new HomeError(502, `${who} could not be reached. Try again in a while.`); }
    if (r.status === 429) throw new HomeError(429, `${who} was asked too often. Try again later.`);
    if (!r.ok) throw new HomeError(502, `${who} had a problem (code ${r.status}). Try again in a while.`);
    if (body.length > 5_000_000) throw new HomeError(502, `${who} sent too much at once.`);
    try { return JSON.parse(body); } catch { throw new HomeError(502, `${who} did not answer in the expected way.`); }
  }
  private async spot(place: string): Promise<Spot> {
    const { town, state } = townOf(place), long = STATES.find(([a]) => a === state)?.[1] ?? '', zip = /^\d{5}$/.test(place);
    const find = async (name: string, us: boolean) => { const u = new URL('https://geocoding-api.open-meteo.com/v1/search'); u.searchParams.set('name', name); u.searchParams.set('count', '20'); u.searchParams.set('language', 'en'); if (us) u.searchParams.set('countryCode', 'US'); const j = await this.get(u, 'The weather service', 'application/json'); return (Array.isArray(j?.results) ? j.results : []).filter((x: any) => Number.isFinite(x?.latitude) && Number.isFinite(x?.longitude) && Math.abs(x.latitude) <= 90 && Math.abs(x.longitude) <= 180 && line(x.name)); };
    let hit: any;
    // A state is checked here once more, so that the weather of another Portland is never shown.
    if (long && town) hit = (await find(state === 'dc' ? town : `${town}, ${long}`, true)).find((x: any) => state === 'dc' ? /columbia|d\.? ?c/i.test(line(x.admin1)) : line(x.admin1).toLowerCase() === long);
    else hit = (await find(place, zip))[0];
    if (!hit) throw new HomeError(404, `I know no place called "${line(place, 60)}". Add the state or the country, for example: .weather Austin, Texas`);
    const us = hit.country_code === 'US';
    return { name: [...new Set([line(hit.name, 60), line(hit.admin1, 60), us ? '' : line(hit.country, 60)].filter(Boolean))].join(', '), lat: hit.latitude, lon: hit.longitude, us };
  }
  private async forecast(place: string): Promise<Forecast> {
    const key = place.toLowerCase(), had = this.kept.get(key); if (had && this.fresh(place)) return had;
    const spot = had?.spot ?? await this.spot(place), u = new URL('https://api.open-meteo.com/v1/forecast'), set = (k: string, v: string) => u.searchParams.set(k, v);
    set('latitude', spot.lat.toFixed(4)); set('longitude', spot.lon.toFixed(4)); set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max'); set('current', 'temperature_2m,weather_code'); set('timezone', 'auto'); set('forecast_days', String(AHEAD));
    if (spot.us) { set('temperature_unit', 'fahrenheit'); set('wind_speed_unit', 'mph'); }
    const j = await this.get(u, 'The weather service', 'application/json'), t = j?.daily, num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null), days: Day[] = [];
    for (const [i, day] of (Array.isArray(t?.time) ? t.time : []).slice(0, AHEAD).entries()) { const code = num(t.weather_code?.[i]), high = num(t.temperature_2m_max?.[i]), low = num(t.temperature_2m_min?.[i]); if (/^\d{4}-\d\d-\d\d$/.test(day) && code !== null && high !== null && low !== null) days.push({ day, code, high, low, rain: num(t.precipitation_probability_max?.[i]), wind: num(t.wind_speed_10m_max?.[i]) }); }
    if (!days.length) throw new HomeError(502, 'The weather service did not answer in the expected way.');
    const temp = num(j?.current?.temperature_2m), code = num(j?.current?.weather_code), f: Forecast = { spot, days, now: temp === null || code === null ? null : { temp, code }, at: this.d.now() };
    this.kept.delete(key); this.kept.set(key, f); if (this.kept.size > 200) this.kept.delete(this.kept.keys().next().value!);
    return f;
  }
  /** What the next hours bring, for checking in. */
  async soon(place: string, ahead = 12): Promise<Soon> {
    const spot = (await this.forecast(place)).spot, u = new URL('https://api.open-meteo.com/v1/forecast'), set = (k: string, v: string) => u.searchParams.set(k, v), num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    set('latitude', spot.lat.toFixed(4)); set('longitude', spot.lon.toFixed(4)); set('hourly', 'temperature_2m,precipitation_probability,weather_code,wind_speed_10m'); set('timezone', 'auto'); set('forecast_hours', String(ahead));
    if (spot.us) { set('temperature_unit', 'fahrenheit'); set('wind_speed_unit', 'mph'); }
    const t = (await this.get(u, 'The weather service', 'application/json'))?.hourly, hours: Soon['hours'] = [];
    for (const [i, at] of (Array.isArray(t?.time) ? t.time : []).slice(0, ahead).entries()) { const temp = num(t.temperature_2m?.[i]), code = num(t.weather_code?.[i]); if (typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(at) && temp !== null && code !== null) hours.push({ at, temp, code, rain: num(t.precipitation_probability?.[i]), wind: num(t.wind_speed_10m?.[i]) }); }
    if (!hours.length) throw new HomeError(502, 'The weather service did not answer in the expected way.');
    return { name: spot.name, us: spot.us, hours, warnings: await this.warnings(spot) };
  }
  /** Official warnings that hold now or soon. They are asked for anew each time: an old one is worse than none. */
  private async warnings(s: Spot): Promise<string> {
    if (!s.us) return '';
    try {
      const j = await this.get(new URL(`https://api.weather.gov/alerts/active?point=${s.lat.toFixed(4)},${s.lon.toFixed(4)}`), 'The National Weather Service', 'application/geo+json');
      if (!Array.isArray(j?.features)) throw 0;
      const l = j.features.map((x: any) => x?.properties).filter((p: any) => p && line(p.event) && p.status === 'Actual' && p.messageType !== 'Cancel' && !(Date.parse(p.ends ?? p.expires) <= this.d.now()));
      const said = [...new Set<string>(l.map((p: any) => `${line(p.event, 80)}${line(p.severity) && !/unknown/i.test(p.severity) ? ` (${line(p.severity, 20).toLowerCase()})` : ''}: ${line(p.headline, 250) || line(p.areaDesc, 200)}`))];
      return said.length ? `Warnings of the National Weather Service:\n${said.slice(0, 5).map(x => `- ${x}`).join('\n')}${said.length > 5 ? `\nAnd ${said.length - 5} more on https://www.weather.gov/` : ''}` : '';
    } catch { return 'I could not check for weather warnings right now. See https://www.weather.gov/ if it looks bad.'; }
  }
  async say(ask: Ask): Promise<string> {
    const f = await this.forecast(ask.place), w = await this.warnings(f.spot), deg = f.spot.us ? '°F' : '°C', speed = f.spot.us ? 'mph' : 'km/h', r = Math.round;
    // The days are those of the place itself: it may be tomorrow there already.
    const weekday = (d: Day) => new Date(`${d.day}T12:00:00Z`).getUTCDay(), name = (d: Day) => { const n = f.days.indexOf(d), t = new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }); return n === 0 ? `Today, ${t}` : n === 1 ? `Tomorrow, ${t}` : t; };
    const pick = (): Day[] => {
      if (ask.when === 'week') return f.days.slice(0, 7);
      if (/weekend$/.test(ask.when)) { const today = weekday(f.days[0]), next = ask.when.startsWith('next'), out: Day[] = []; let i = today === 0 ? 0 : 6 - today; if (next) i += today === 0 ? 6 : 7; for (const d of f.days.slice(i, i + (today === 0 && !next ? 1 : 2))) out.push(d); return out; }
      if (ask.when === 'tomorrow') return f.days.slice(1, 2);
      const m = /^(next )?(\w+day)$/.exec(ask.when); if (m && m[2] !== 'today') { const want = WEEK.indexOf(m[2]), l = f.days.filter(d => weekday(d) === want); return m[1] && weekday(f.days[0]) === want ? l.slice(1, 2) : l.slice(0, 1); }
      return f.days.slice(0, 1);
    };
    const days = pick(); if (!days.length) throw new HomeError(400, `I can only look ${AHEAD - 1} days ahead. ${HELP}`);
    const say = (d: Day) => `${name(d)}: ${SKY[d.code] ?? 'mixed'}, ${r(d.low)} to ${r(d.high)} ${deg}${d.rain === null ? '' : `, ${r(d.rain)}% chance of rain or snow`}${d.wind === null ? '' : `, wind up to ${r(d.wind)} ${speed}`}`;
    return [[`Weather for ${f.spot.name}`, ...(f.now && days.includes(f.days[0]) ? [`Now: ${SKY[f.now.code] ?? 'mixed'}, ${r(f.now.temp)} ${deg}`] : []), ...days.map(say)].join('\n'), w, CREDIT].filter(Boolean).join('\n\n');
  }
}
