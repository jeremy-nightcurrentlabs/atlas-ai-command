// The home assistant wizard (src/core/parts/home-setup.ts) with a pretend weather service, so that nothing goes out to a real one.
//   node tools/dev/demo-home-setup.ts [port]     ATLAS_DEMO_FIRST=1: Atlas was never opened before, so the first-time setup comes up
// The safety setting is "This PC only" at the start, as on a new PC.
import fs from 'node:fs';
import os from 'node:os';
import { startCore } from '../../src/core/core.ts';
import { FakeGpu, MeteredSupervisor, textCfg, tmpDir } from '../../test/helpers.ts';

os.hostname = () => 'Home PC';
const gpu = new FakeGpu(8000);
const core = await startCore({ dataDir: tmpDir('demo-home-setup'), port: Number(process.argv[2]) || 47_651, gpu, supervisor: new MeteredSupervisor(gpu), quiet: true });
core.brains.add({ name: 'Writer 9B', kind: 'builtin-text', config: textCfg(5000, ['--delay', '60', '--words', '60']) });
if (!process.env.ATLAS_DEMO_FIRST) core.store.setSetting('setup.done', true);

const two = (n: number) => String(n).padStart(2, '0');
const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
core.safety.allowUrl = async () => 'internet';          // the names are not looked up; the questions of the wizard are asked all the same
core.parts.home.hooks.fetch = async (u: string) => {
  const url = new URL(u), json = (x: unknown) => Response.json(x), eight = Array.from({ length: 8 }, (_, i) => i), twelve = Array.from({ length: 12 }, (_, i) => i);
  if (url.host.startsWith('geocoding')) return json({ results: /^austin/i.test(url.searchParams.get('name') ?? '') ? [{ name: 'Austin', admin1: 'Texas', country: 'United States', country_code: 'US', latitude: 30.27, longitude: -97.74, timezone: 'America/Chicago' }] : [] });
  if (url.host === 'api.weather.gov') return json({ features: [] });
  if (url.searchParams.has('hourly')) return json({ hourly: { time: twelve.map(i => `${day(0)}T${two(i + 8)}:00`), temperature_2m: twelve.map(() => 55), precipitation_probability: twelve.map(() => 5), weather_code: twelve.map(() => 3), wind_speed_10m: twelve.map(() => 5) } });
  return json({ current: { temperature_2m: 52, weather_code: 3 }, daily: { time: eight.map(day), weather_code: eight.map(() => 3), temperature_2m_max: eight.map(() => 61), temperature_2m_min: eight.map(() => 43), precipitation_probability_max: eight.map(() => 10), wind_speed_10m_max: eight.map(() => 12) } });
};
console.log(`DEMO ${core.url}/?token=${fs.readFileSync(core.paths.token, 'utf8')}`);
process.on('SIGINT', async () => { await core.stop(); process.exit(0); });
