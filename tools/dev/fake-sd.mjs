// A stand-in for the picture and video engine. The "picture" is a small real PNG drawn from the seed
// (a sky with stars), so the same seed always gives the same result, as with the real engine,
// and the screens have something to show.
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

/** A 256 x 256 PNG made only from the bytes of a hash: two sky colours, a horizon, some stars. */
function skyPng(hash) {
  const N = 256, raw = Buffer.alloc((N * 3 + 1) * N);
  const top = [10 + hash[0] % 30, 18 + hash[1] % 40, 60 + hash[2] % 90], low = [150 + hash[3] % 100, 90 + hash[4] % 90, 60 + hash[5] % 80];
  const horizon = 150 + hash[6] % 60;
  for (let y = 0; y < N; y++) {
    const k = Math.min(1, y / horizon) ** 2, o = y * (N * 3 + 1);
    for (let x = 0; x < N; x++) {
      const hill = y > horizon + 12 * Math.sin((x + hash[7]) / (18 + hash[8] % 20)) + 6 * Math.sin(x / 7);
      for (let c = 0; c < 3; c++) raw[o + 1 + x * 3 + c] = hill ? 8 + c * 6 : Math.round(top[c] + (low[c] - top[c]) * k);
    }
  }
  let s = hash.readUInt32LE(8);
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 70; i++) {
    const x = Math.floor(rnd() * N), y = Math.floor(rnd() * horizon * 0.8), b = 150 + Math.floor(rnd() * 105);
    raw.fill(b, y * (N * 3 + 1) + 1 + x * 3, y * (N * 3 + 1) + 4 + x * 3);
  }
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(td.length + 8);
    out.writeUInt32BE(data.length, 0); td.copy(out, 4); out.writeUInt32BE(zlib.crc32(td), td.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg('port')), stepMs = Number(arg('delay', '40'));
const jobs = new Map(); let seq = 0;
http.createServer(async (req, res) => {
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/sdcpp/v1/capabilities') return json(200, { ok: true });
  const video = req.url === '/sdcpp/v1/vid_gen';
  if ((video || req.url === '/sdcpp/v1/img_gen') && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    const j = JSON.parse(body);
    const id = 'j' + (++seq), steps = j.sample_params?.sample_steps ?? 8;
    const job = { id, status: 'queued', progress: { stage: 'queued', completed: 0, total: steps }, cancel: false };
    jobs.set(id, job);
    (async () => {
      job.status = 'generating';
      for (let s = 1; s <= steps; s++) {
        await new Promise(r => setTimeout(r, stepMs));
        if (job.cancel) { job.status = 'cancelled'; job.error = { code: 'cancelled' }; return; }
        job.progress = { stage: 'sampling', completed: s, total: steps, unit: 'steps' };
      }
      const bytes = crypto.createHash('sha256').update(`${j.seed}|${j.prompt}|${j.width}x${j.height}|${steps}`).digest();
      if (video && process.env.ATLAS_FAKE_SD_LOG) fs.writeFileSync(process.env.ATLAS_FAKE_SD_LOG, body);
      // The "video" is a file given with --video, or just enough of a WebM file to be taken for one.
      const file = arg('video');
      if (video) { job.result = { output_format: 'webm', mime_type: 'video/webm', fps: j.fps, frame_count: j.video_frames, b64_json: (file ? fs.readFileSync(file) : Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), bytes, bytes, bytes])).toString('base64') }; job.status = 'completed'; return; }
      job.result = { output_format: 'png', images: [{ index: 0, b64_json: skyPng(bytes).toString('base64') }] };
      job.status = 'completed';
    })();
    return json(202, { id, status: 'queued' });
  }
  let m = /^\/sdcpp\/v1\/jobs\/(\w+)$/.exec(req.url);
  if (m) { const j = jobs.get(m[1]); return j ? json(200, j) : json(404, {}); }
  m = /^\/sdcpp\/v1\/jobs\/(\w+)\/cancel$/.exec(req.url);
  if (m) { const j = jobs.get(m[1]); if (j) j.cancel = true; return json(200, { cancel_requested: true }); }
  json(404, {});
}).listen(port, '127.0.0.1');
