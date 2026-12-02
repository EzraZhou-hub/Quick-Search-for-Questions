// ws-server.mjs — 极简 WebSocket 服务端（无第三方依赖）
import http from 'node:http';
import crypto from 'node:crypto';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.from([0x80 | opcode, len]); }
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function makeConn(socket) {
  let buf = Buffer.alloc(0);
  const handlers = { message: [], close: [] };
  const conn = {
    on(ev, fn) { handlers[ev].push(fn); },
    send(text) { if (!socket.destroyed) socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8'))); },
    close() { try { socket.end(encodeFrame(0x8, Buffer.alloc(0))); } catch {} }
  };
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const b1 = buf[1]; const masked = (b1 & 0x80) === 0x80;
      let len = b1 & 0x7f; let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      const opcode = buf[0] & 0x0f;
      buf = buf.subarray(off + maskLen + len);
      if (opcode === 0x1) { for (const fn of handlers.message) fn(data.toString('utf8')); }
      else if (opcode === 0x9) { socket.write(encodeFrame(0xa, data)); }
      else if (opcode === 0x8) { for (const fn of handlers.close) fn(); socket.end(); return; }
    }
  });
  socket.on('close', () => { for (const fn of handlers.close) fn(); });
  socket.on('error', () => { for (const fn of handlers.close) fn(); });
  return conn;
}

export function createWsServer({ port, host = '127.0.0.1', onConnection }) {
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    );
    onConnection(makeConn(socket), req);
  });
  server.listen(port, host);
  return server;
}
