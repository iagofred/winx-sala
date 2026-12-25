// Servidor de salas para duas jogadoras (Cloudflare). Ele so repassa os dados de uma
// para a outra: nao guarda nada, nao tem conversa por texto e nao pede nome nem conta.
// Criar: wss://.../criar     Entrar: wss://.../entrar/CODIGO
import { DurableObject } from 'cloudflare:workers';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L
const newCode = () => {
  let c = '';
  while (c.length < 5) { const b = crypto.getRandomValues(new Uint8Array(1))[0]; if (b < 248) c += LETTERS[b % 31]; }
  return c;
};
const say = (ws, o) => { try { ws.send(JSON.stringify(o)); } catch {} };

export default {
  async fetch(req, env) {
    const p = new URL(req.url).pathname.split('/').filter(Boolean);
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Servidor das Winx funcionando!\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    const make = p[0] === 'criar', code = make ? newCode() : p[0] === 'entrar' ? (p[1] || '').toUpperCase() : '';
    if (!/^[A-HJKMNP-Z2-9]{5}$/.test(code)) return new Response('codigo invalido', { status: 400 });
    const h = new Headers(req.headers);
    h.set('x-sala', code); h.set('x-criar', make ? '1' : '0');
    return env.SALA.get(env.SALA.idFromName(code)).fetch(new Request(req, { headers: h }));
  },
};

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rate = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  others(ws) { return this.ctx.getWebSockets().filter((w) => w !== ws && w.readyState === 1); }
  async fetch(req) {
    const { 0: client, 1: ws } = new WebSocketPair(), code = req.headers.get('x-sala'), make = req.headers.get('x-criar') === '1', now = this.others(null);
    const used = now.map((w) => w.deserializeAttachment());
    if (make ? now.length : !now.length || now.length > 1) {
      ws.accept();
      say(ws, { t: 'error', e: make ? 'try_again' : now.length ? 'full_room' : 'no_room' });
      ws.close(1000, 'fim');
      return new Response(null, { status: 101, webSocket: client });
    }
    const you = used[0] === 0 ? 1 : 0;
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment(you);
    say(ws, { t: 'room', code, you });
    if (now.length) { say(now[0], { t: 'ready' }); say(ws, { t: 'ready' }); }
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, data) { // posicao, animacao, magia, transformacao
    if (typeof data === 'string' || data.byteLength > 1024) return;
    const s = Math.floor(Date.now() / 1000), r = this.rate.get(ws);
    if (!r || r.s !== s) this.rate.set(ws, { s, n: 1 }); else if (++r.n > 60) return;
    for (const o of this.others(ws)) { try { o.send(data); } catch {} }
  }
  gone(ws) { this.rate.delete(ws); for (const o of this.others(ws)) say(o, { t: 'left' }); }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
}
