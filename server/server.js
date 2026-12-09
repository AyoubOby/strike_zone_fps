const http = require('http');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');

const PORT = process.env.PORT || 10000;
const MAX_PLAYERS = 10;
const rooms = new Map();
const clients = new Map();
const onlineById = new Map();
const pendingInvites = new Map();

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'Strike Zone FPS multiplayer', rooms: rooms.size, online: onlineById.size }));
  }
  res.writeHead(404); res.end('Not found');
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const send = (ws, data) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(data)); };
const roomBroadcast = (room, data, except) => {
  if (!room) return;
  for (const p of room.players.values()) if (p.ws !== except) send(p.ws, data);
};
const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const validId = value => /^SZ-[A-F0-9]{6}$/.test(String(value || '').toUpperCase());
function publicPlayer(p) {
  return { id:p.id, name:p.name, team:p.team, x:p.x, y:p.y, z:p.z, yaw:p.yaw, pitch:p.pitch, hp:p.hp, score:p.score };
}
function removeFromRoom(p) {
  const room = rooms.get(p.room);
  if (!room) return;
  room.players.delete(p.id);
  roomBroadcast(room, { type:'playerLeft', id:p.id });
  if (!room.players.size) rooms.delete(p.room);
}
function leave(ws) {
  const p = clients.get(ws);
  if (!p) return;
  removeFromRoom(p);
  clients.delete(ws);
  if (onlineById.get(p.id) === ws) onlineById.delete(p.id);
  pendingInvites.delete(p.id);
  for (const [target, invite] of pendingInvites) if (invite.fromId === p.id) pendingInvites.delete(target);
}
function joinedPayload(p, room) {
  const roster = [...room.players.values()].filter(x => x.id !== p.id).map(publicPlayer);
  send(p.ws, { type:'joined', id:p.id, playerId:p.id, room:room.code, mode:room.mode, team:p.team, spawn:{x:p.x,y:p.y,z:p.z}, players:roster });
}
function addToRoom(p, room, team) {
  const slot = room.players.size;
  p.room = room.code;
  p.team = team === 'blue' ? 'blue' : 'red';
  p.x = (slot % 5 - 2) * 4;
  p.y = 1.7;
  p.z = slot < 5 ? -8 : 8;
  p.hp = 100;
  room.players.set(p.id, p);
  joinedPayload(p, room);
  roomBroadcast(room, { type:'playerJoined', player:publicPlayer(p) }, p.ws);
  roomBroadcast(room, { type:'roomInfo', room:room.code, mode:room.mode }, p.ws);
}
function join(ws, msg) {
  const roomCode = String(msg.room || '').trim().toUpperCase();
  const mode = msg.mode === 'coop' ? 'coop' : 'pvp';
  let room = roomCode ? rooms.get(roomCode) : null;
  if (roomCode && !room) return send(ws, { type:'error', message:'Room not found.' });
  if (!room) {
    room = [...rooms.values()].find(r => r.mode === mode && r.players.size < MAX_PLAYERS);
    if (!room) {
      let newCode = code();
      while (rooms.has(newCode)) newCode = code();
      room = { code:newCode, mode, players:new Map() };
      rooms.set(newCode, room);
    }
  }
  if (room.players.size >= MAX_PLAYERS) return send(ws, { type:'error', message:'This room is full (10/10).' });
  if (roomCode && room.mode !== mode) return send(ws, { type:'error', message:'That room uses ' + room.mode.toUpperCase() + ' mode.' });
  let id = String(msg.playerId || '').toUpperCase();
  if (!validId(id)) id = 'SZ-' + code();
  if (onlineById.has(id)) return send(ws, { type:'error', message:'That Player ID is already online. Reopen the game on your other device or choose another ID.' });
  const slot = room.players.size;
  const player = { id, name:String(msg.name || 'Player').slice(0,16), team:msg.team === 'blue' ? 'blue' : 'red', x:(slot % 5 - 2) * 4, y:1.7, z:slot < 5 ? -8 : 8, yaw:0, pitch:0, hp:100, score:0, ws, room:room.code, lastState:0, lastHit:0 };
  clients.set(ws, player);
  onlineById.set(id, ws);
  addToRoom(player, room, player.team);
}
function handleInvite(p, msg) {
  const targetId = String(msg.targetId || '').toUpperCase();
  if (!validId(targetId) || targetId === p.id) return send(p.ws, { type:'inviteStatus', ok:false, message:'Enter a valid Player ID.' });
  const targetWs = onlineById.get(targetId);
  if (!targetWs) return send(p.ws, { type:'inviteStatus', ok:false, message:'That player is not online right now.' });
  const target = clients.get(targetWs);
  if (!target) return send(p.ws, { type:'inviteStatus', ok:false, message:'Player is no longer online.' });
  pendingInvites.set(targetId, { fromId:p.id, room:p.room, expires:Date.now()+60000 });
  send(targetWs, { type:'inviteReceived', fromId:p.id, fromName:p.name, room:p.room, team:p.team, mode:(rooms.get(p.room)||{}).mode });
  send(p.ws, { type:'inviteStatus', ok:true, message:'Invitation sent to ' + target.name + '.' });
}
function acceptInvite(p) {
  const invite = pendingInvites.get(p.id);
  if (!invite || invite.expires < Date.now()) {
    pendingInvites.delete(p.id);
    return send(p.ws, { type:'inviteStatus', ok:false, message:'This invitation has expired.' });
  }
  const inviterWs = onlineById.get(invite.fromId);
  const inviter = inviterWs && clients.get(inviterWs);
  const room = rooms.get(invite.room);
  if (!inviter || !room || inviter.room !== room.code) {
    pendingInvites.delete(p.id);
    return send(p.ws, { type:'inviteStatus', ok:false, message:'The inviter is no longer in that room.' });
  }
  if (p.room === room.code) {
    p.team = inviter.team;
    pendingInvites.delete(p.id);
    send(p.ws, { type:'teamChanged', team:p.team, room:room.code });
    roomBroadcast(room, { type:'playerTeam', id:p.id, team:p.team });
    send(inviter.ws, { type:'inviteAccepted', playerId:p.id, playerName:p.name });
    return;
  }
  if (room.players.size >= MAX_PLAYERS) {
    pendingInvites.delete(p.id);
    return send(p.ws, { type:'inviteStatus', ok:false, message:'Your friend’s room is full.' });
  }
  removeFromRoom(p);
  addToRoom(p, room, inviter.team);
  pendingInvites.delete(p.id);
  send(inviter.ws, { type:'inviteAccepted', playerId:p.id, playerName:p.name });
}
wss.on('connection', ws => {
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    const p = clients.get(ws);
    if (!p) {
      if (msg.type === 'join') join(ws, msg);
      return;
    }
    if (msg.type === 'invite') return handleInvite(p, msg);
    if (msg.type === 'inviteAccept') return acceptInvite(p);
    if (msg.type === 'inviteDecline') {
      const invite = pendingInvites.get(p.id);
      if (invite) {
        const inviterWs = onlineById.get(invite.fromId);
        send(inviterWs, { type:'inviteDeclined', playerId:p.id });
        pendingInvites.delete(p.id);
      }
      return;
    }
    const room = rooms.get(p.room);
    if (!room) return;
    if (msg.type === 'state') {
      const now = Date.now(); if (now - p.lastState < 35) return; p.lastState = now;
      const n = v => Number.isFinite(Number(v)) ? Math.max(-100, Math.min(100, Number(v))) : 0;
      p.x=n(msg.x); p.y=Math.max(0,Math.min(10,n(msg.y))); p.z=n(msg.z); p.yaw=n(msg.yaw); p.pitch=n(msg.pitch); p.score=Math.max(0,Math.min(1e7,n(msg.score)));
      p.name=String(msg.name||p.name).slice(0,16);
      roomBroadcast(room, { type:'state', player:publicPlayer(p) }, ws);
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});
server.listen(PORT, () => console.log('Strike Zone multiplayer listening on ' + PORT));