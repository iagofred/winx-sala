// Servidor de salas para duas jogadoras. Ele so repassa os dados de uma para a outra:
// nao guarda nada, nao tem conversa por texto e nao pede nome nem conta.
const http = require('http');
const { randomInt } = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L
const MAX_ROOMS = 200, MAX_PER_SECOND = 60, MAX_WRONG_CODES = 10;
const WAIT_MS = Number(process.env.WAIT_MS) || 15 * 60 * 1000; // sala vazia esperando a amiga
const PING_MS = Number(process.env.PING_MS) || 20 * 1000;
const rooms = new Map(); // codigo -> { players: [ws, ws], since }

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Servidor das Winx funcionando! Salas abertas: ' + rooms.size + '\n');
});
const wss = new WebSocketServer({ server, maxPayload: 1024, perMessageDeflate: false });
const say = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += LETTERS[randomInt(LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
}
function leave(ws) {
  const r = rooms.get(ws.room);
  ws.room = null;
  if (!r) return;
  const i = r.players.indexOf(ws);
  if (i < 0) return;
  r.players[i] = null;
  r.since = Date.now();
  const other = r.players[1 - i];
  if (other) say(other, { t: 'left' }); else rooms.delete(r.code);
}

wss.on('connection', (ws) => {
  ws.alive = true; ws.room = null; ws.wrong = 0; ws.count = 0; ws.second = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => leave(ws));
  ws.on('message', (data, binary) => {
    const s = Math.floor(Date.now() / 1000);
    if (s !== ws.second) { ws.second = s; ws.count = 0; }
    if (++ws.count > MAX_PER_SECOND) return; // rapido demais: ignora
    if (binary) { // posicao, animacao, magia, transformacao
      const r = rooms.get(ws.room);
      if (!r) return;
      const other = r.players[1 - r.players.indexOf(ws)];
      if (other && other.readyState === 1 && other.bufferedAmount < 16384) other.send(data, { binary: true });
      return;
    }
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'create') {
      leave(ws);
      if (rooms.size >= MAX_ROOMS) return say(ws, { t: 'error', e: 'full_server' });
      const code = newCode();
      rooms.set(code, { code, players: [ws, null], since: Date.now() });
      ws.room = code;
      say(ws, { t: 'room', code, you: 0 });
    } else if (m.t === 'join') {
      const code = String(m.code || '').toUpperCase().trim(), r = rooms.get(code);
      if (r && r.players.includes(ws)) return;
      if (!r) {
        say(ws, { t: 'error', e: 'no_room' });
        if (++ws.wrong >= MAX_WRONG_CODES) ws.close();
        return;
      }
      const i = r.players.indexOf(null);
      if (i < 0) return say(ws, { t: 'error', e: 'full_room' });
      leave(ws);
      r.players[i] = ws; ws.room = code;
      say(ws, { t: 'room', code, you: i });
      r.players.forEach((p) => say(p, { t: 'ready' }));
    } else if (m.t === 'leave') leave(ws);
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
  for (const r of rooms.values()) {
    if (r.players.includes(null) && Date.now() - r.since > WAIT_MS) {
      r.players.forEach((p) => { if (p) { say(p, { t: 'expired' }); p.room = null; } });
      rooms.delete(r.code);
    }
  }
}, PING_MS);

server.listen(PORT, '0.0.0.0', () => console.log('Servidor das Winx na porta ' + PORT));
