// server.js
// Node.js + Express + Socket.IO server for Traitors game
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
  }
});

const PORT = process.env.PORT || 3000;

// Serve client files from /client directory
app.use(express.static(path.join(__dirname, 'client')));

// Simple in-memory storage for lobbies
const lobbies = {}; // lobbyId -> {players: [], hostSocketId, phase, round, votes, traitorVotes, settings}

function genId(len=6){
  return Math.random().toString(36).substring(2,2+len).toUpperCase();
}

io.on('connection', (socket) => {
  console.log('connessione socket', socket.id);

  socket.on('create_lobby', (cb) => {
    const lobbyId = genId(5);
    lobbies[lobbyId] = {
      players: [],
      host: socket.id,
      phase: 'setup',
      round: 0,
      votes: {},
      traitorVotes: {},
      settings: {}
    };
    socket.join(lobbyId);
    socket.lobbyId = lobbyId;
    socket.role = 'host';
    console.log('Lobby creata', lobbyId);
    cb({ ok:true, lobbyId });
    io.to(lobbyId).emit('lobby_update', lobbies[lobbyId]);
  });

  socket.on('join_lobby', ({ lobbyId, displayName }, cb) => {
    const lobby = lobbies[lobbyId];
    if (!lobby) { cb({ ok:false, error:'Lobby non trovata' }); return; }
    const player = {
      id: genId(6),
      name: displayName || ('Player'+genId(3)),
      socketId: socket.id,
      alive: true,
      role: null,
      isHost: false
    };
    lobby.players.push(player);
    socket.join(lobbyId);
    socket.lobbyId = lobbyId;
    socket.playerId = player.id;
    socket.role = 'player';
    console.log(`${player.name} entrato in lobby ${lobbyId}`);
    io.to(lobbyId).emit('lobby_update', lobby);
    cb({ ok:true, player, lobby });
  });

  socket.on('start_night', () => {
    const lobbyId = socket.lobbyId;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    lobby.phase = 'night';
    lobby.round = (lobby.round || 0) + 1;
    // reset votes
    lobby.traitorVotes = {};
    io.to(lobbyId).emit('night_start', { round: lobby.round, players: lobby.players });
    io.to(lobbyId).emit('lobby_update', lobby);
    console.log('Notte iniziata in lobby', lobbyId);
  });

  socket.on('traitor_vote', ({ targetId }, cb) => {
    const lobbyId = socket.lobbyId;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    // ensure voter is traitor
    const voter = lobby.players.find(p => p.socketId === socket.id);
    if (!voter || voter.role !== 'TRAITOR') { if(cb) cb({ ok:false, error:'Non autorizzato' }); return; }
    lobby.traitorVotes[voter.id] = targetId;
    io.to(lobbyId).emit('traitor_votes_update', lobby.traitorVotes);
    // Check if all traitors voted
    const traitors = lobby.players.filter(p => p.role === 'TRAITOR' && p.alive);
    const votedCount = Object.keys(lobby.traitorVotes).length;
    if (votedCount >= traitors.length) {
      // compute victim (most votes)
      const tally = {};
      for (const vid in lobby.traitorVotes) {
        const t = lobby.traitorVotes[vid];
        tally[t] = (tally[t] || 0) + 1;
      }
      let victimId = null;
      let maxv = -1;
      for (const k in tally) {
        if (tally[k] > maxv) { maxv = tally[k]; victimId = k; }
      }
      // apply victim
      const victim = lobby.players.find(p => p.id === victimId);
      if (victim) victim.alive = false;
      lobby.phase = 'day';
      io.to(lobbyId).emit('night_result', { victimId, victimName: victim ? victim.name : null });
      io.to(lobbyId).emit('lobby_update', lobby);
    }
    if(cb) cb({ ok:true });
  });

  socket.on('start_day_vote', () => {
    const lobbyId = socket.lobbyId;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    lobby.phase = 'voting';
    lobby.votes = {};
    io.to(lobbyId).emit('day_vote_start', { players: lobby.players });
    io.to(lobbyId).emit('lobby_update', lobby);
  });

  socket.on('day_vote', ({ targetId }, cb) => {
    const lobbyId = socket.lobbyId;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    const voter = lobby.players.find(p => p.socketId === socket.id);
    if (!voter || !voter.alive) { if(cb) cb({ ok:false, error:'Non autorizzato' }); return; }
    lobby.votes[voter.id] = targetId;
    io.to(lobbyId).emit('day_votes_update', lobby.votes);
    // If all alive players voted, tally
    const alive = lobby.players.filter(p => p.alive);
    if (Object.keys(lobby.votes).length >= alive.length) {
      const tally = {};
      for (const k in lobby.votes) {
        const t = lobby.votes[k];
        tally[t] = (tally[t] || 0) + 1;
      }
      let victimId = null;
      let maxv = -1;
      for (const k in tally) {
        if (tally[k] > maxv) { maxv = tally[k]; victimId = k; }
      }
      const victim = lobby.players.find(p => p.id === victimId);
      if (victim) victim.alive = false;
      lobby.phase = 'day_result';
      io.to(lobbyId).emit('day_result', { victimId, victimName: victim ? victim.name : null });
      io.to(lobbyId).emit('lobby_update', lobby);
    }
    if(cb) cb({ ok:true });
  });

  socket.on('assign_roles', () => {
    const lobbyId = socket.lobbyId;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    const players = lobby.players;
    const count = players.length;
    const traitorsCount = Math.max(1, Math.round(count / 4));
    // shuffle
    const arr = players.slice().sort(() => Math.random() - 0.5);
    const traitorIds = arr.slice(0, traitorsCount).map(p => p.id);
    for (const p of players) {
      p.role = traitorIds.includes(p.id) ? 'TRAITOR' : 'FAITHFUL';
      p.alive = true;
    }
    io.to(lobbyId).emit('lobby_update', lobby);
  });

  socket.on('disconnect', () => {
    // remove player from lobby if exists
    const lobbyId = socket.lobbyId;
    if (!lobbyId) return;
    const lobby = lobbies[lobbyId];
    if (!lobby) return;
    lobby.players = lobby.players.filter(p => p.socketId !== socket.id);
    io.to(lobbyId).emit('lobby_update', lobby);
    console.log('disconnected', socket.id);
  });

});

server.listen(PORT, () => {
  console.log('Server avviato su port', PORT);
});
