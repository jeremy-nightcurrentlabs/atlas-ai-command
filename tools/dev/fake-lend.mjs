// A stand-in for the program that lends a graphics card (split.ts). It gives back what it is sent, in capitals.
import net from 'node:net';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
net.createServer(s => { s.on('error', () => {}); s.on('data', d => s.write(d.toString('latin1').toUpperCase(), 'latin1')); }).listen(Number(arg('port')), '127.0.0.1');
