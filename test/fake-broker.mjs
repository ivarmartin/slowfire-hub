// A small MQTT broker for the tests (not a test itself): one client at a time is enough; it keeps
// retained messages, and can refuse a login. It reads packets with its own code, not the hub's.
import { createServer } from 'node:net';
import { publishPacket } from '../slowfire_hub/server/mqtt.mjs';

/** A broker for the tests: one client at a time; keeps retained messages; can refuse or go quiet. */
export function fakeBroker({ refuse = false } = {}) {
  const seen = { connects: [], published: [], subscribed: [], retained: new Map(), disconnects: 0 };
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buf = Buffer.alloc(0);
    socket.on('data', (data) => {
      buf = Buffer.concat([buf, data]);
      for (;;) {
        if (buf.length < 2) return;
        let len = 0;
        let mul = 1;
        let i = 1;
        for (; ; i++) {
          if (i >= buf.length) return;
          len += (buf[i] & 127) * mul;
          mul *= 128;
          if (!(buf[i] & 128)) break;
        }
        const start = i + 1;
        if (buf.length < start + len) return;
        const type = buf[0] >> 4;
        const flags = buf[0] & 15;
        const body = buf.subarray(start, start + len);
        buf = buf.subarray(start + len);
        const text = (at) => [body.subarray(at + 2, at + 2 + body.readUInt16BE(at)).toString(), at + 2 + body.readUInt16BE(at)];
        if (type === 1) {
          const f = body[7];
          let [clientId, at] = text(10);
          const c = { clientId, will: null };
          if (f & 4) {
            let topic, payload;
            [topic, at] = text(at);
            [payload, at] = text(at);
            c.will = { topic, payload, retain: Boolean(f & 0x20) };
          }
          if (f & 0x80) [c.username, at] = text(at);
          if (f & 0x40) [c.password, at] = text(at);
          seen.connects.push(c);
          socket.write(Buffer.from([0x20, 2, 0, refuse ? 5 : 0]));
        } else if (type === 3) {
          const [topic, at] = text(0);
          const payload = body.subarray(at).toString();
          seen.published.push({ topic, payload, retain: Boolean(flags & 1) });
          if (flags & 1) {
            if (payload === '') seen.retained.delete(topic);
            else seen.retained.set(topic, payload);
          }
        } else if (type === 8) {
          const id = body.readUInt16BE(0);
          const [topic] = text(2);
          seen.subscribed.push(topic);
          socket.write(Buffer.from([0x90, 3, id >> 8, id & 255, 0]));
        } else if (type === 12) {
          socket.write(Buffer.from([0xd0, 0]));
        } else if (type === 14) {
          seen.disconnects++;
        }
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        seen,
        /** Send a message to every client (as if another client published it). */
        send(topic, payload) {
          for (const s of sockets) s.write(publishPacket(topic, payload));
        },
        drop() {
          for (const s of sockets) s.destroy();
        },
        close: () => new Promise((r) => {
          for (const s of sockets) s.destroy();
          server.close(r);
        }),
      }),
    ),
  );
}
