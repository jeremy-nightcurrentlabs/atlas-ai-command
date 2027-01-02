// A stand-in for the program that lends a graphics card (split.ts). Like the real one it speaks first when it is greeted, in the
// real one's way of writing: command (1 byte), length (8), message. It knows the greeting (14), and how many cards there are (15).
import net from 'node:net';
const arg = n => Number(process.argv[process.argv.indexOf('--' + n) + 1]), port = arg('port'), late = process.argv.includes('--late') ? arg('late') : 0;   // late: how long its start takes
const server = net.createServer(s => {
  let got = Buffer.alloc(0);
  s.on('error', () => {}); s.on('data', d => {
    got = Buffer.concat([got, d]);
    while (got.length >= 9) {
      const size = Number(got.readBigUInt64LE(1)); if (got.length < 9 + size) return;
      const body = got[0] === 14 ? Buffer.concat([Buffer.from([12, 0, 0, 0]), Buffer.alloc(24, 7)]) : Buffer.from([1, 0, 0, 0]), long = Buffer.alloc(8); long.writeBigUInt64LE(BigInt(body.length));
      s.write(Buffer.concat([long, body])); got = got.subarray(9 + size);
    }
  });
}), listen = () => server.listen(port, '127.0.0.1');
if (late) setTimeout(listen, late); else listen();
