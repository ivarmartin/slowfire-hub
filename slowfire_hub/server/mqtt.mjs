// A small MQTT 3.1.1 client, for Home Assistant's broker (the Mosquitto add-on): no packages.
//
// Only what the hub needs: connect (with a user, a password and a last will), publish at QoS 0
// (retained or not), subscribe at QoS 0, keep the link alive with pings, and connect again when it
// drops (after 2 to 10 seconds, random). A broker that does not answer the connect or a ping within
// 10 seconds is left, and asked again. The password is never logged.
import { connect as tcp } from 'node:net';
import { connect as tls } from 'node:tls';

const ANSWER_MS = 10_000;
const KEEPALIVE_S = 60;
const PING_MS = 30_000;
const MAX_PACKET = 256 * 1024; // what the hub accepts from the broker

const CONNECT = 1;
const CONNACK = 2;
const PUBLISH = 3;
const SUBSCRIBE = 8;
const SUBACK = 9;
const PINGREQ = 12;
const PINGRESP = 13;
const DISCONNECT = 14;

/** A UTF-8 string with its 2-byte length. */
function str(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  if (bytes.length > 0xffff) throw new Error('too long for MQTT');
  const out = Buffer.alloc(2 + bytes.length);
  out.writeUInt16BE(bytes.length, 0);
  bytes.copy(out, 2);
  return out;
}

/** A packet: the fixed header (type, flags, remaining length) and the rest. */
export function packet(type, flags, ...parts) {
  const body = Buffer.concat(parts);
  const length = [];
  let n = body.length;
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 128;
    length.push(byte);
  } while (n > 0);
  if (length.length > 4) throw new Error('too long for MQTT');
  return Buffer.concat([Buffer.from([(type << 4) | flags, ...length]), body]);
}

/** CONNECT, MQTT 3.1.1, a clean session. */
export function connectPacket({ clientId, username, password, will, keepalive = KEEPALIVE_S }) {
  let flags = 0x02;
  const payload = [str(clientId)];
  if (will) {
    flags |= 0x04 | (will.retain ? 0x20 : 0);
    payload.push(str(will.topic), str(will.payload));
  }
  if (username !== undefined && username !== null && username !== '') {
    flags |= 0x80;
    payload.push(str(username));
    if (password !== undefined && password !== null) {
      flags |= 0x40;
      payload.push(str(password));
    }
  }
  const head = Buffer.from([0, 4, 0x4d, 0x51, 0x54, 0x54, 4, flags, keepalive >> 8, keepalive & 0xff]);
  return packet(CONNECT, 0, head, ...payload);
}

export const publishPacket = (topic, payload, retain = false) => packet(PUBLISH, retain ? 1 : 0, str(topic), Buffer.from(String(payload), 'utf8'));
export const subscribePacket = (id, topic) => packet(SUBSCRIBE, 2, Buffer.from([id >> 8, id & 0xff]), str(topic), Buffer.from([0]));

/**
 * Whole packets from a stream of bytes: { packets: [{ type, flags, body }], rest } (rest is the
 * start of a packet still to come). Throws on a packet larger than `max`.
 */
export function split(buffer, max = MAX_PACKET) {
  const packets = [];
  let at = 0;
  for (;;) {
    if (buffer.length - at < 2) break;
    let length = 0;
    let multiplier = 1;
    let i = at + 1;
    let complete = false;
    for (let k = 0; k < 4 && i < buffer.length; k++, i++) {
      length += (buffer[i] & 127) * multiplier;
      multiplier *= 128;
      if ((buffer[i] & 128) === 0) {
        complete = true;
        i++;
        break;
      }
    }
    if (!complete) {
      if (i - at - 1 >= 4) throw new Error('a malformed MQTT packet');
      break;
    }
    if (length > max) throw new Error('an MQTT packet too large');
    if (buffer.length - i < length) break;
    packets.push({ type: buffer[at] >> 4, flags: buffer[at] & 15, body: buffer.subarray(i, i + length) });
    at = i + length;
  }
  return { packets, rest: buffer.subarray(at) };
}

/** A PUBLISH packet's topic and payload (QoS 1 and 2 carry a packet id after the topic). */
export function readPublish({ flags, body }) {
  const length = body.readUInt16BE(0);
  const topic = body.subarray(2, 2 + length).toString('utf8');
  const qos = (flags >> 1) & 3;
  const start = 2 + length + (qos > 0 ? 2 : 0);
  return { topic, payload: body.subarray(start).toString('utf8'), retain: Boolean(flags & 1), qos };
}

/**
 * @param {object} o
 * @param {() => Promise<{ host: string, port: number, ssl?: boolean, username?: string, password?: string } | null>} o.broker
 *   where the broker is, asked before every connect (null: none, try again later)
 * @param {string} o.clientId
 * @param {{ topic: string, payload: string, retain?: boolean }} [o.will]
 * @param {() => void} [o.onConnect] after each connect (subscriptions are made again by the client)
 * @param {(topic: string, payload: string, retained: boolean) => void} [o.onMessage]
 */
export function createMqtt({ broker, clientId, will, onConnect = () => {}, onMessage = () => {}, log = () => {}, random = Math.random, open = null }) {
  let socket = null;
  let state = 'off'; // off, connecting, connected, waiting
  let stopped = true;
  let retry = null;
  let answer = null;
  let ping = null;
  let nextId = 1;
  let found = null;
  const topics = new Set();
  let said = '';
  const say = (line) => {
    if (line !== said) log(line);
    said = line;
  };

  function clear() {
    clearTimeout(answer);
    clearInterval(ping);
    answer = null;
    ping = null;
  }

  /** Close the link and, unless stopped, try again: soon, or (no broker at all) in a minute or two. */
  function again(later = false) {
    clear();
    if (socket) {
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
      socket = null;
    }
    if (stopped) {
      state = 'off';
      return;
    }
    state = 'waiting';
    clearTimeout(retry);
    retry = setTimeout(start, later ? 60_000 + Math.floor(random() * 60_000) : 2000 + Math.floor(random() * 8000));
  }

  function send(bytes) {
    if (state !== 'connected' || !socket) return false;
    socket.write(bytes);
    return true;
  }

  async function start() {
    if (stopped || state === 'connecting' || state === 'connected') return;
    state = 'connecting';
    let where;
    try {
      where = await broker();
    } catch (error) {
      where = null;
      say(`MQTT: no broker (${error.message})`);
    }
    found = Boolean(where);
    if (stopped) return again();
    if (!where) return again(true);
    const opener = open ?? ((w) => (w.ssl ? tls({ host: w.host, port: w.port, servername: w.host }) : tcp({ host: w.host, port: w.port })));
    socket = opener(where);
    let pending = Buffer.alloc(0);
    answer = setTimeout(() => {
      say('MQTT: the broker did not answer');
      again();
    }, ANSWER_MS);
    socket.on(where.ssl ? 'secureConnect' : 'connect', () => {
      socket?.write(connectPacket({ clientId, username: where.username, password: where.password, will }));
    });
    socket.on('data', (data) => {
      try {
        const { packets, rest } = split(Buffer.concat([pending, data]));
        pending = Buffer.from(rest);
        for (const p of packets) handle(p);
      } catch (error) {
        say(`MQTT: ${error.message}`);
        again();
      }
    });
    socket.on('error', (error) => say(`MQTT: no connection to the broker (${error.code ?? 'error'})`));
    socket.on('close', () => {
      if (state === 'connected') say('MQTT: the broker closed the connection');
      again();
    });
  }

  function handle(p) {
    if (p.type === CONNACK) {
      clearTimeout(answer);
      answer = null;
      const code = p.body[1];
      if (code !== 0) {
        say(`MQTT: the broker refused the hub (${code === 4 || code === 5 ? 'not allowed: user or password' : `code ${code}`})`);
        return again();
      }
      state = 'connected';
      say('MQTT: connected to the broker');
      for (const topic of topics) send(subscribePacket(id(), topic));
      ping = setInterval(() => {
        if (answer) return;
        send(packet(PINGREQ, 0));
        answer = setTimeout(() => {
          say('MQTT: the broker stopped answering');
          again();
        }, ANSWER_MS);
      }, PING_MS);
      onConnect();
    } else if (p.type === PINGRESP) {
      clearTimeout(answer);
      answer = null;
    } else if (p.type === PUBLISH) {
      const m = readPublish(p);
      onMessage(m.topic, m.payload, m.retain);
    } else if (p.type === SUBACK) {
      // (QoS 0 asked; nothing to keep.)
    }
  }

  const id = () => {
    const n = nextId;
    nextId = nextId >= 0xffff ? 1 : nextId + 1;
    return n;
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      start();
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      if (state === 'connected' && socket) {
        // (Whatever was published just before goes out first; then the link closes cleanly.)
        clear();
        const s = socket;
        socket = null;
        state = 'off';
        s.removeAllListeners();
        s.on('error', () => {});
        s.end(packet(DISCONNECT, 0));
        return;
      }
      again();
    },
    connected: () => state === 'connected',
    /** off, connecting, connected or waiting (to connect again). */
    status: () => state,
    /** Whether a broker was found the last time the hub asked (false: none, e.g. no Mosquitto). */
    found: () => found,
    /** QoS 0: sent now if connected, otherwise dropped (false). */
    publish: (topic, payload, { retain = false } = {}) => send(publishPacket(topic, payload, retain)),
    subscribe(topic) {
      topics.add(topic);
      send(subscribePacket(id(), topic));
    },
  };
}
