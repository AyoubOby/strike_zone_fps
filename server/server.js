const http = require('http');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');

const PORT = process.env.PORT || 10000;
const MAX_PLAYERS = 10;
const rooms = new Map();
const clients = new Map();
const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'Strike Zone FPS multiplayer', rooms: rooms.size }));
  }
  res.writeHead(404); res.end('Not found');
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const send = (ws, data) => { if (ws.readyState === 1) ws.send(JSON.stringify(data)); };
const roomBroadcast = (room, data, except) => {
  if (!room) return;
  for (const p of room.players.values()) if (p.ws !== except) send(p.ws, data);
};
const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
function leave(ws) {
  const p = clients.get(ws); if (!p) return;
  const room = rooms.get(p.room);
  if (room) {
    room.players.delete(p.id);
    roomBroadcast(room, { type: 'playerLeft', id: p.id });
    if (!room.players.size) rooms.delete(p.room);
  }
  clients.delete(ws);
}
function join(ws, msg) {
  let roomCode = String(msg.room || '').trim().toUpperCase();
  let room;
  if (roomCode) room = rooms.get(roomCode);
  else { roomCode = code(); room = null; }
  if (!room) {
    if (msg.room) return send(ws, { type: 'error', message: 'Room not found. Create a new room instead.' });
    room = { code: roomCode, mode: msg.mode === 'coop' ? 'coop' : 'pvp', players: new Map() };
    rooms.set(roomCode, room);
  }
  if (room.players.size >= MAX_PLAYERS) return send(ws, { type: 'error', message: 'This room is full (10/10).' });
  if (msg.room && msg.mode && msg.mode !== room.mode) return send(ws, { type: 'error', message: 'That room uses ' + room.mode.toUpperCase() + ' mode.' });
  const id = crypto.randomUUID();
  const slot = room.players.size;
  const player = { id, name: String(msg.name || 'Player').slice(0, 16), x: (slot % 5 - 2) * 4, y: 1.7, z: slot < 5 ? -8 : 8, yaw: 0, pitch: 0, hp: 100, score: 0, ws, room: roomCode, lastState: 0, lastHit: 0 };
  clients.set(ws, player); room.players.set(id, player);
  const roster = [...room.players.values()].filter(x => x.id !== id).map(({ ws: _ws, ...x }) => x);
  send(ws, { type: 'joined', id, room: roomCode, mode: room.mode, spawn: { x: player.x, y: player.y, z: player.z }, players: roster });
  roomBroadcast(room, { type: 'playerJoined', player: { id, name: player.name, x: player.x, y: player.y, z: player.z, yaw: 0, hp: 100 } }, ws);
  roomBroadcast(room, { type: 'roomInfo', room: roomCode, mode: room.mode });
}
wss.on('connection', ws => {
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    const p = clients.get(ws);
    if (!p) { if (msg.type === 'join') join(ws, msg); return; }
    const room = rooms.get(p.room); if (!room) return;
    if (msg.type === 'state') {
      const now = Date.now(); if (now - p.lastState < 35) return; p.lastState = now;
      const n = v => Number.isFinite(Number(v)) ? Math.max(-100, Math.min(100, Number(v))) : 0;
      p.x=n(msg.x);p.y=Math.max(0,Math.min(10,n(msg.y)));p.z=n(msg.z);p.yaw=n(msg.yaw);p.pitch=n(msg.pitch);p.score=Math.max(0,Math.min(1e7,n(msg.score)));
      p.name=String(msg.name||p.name).slice(0,16);
      roomBroadcast(room, { type: 'state', player: { id:p.id,name:p.name,x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,hp:p.hp,score:p.score } }, ws);
    } else if (msg.type === 'hit' && room.mode === 'pvp') {
      const now=Date.now(); if(now-p.lastHit<80)return; p.lastHit=now;
      const target=room.players.get(String(msg.target||'')); if(!target || target.id===p.id)return;
      const damage=Math.max(1,Math.min(100,Number(msg.damage)||1)); target.hp-=damage;
      send(target.ws,{type:'hit',target:target.id,damage,fromName:p.name});
      if(target.hp<=0){target.hp=100;roomBroadcast(room,{type:'respawn',id:target.id,hp:100});}
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});
server.listen(PORT, () => console.log(`Strike Zone multiplayer listening on ${PORT}`));
