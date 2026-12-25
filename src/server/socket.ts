import { Server, Socket } from 'socket.io';
import crypto from 'crypto';
import {
  BasicAckResponse,
  ClientToServerEvents,
  ClueItem,
  GameFinishedPayload,
  OnlinePhase,
  PlayerRole,
  PublicRoomPlayer,
  PublicRoomState,
  RoleSecretPayload,
  RoomActionResponse,
  RoomCreatePayload,
  RoomJoinPayload,
  RoundResultPayload,
  ServerToClientEvents,
  VoteItem,
  WinnerSide
} from '../../shared/types';
import {
  assignRoles,
  createGameInDb,
  ensurePlayerByName,
  finishGameInDb,
  listCategories,
  markPlayerEliminatedInDb,
  normalizeText,
  pickRandomCategoryAndWord,
  recordClueInDb,
  recordVoteInDb
} from './db';

interface InternalRoomPlayer {
  playerId: number;
  name: string;
  sessionToken: string;
  socketId: string | null;
  isHost: boolean;
  isConnected: boolean;
  role: PlayerRole;
  isEliminated: boolean;
  eliminatedRound: number | null;
  won: boolean;
}

interface InternalRoom {
  roomCode: string;
  gameId: number | null;
  status: 'lobby' | 'playing' | 'finished';
  phase: OnlinePhase;
  categoryId: number | null;
  categoryName: string;
  secretWordId: number | null;
  secretWord: string | null;
  secretHint: string | null;
  impostorCount: number;
  hasMrWhite: boolean;
  impostorHint: boolean;
  totalRounds: number;
  currentRound: number;
  roundMinutes: number | null;
  roundEndsAt: number | null;
  roundTimer: NodeJS.Timeout | null;
  seenCards: Set<number>;
  turnOrder: number[]; // playerIds in round order
  currentTurnPlayerId: number | null;
  pendingMrWhitePlayerId: number | null;
  players: Map<number, InternalRoomPlayer>;
  clues: ClueItem[];
  allVotes: VoteItem[];
  roundCluesSubmitted: Set<number>; // playerIds in currentRound
  roundVotesSubmitted: Map<number, number>; // voterId -> targetId in currentRound
  lastRoundResult: RoundResultPayload | null;
  winnerSide: WinnerSide;
  finishSummary: GameFinishedPayload | null;
  createdAt: number;
}

const rooms = new Map<string, InternalRoom>();
const socketToRoom = new Map<string, { roomCode: string; playerId: number }>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 6);
}

function generateSessionToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function resolveCategoryLabel(categoryId: number | null): string {
  if (!categoryId) return 'Aleatoria';
  const cats = listCategories();
  const found = cats.find((c) => c.id === categoryId);
  return found ? found.name : 'Aleatoria';
}

function parseRoundMinutes(value: unknown): number | null {
  if (value === null) return null;
  return Math.max(1, Math.min(Math.round(Number(value)) || 3, 15));
}

function clearRoundTimer(room: InternalRoom): void {
  if (room.roundTimer) clearTimeout(room.roundTimer);
  room.roundTimer = null;
  room.roundEndsAt = null;
}

function buildPublicRoomState(room: InternalRoom): PublicRoomState {
  const isFinished = room.status === 'finished';
  const playersList: PublicRoomPlayer[] = Array.from(room.players.values()).map((p) => {
    const item: PublicRoomPlayer = {
      playerId: p.playerId,
      name: p.name,
      isHost: p.isHost,
      isConnected: p.isConnected,
      isEliminated: p.isEliminated,
      eliminatedRound: p.eliminatedRound,
      hasSubmittedClue: room.roundCluesSubmitted.has(p.playerId),
      hasVoted: room.roundVotesSubmitted.has(p.playerId),
      hasSeenCard: room.seenCards.has(p.playerId)
    };
    if (isFinished || p.isEliminated) {
      item.revealedRole = p.role;
    }
    if (isFinished) {
      item.won = p.won;
    }
    return item;
  });

  const state: PublicRoomState = {
    roomCode: room.roomCode,
    gameId: room.gameId,
    status: room.status,
    phase: room.phase,
    categoryId: room.categoryId,
    categoryName: room.categoryName,
    impostorCount: room.impostorCount,
    hasMrWhite: room.hasMrWhite,
    impostorHint: room.impostorHint,
    totalRounds: room.totalRounds,
    roundMinutes: room.roundMinutes,
    timeLeftMs: room.roundEndsAt === null ? null : Math.max(0, room.roundEndsAt - Date.now()),
    currentRound: room.currentRound,
    currentTurnPlayerId: room.currentTurnPlayerId,
    pendingMrWhitePlayerId: room.pendingMrWhitePlayerId,
    players: playersList,
    clues: room.clues,
    lastRoundResult: room.lastRoundResult,
    winnerSide: room.winnerSide
  };

  if (isFinished && room.secretWord) {
    state.secretWord = room.secretWord;
  }

  return state;
}

function emitRoomState(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: InternalRoom
): void {
  const publicState = buildPublicRoomState(room);
  io.to(room.roomCode).emit('room:state', publicState);
}

function buildRoleSecretForPlayer(
  room: InternalRoom,
  player: InternalRoomPlayer
): RoleSecretPayload {
  return {
    gameId: room.gameId || 0,
    roomCode: room.roomCode,
    playerId: player.playerId,
    playerName: player.name,
    role: player.role,
    categoryName: room.categoryName,
    secretWord: player.role === 'civil' ? room.secretWord : null,
    hint: player.role === 'impostor' && room.impostorHint ? room.secretHint : null
  };
}

function getAlivePlayers(room: InternalRoom): InternalRoomPlayer[] {
  return Array.from(room.players.values()).filter((p) => !p.isEliminated);
}

function computeNextTurnPlayerId(room: InternalRoom): number | null {
  for (const pid of room.turnOrder) {
    const p = room.players.get(pid);
    if (p && p.isConnected && !p.isEliminated && !room.roundCluesSubmitted.has(pid)) {
      return pid;
    }
  }
  return null;
}

function evaluateGameEndOrContinue(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: InternalRoom,
  mrWhiteGuessInfo?: { playerName: string; guess: string; correct: boolean; playerId: number }
): void {
  if (!room.gameId || !room.secretWord) return;

  if (mrWhiteGuessInfo && mrWhiteGuessInfo.correct) {
    finalizeRoomGame(
      io,
      room,
      'mr_white',
      `¡${mrWhiteGuessInfo.playerName} (Sr. Blanco) adivinó la palabra secreta "${room.secretWord}"!`,
      mrWhiteGuessInfo
    );
    return;
  }

  const alive = getAlivePlayers(room);
  const aliveImpostors = alive.filter((p) => p.role === 'impostor').length;
  const aliveCivils = alive.filter((p) => p.role === 'civil').length;

  if (aliveImpostors === 0) {
    finalizeRoomGame(
      io,
      room,
      'civils',
      '¡Todos los impostores han sido descubiertos y eliminados! Ganan los Civiles.',
      mrWhiteGuessInfo
    );
    return;
  }

  if (aliveImpostors >= aliveCivils) {
    finalizeRoomGame(
      io,
      room,
      'impostors',
      'Los impostores igualan o superan en número a los civiles restantes. ¡Ganan los Impostores!',
      mrWhiteGuessInfo
    );
    return;
  }

  if (room.currentRound >= room.totalRounds) {
    finalizeRoomGame(
      io,
      room,
      'impostors',
      `Se completaron las ${room.totalRounds} rondas sin descubrir a todos los impostores. ¡Ganan los Impostores!`,
      mrWhiteGuessInfo
    );
    return;
  }

  // Continue to round_summary so players can review votes and advance to next round
  room.phase = 'round_summary';
  emitRoomState(io, room);
}

function finalizeRoomGame(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: InternalRoom,
  winnerSide: Exclude<WinnerSide, null>,
  reason: string,
  mrWhiteGuessInfo?: { playerName: string; guess: string; correct: boolean; playerId: number }
): void {
  if (!room.gameId || !room.secretWord) return;

  finishGameInDb(room.gameId, winnerSide, mrWhiteGuessInfo?.playerId);
  clearRoundTimer(room);

  room.status = 'finished';
  room.phase = 'finished';
  room.winnerSide = winnerSide;
  room.currentTurnPlayerId = null;
  room.pendingMrWhitePlayerId = null;

  for (const p of room.players.values()) {
    if (winnerSide === 'civils') {
      p.won = p.role === 'civil';
    } else if (winnerSide === 'impostors') {
      p.won = p.role === 'impostor';
    } else if (winnerSide === 'mr_white') {
      p.won = mrWhiteGuessInfo
        ? p.playerId === mrWhiteGuessInfo.playerId
        : p.role === 'mr_white';
    }
  }

  const summary: GameFinishedPayload = {
    gameId: room.gameId,
    roomCode: room.roomCode,
    winnerSide,
    reason,
    categoryName: room.categoryName,
    secretWord: room.secretWord,
    mrWhiteGuess: mrWhiteGuessInfo
      ? {
          playerName: mrWhiteGuessInfo.playerName,
          guess: mrWhiteGuessInfo.guess,
          correct: mrWhiteGuessInfo.correct
        }
      : undefined,
    players: Array.from(room.players.values()).map((p) => ({
      playerId: p.playerId,
      name: p.name,
      role: p.role,
      isEliminated: p.isEliminated,
      eliminatedRound: p.eliminatedRound,
      won: p.won
    })),
    clues: room.clues,
    votes: room.allVotes
  };

  room.finishSummary = summary;
  emitRoomState(io, room);
  io.to(room.roomCode).emit('game:finished', summary);
}

type IoServer = Server<ClientToServerEvents, ServerToClientEvents>;

function openVoting(room: InternalRoom): void {
  room.phase = 'voting';
  room.currentTurnPlayerId = null;
  room.roundVotesSubmitted.clear();
}

function openClues(io: IoServer, room: InternalRoom): void {
  room.phase = 'clues';
  room.currentTurnPlayerId = computeNextTurnPlayerId(room);
  if (room.roundMinutes !== null) {
    const ms = room.roundMinutes * 60_000;
    room.roundEndsAt = Date.now() + ms;
    room.roundTimer = setTimeout(() => {
      room.roundTimer = null;
      // Al agotarse el tiempo se pasa a votar; la votación no tiene límite
      if (room.phase === 'clues') openVoting(room);
      emitRoomState(io, room);
    }, ms);
  }
  emitRoomState(io, room);
}

// Las pistas y la votación esperan a que los conectados vean su palabra
function beginRound(io: IoServer, room: InternalRoom): void {
  clearRoundTimer(room);
  room.seenCards.clear();
  room.roundCluesSubmitted.clear();
  room.roundVotesSubmitted.clear();
  room.lastRoundResult = null;
  room.phase = 'role_reveal';
  room.currentTurnPlayerId = null;
  emitRoomState(io, room);
}

// Continúa la partida sin esperar a los jugadores desconectados
function advanceIfReady(io: IoServer, room: InternalRoom): void {
  if (room.status !== 'playing') return;
  const present = getAlivePlayers(room).filter((p) => p.isConnected);
  if (present.length === 0) return;

  if (room.phase === 'role_reveal') {
    if (present.every((p) => room.seenCards.has(p.playerId))) openClues(io, room);
  } else if (room.phase === 'clues') {
    const current = room.players.get(room.currentTurnPlayerId ?? -1);
    if (current?.isConnected) return;
    room.currentTurnPlayerId = computeNextTurnPlayerId(room);
    if (room.currentTurnPlayerId === null) openVoting(room);
    emitRoomState(io, room);
  } else if (room.phase === 'voting') {
    if (
      room.roundVotesSubmitted.size > 0 &&
      present.every((p) => room.roundVotesSubmitted.has(p.playerId))
    ) {
      resolveVotes(io, room);
    }
  }
}

function resolveVotes(io: IoServer, room: InternalRoom): void {
  if (!room.gameId) return;
  clearRoundTimer(room);

  // Tally votes for current round
  const counts = new Map<number, number>();
  const roundVoteDetails: RoundResultPayload['votes'] = [];

  for (const [voterId, targId] of room.roundVotesSubmitted.entries()) {
    const vPlayer = room.players.get(voterId);
    const tPlayer = room.players.get(targId);
    if (vPlayer && tPlayer) {
      roundVoteDetails.push({
        voterId,
        voterName: vPlayer.name,
        targetId: targId,
        targetName: tPlayer.name
      });
      counts.set(targId, (counts.get(targId) || 0) + 1);
    }
  }

  const tally = Array.from(counts.entries())
    .map(([pid, count]) => ({
      playerId: pid,
      playerName: room.players.get(pid)?.name || 'Jugador',
      count
    }))
    .sort((a, b) => b.count - a.count);

  const topCount = tally.length > 0 ? tally[0].count : 0;
  const topCandidates = tally.filter((t) => t.count === topCount);
  const isTie = topCandidates.length !== 1;

  let eliminatedPlayer: RoundResultPayload['eliminatedPlayer'] = null;
  let awaitingMrWhiteGuess = false;
  let message = '';

  if (isTie) {
    message = '¡Empate en la votación! Nadie fue expulsado en esta ronda.';
  } else {
    const elimTarget = room.players.get(topCandidates[0].playerId)!;
    elimTarget.isEliminated = true;
    elimTarget.eliminatedRound = room.currentRound;
    markPlayerEliminatedInDb(room.gameId, elimTarget.playerId, room.currentRound);

    eliminatedPlayer = {
      playerId: elimTarget.playerId,
      playerName: elimTarget.name,
      role: elimTarget.role
    };

    const roleLabel =
      elimTarget.role === 'impostor'
        ? 'IMPOSTOR'
        : elimTarget.role === 'mr_white'
        ? 'SR. BLANCO'
        : 'CIVIL';

    if (elimTarget.role === 'mr_white') {
      awaitingMrWhiteGuess = true;
      room.phase = 'mr_white_guess';
      room.pendingMrWhitePlayerId = elimTarget.playerId;
      message = `¡${elimTarget.name} fue descubierto y era SR. BLANCO! Tiene una oportunidad de adivinar la palabra secreta para robar la victoria.`;
    } else {
      message = `${elimTarget.name} fue expulsado por la mayoría. Su rol era: ${roleLabel}.`;
    }
  }

  const roundResult: RoundResultPayload = {
    roundNumber: room.currentRound,
    votes: roundVoteDetails,
    tally,
    isTie,
    eliminatedPlayer,
    awaitingMrWhiteGuess,
    message
  };

  room.lastRoundResult = roundResult;
  io.to(room.roomCode).emit('game:round_result', roundResult);

  if (awaitingMrWhiteGuess) {
    emitRoomState(io, room);
  } else {
    evaluateGameEndOrContinue(io, room);
  }
}

export function setupSocketServer(
  io: Server<ClientToServerEvents, ServerToClientEvents>
): void {
  io.on('connection', (socket: Socket<ClientToServerEvents, ServerToClientEvents>) => {
    // 1. Create room
    socket.on('room:create', (payload: RoomCreatePayload, callback) => {
      try {
        const hostName = (payload.hostName || '').trim();
        if (!hostName) {
          callback({ ok: false, error: 'Ingresa tu nombre para crear la sala' });
          return;
        }

        const playerRec = ensurePlayerByName(hostName);
        const roomCode = generateRoomCode();
        const sessionToken = payload.sessionToken || generateSessionToken();
        const categoryId = payload.categoryId ? Number(payload.categoryId) : null;

        const hostPlayer: InternalRoomPlayer = {
          playerId: playerRec.id,
          name: playerRec.name,
          sessionToken,
          socketId: socket.id,
          isHost: true,
          isConnected: true,
          role: 'civil',
          isEliminated: false,
          eliminatedRound: null,
          won: false
        };

        const room: InternalRoom = {
          roomCode,
          gameId: null,
          status: 'lobby',
          phase: 'lobby',
          categoryId,
          categoryName: resolveCategoryLabel(categoryId),
          secretWordId: null,
          secretWord: null,
          secretHint: null,
          impostorCount: Math.max(1, Math.min(Number(payload.impostorCount) || 1, 3)),
          hasMrWhite: Boolean(payload.hasMrWhite),
          impostorHint: payload.impostorHint !== false,
          totalRounds: Math.max(1, Math.min(Number(payload.totalRounds) || 3, 10)),
          currentRound: 0,
          roundMinutes: parseRoundMinutes(payload.roundMinutes),
          roundEndsAt: null,
          roundTimer: null,
          seenCards: new Set(),
          turnOrder: [],
          currentTurnPlayerId: null,
          pendingMrWhitePlayerId: null,
          players: new Map([[playerRec.id, hostPlayer]]),
          clues: [],
          allVotes: [],
          roundCluesSubmitted: new Set(),
          roundVotesSubmitted: new Map(),
          lastRoundResult: null,
          winnerSide: null,
          finishSummary: null,
          createdAt: Date.now()
        };

        rooms.set(roomCode, room);
        socketToRoom.set(socket.id, { roomCode, playerId: playerRec.id });
        socket.join(roomCode);

        const state = buildPublicRoomState(room);
        callback({
          ok: true,
          roomCode,
          playerId: playerRec.id,
          playerName: playerRec.name,
          sessionToken,
          state
        });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'Error al crear la sala' });
      }
    });

    // 2. Join room
    socket.on('room:join', (payload: RoomJoinPayload, callback) => {
      try {
        const roomCode = (payload.roomCode || '').trim().toUpperCase();
        const playerName = (payload.playerName || '').trim();
        if (!roomCode || !playerName) {
          callback({ ok: false, error: 'Código de sala y nombre son obligatorios' });
          return;
        }

        const room = rooms.get(roomCode);
        if (!room) {
          callback({ ok: false, error: `No existe la sala "${roomCode}"` });
          return;
        }

        const playerRec = ensurePlayerByName(playerName);
        const existing = room.players.get(playerRec.id);

        if (existing) {
          // Allow reconnection if token matches or player was disconnected
          if (
            existing.isConnected &&
            existing.socketId &&
            existing.socketId !== socket.id &&
            payload.sessionToken !== existing.sessionToken
          ) {
            callback({
              ok: false,
              error: `Ya hay un jugador conectado con el nombre "${playerRec.name}" en esta sala`
            });
            return;
          }

          existing.socketId = socket.id;
          existing.isConnected = true;
          socketToRoom.set(socket.id, { roomCode, playerId: existing.playerId });
          socket.join(roomCode);

          const state = buildPublicRoomState(room);
          callback({
            ok: true,
            roomCode,
            playerId: existing.playerId,
            playerName: existing.name,
            sessionToken: existing.sessionToken,
            state
          });

          emitRoomState(io, room);
          if (room.status === 'playing' || room.status === 'finished') {
            socket.emit('game:role_secret', buildRoleSecretForPlayer(room, existing));
          }
          if (room.status === 'finished' && room.finishSummary) {
            socket.emit('game:finished', room.finishSummary);
          }
          return;
        }

        if (room.status !== 'lobby') {
          callback({
            ok: false,
            error: 'La partida ya está en curso. Solo pueden reconectarse jugadores de la sala.'
          });
          return;
        }

        if (room.players.size >= 16) {
          callback({ ok: false, error: 'La sala está llena (máximo 16 jugadores)' });
          return;
        }

        const sessionToken = payload.sessionToken || generateSessionToken();
        const newPlayer: InternalRoomPlayer = {
          playerId: playerRec.id,
          name: playerRec.name,
          sessionToken,
          socketId: socket.id,
          isHost: room.players.size === 0,
          isConnected: true,
          role: 'civil',
          isEliminated: false,
          eliminatedRound: null,
          won: false
        };

        room.players.set(playerRec.id, newPlayer);
        socketToRoom.set(socket.id, { roomCode, playerId: playerRec.id });
        socket.join(roomCode);

        const state = buildPublicRoomState(room);
        callback({
          ok: true,
          roomCode,
          playerId: playerRec.id,
          playerName: playerRec.name,
          sessionToken,
          state
        });

        emitRoomState(io, room);
        io.to(roomCode).emit('room:notification', {
          type: 'info',
          message: `${playerRec.name} se unió a la sala`
        });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'Error al unirse a la sala' });
      }
    });

    // 3. Reconnect by sessionToken
    socket.on('room:reconnect', ({ roomCode, sessionToken }, callback) => {
      const code = (roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        callback({ ok: false, error: 'La sala ya no está activa' });
        return;
      }

      const found = Array.from(room.players.values()).find(
        (p) => p.sessionToken === sessionToken
      );
      if (!found) {
        callback({ ok: false, error: 'Sesión no encontrada en esta sala' });
        return;
      }

      found.socketId = socket.id;
      found.isConnected = true;
      socketToRoom.set(socket.id, { roomCode: code, playerId: found.playerId });
      socket.join(code);

      const state = buildPublicRoomState(room);
      callback({
        ok: true,
        roomCode: code,
        playerId: found.playerId,
        playerName: found.name,
        sessionToken: found.sessionToken,
        state
      });

      emitRoomState(io, room);

      if (room.status === 'playing' || room.status === 'finished') {
        socket.emit('game:role_secret', buildRoleSecretForPlayer(room, found));
      }
      if (room.status === 'finished' && room.finishSummary) {
        socket.emit('game:finished', room.finishSummary);
      }
    });

    // 4. Update config in lobby
    socket.on('room:update_config', (payload, callback) => {
      const room = rooms.get((payload.roomCode || '').toUpperCase());
      const mapping = socketToRoom.get(socket.id);
      if (!room || !mapping) {
        callback({ ok: false, error: 'Sala no encontrada' });
        return;
      }
      const player = room.players.get(mapping.playerId);
      if (!player || !player.isHost) {
        callback({ ok: false, error: 'Solo el anfitrión puede cambiar la configuración' });
        return;
      }
      if (room.status !== 'lobby') {
        callback({ ok: false, error: 'No se puede cambiar configuración durante la partida' });
        return;
      }

      room.categoryId = payload.categoryId ? Number(payload.categoryId) : null;
      room.categoryName = resolveCategoryLabel(room.categoryId);
      room.impostorCount = Math.max(1, Math.min(Number(payload.impostorCount) || 1, 3));
      room.hasMrWhite = Boolean(payload.hasMrWhite);
      room.impostorHint = payload.impostorHint ?? room.impostorHint;
      if (payload.roundMinutes !== undefined) {
        room.roundMinutes = parseRoundMinutes(payload.roundMinutes);
      }
      room.totalRounds = Math.max(1, Math.min(Number(payload.totalRounds) || 3, 10));

      emitRoomState(io, room);
      callback({ ok: true });
    });

    // 5. Start game
    socket.on('game:start', ({ roomCode }, callback) => {
      try {
        const code = (roomCode || '').toUpperCase();
        const room = rooms.get(code);
        const mapping = socketToRoom.get(socket.id);
        if (!room || !mapping) {
          callback({ ok: false, error: 'Sala no encontrada' });
          return;
        }

        const caller = room.players.get(mapping.playerId);
        if (!caller || !caller.isHost) {
          callback({ ok: false, error: 'Solo el anfitrión puede iniciar la partida' });
          return;
        }

        const playerIds = Array.from(room.players.keys());
        if (playerIds.length < 3) {
          callback({
            ok: false,
            error: 'Se necesitan al menos 3 jugadores conectados para iniciar la partida'
          });
          return;
        }

        const clampedImpostors = Math.max(
          1,
          Math.min(room.impostorCount, Math.floor((playerIds.length - 1) / 2))
        );
        const effectiveMrWhite = room.hasMrWhite && playerIds.length - clampedImpostors >= 2;

        const picked = pickRandomCategoryAndWord(room.categoryId);
        const roleMap = assignRoles(playerIds, clampedImpostors, effectiveMrWhite);

        // Randomize turn order
        const turnOrder = [...playerIds];
        for (let i = turnOrder.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [turnOrder[i], turnOrder[j]] = [turnOrder[j], turnOrder[i]];
        }

        const dbPlayers: { playerId: number; role: PlayerRole; isHost: boolean }[] = [];
        for (const p of room.players.values()) {
          const assigned = roleMap.get(p.playerId) || 'civil';
          p.role = assigned;
          p.isEliminated = false;
          p.eliminatedRound = null;
          p.won = false;
          dbPlayers.push({
            playerId: p.playerId,
            role: assigned,
            isHost: p.isHost
          });
        }

        const gameId = createGameInDb({
          mode: 'online',
          roomCode: room.roomCode,
          categoryId: picked.categoryId,
          secretWordId: picked.wordId,
          impostorCount: clampedImpostors,
          hasMrWhite: effectiveMrWhite,
          status: 'playing',
          totalRounds: room.totalRounds,
          players: dbPlayers
        });

        room.gameId = gameId;
        room.status = 'playing';
        room.categoryName = picked.categoryName;
        room.secretWordId = picked.wordId;
        room.secretWord = picked.word;
        room.secretHint = picked.hint;
        room.impostorCount = clampedImpostors;
        room.hasMrWhite = effectiveMrWhite;
        room.currentRound = 1;
        room.turnOrder = turnOrder;
        room.clues = [];
        room.allVotes = [];
        room.winnerSide = null;
        room.finishSummary = null;
        room.pendingMrWhitePlayerId = null;

        // Emit private role_secret ONLY to each individual player's socket
        for (const p of room.players.values()) {
          if (p.socketId) {
            io.to(p.socketId).emit('game:role_secret', buildRoleSecretForPlayer(room, p));
          }
        }

        beginRound(io, room);
        callback({ ok: true });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'No se pudo iniciar la partida' });
      }
    });

    // 6. Submit clue
    socket.on('game:submit_clue', ({ roomCode, clueText }, callback) => {
      try {
        const code = (roomCode || '').toUpperCase();
        const room = rooms.get(code);
        const mapping = socketToRoom.get(socket.id);
        if (!room || !mapping || !room.gameId) {
          callback({ ok: false, error: 'Partida no activa' });
          return;
        }

        if (room.status !== 'playing' || room.phase !== 'clues') {
          callback({ ok: false, error: 'No estamos en fase de pistas' });
          return;
        }

        const player = room.players.get(mapping.playerId);
        if (!player || player.isEliminated) {
          callback({ ok: false, error: 'No puedes enviar pistas si estás eliminado' });
          return;
        }

        if (room.currentTurnPlayerId !== player.playerId) {
          callback({ ok: false, error: 'Aún no es tu turno de dar pista' });
          return;
        }

        const cleanClue = (clueText || '').trim();
        if (!cleanClue) {
          callback({ ok: false, error: 'La pista no puede estar vacía' });
          return;
        }

        const savedClue = recordClueInDb(
          room.gameId,
          room.currentRound,
          player.playerId,
          cleanClue
        );
        room.clues.push(savedClue);
        room.roundCluesSubmitted.add(player.playerId);

        const nextPlayerId = computeNextTurnPlayerId(room);
        room.currentTurnPlayerId = nextPlayerId;

        // All connected alive players gave their clues -> move to voting
        if (nextPlayerId === null) openVoting(room);

        emitRoomState(io, room);
        callback({ ok: true });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'Error al registrar la pista' });
      }
    });

    // 7. Submit vote
    socket.on('game:submit_vote', ({ roomCode, targetPlayerId }, callback) => {
      try {
        const code = (roomCode || '').toUpperCase();
        const room = rooms.get(code);
        const mapping = socketToRoom.get(socket.id);
        if (!room || !mapping || !room.gameId) {
          callback({ ok: false, error: 'Partida no activa' });
          return;
        }

        if (room.status !== 'playing' || room.phase !== 'voting') {
          callback({ ok: false, error: 'No estamos en fase de votación' });
          return;
        }

        const voter = room.players.get(mapping.playerId);
        if (!voter || voter.isEliminated) {
          callback({ ok: false, error: 'Los jugadores eliminados no pueden votar' });
          return;
        }

        if (room.roundVotesSubmitted.has(voter.playerId)) {
          callback({ ok: false, error: 'Ya enviaste tu voto en esta ronda' });
          return;
        }

        const target = room.players.get(Number(targetPlayerId));
        if (!target || target.isEliminated) {
          callback({ ok: false, error: 'Jugador objetivo inválido' });
          return;
        }

        const savedVote = recordVoteInDb(
          room.gameId,
          room.currentRound,
          voter.playerId,
          target.playerId
        );
        room.allVotes.push(savedVote);
        room.roundVotesSubmitted.set(voter.playerId, target.playerId);

        const alivePlayers = getAlivePlayers(room).filter((p) => p.isConnected);
        const allVoted = alivePlayers.every((p) => room.roundVotesSubmitted.has(p.playerId));

        if (!allVoted) {
          emitRoomState(io, room);
          callback({ ok: true });
          return;
        }

        resolveVotes(io, room);
        callback({ ok: true });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'Error al procesar el voto' });
      }
    });

    // 8. Mr. White word guess
    socket.on('game:mr_white_guess', ({ roomCode, guess }, callback) => {
      try {
        const code = (roomCode || '').toUpperCase();
        const room = rooms.get(code);
        const mapping = socketToRoom.get(socket.id);
        if (!room || !mapping || !room.gameId || !room.secretWord) {
          callback({ ok: false, error: 'Partida no activa' });
          return;
        }

        if (room.phase !== 'mr_white_guess' || !room.pendingMrWhitePlayerId) {
          callback({ ok: false, error: 'No está activo el turno de adivinanza de Sr. Blanco' });
          return;
        }

        const caller = room.players.get(mapping.playerId);
        if (
          !caller ||
          (caller.playerId !== room.pendingMrWhitePlayerId && !caller.isHost)
        ) {
          callback({ ok: false, error: 'Solo Sr. Blanco puede enviar la palabra secreta' });
          return;
        }

        const mrWhitePlayer = room.players.get(room.pendingMrWhitePlayerId)!;
        const cleanGuess = (guess || '').trim();
        const isCorrect = normalizeText(cleanGuess) === normalizeText(room.secretWord);

        room.pendingMrWhitePlayerId = null;

        evaluateGameEndOrContinue(io, room, {
          playerId: mrWhitePlayer.playerId,
          playerName: mrWhitePlayer.name,
          guess: cleanGuess,
          correct: isCorrect
        });

        callback({ ok: true });
      } catch (err: any) {
        callback({ ok: false, error: err.message || 'Error al verificar adivinanza' });
      }
    });

    // 9. Advance to next round after round_summary
    socket.on('game:next_round', ({ roomCode }, callback) => {
      const code = (roomCode || '').toUpperCase();
      const room = rooms.get(code);
      const mapping = socketToRoom.get(socket.id);
      if (!room || !mapping) {
        callback({ ok: false, error: 'Sala no encontrada' });
        return;
      }

      if (room.status !== 'playing' || room.phase !== 'round_summary') {
        callback({ ok: false, error: 'La sala no está esperando pasar a la siguiente ronda' });
        return;
      }

      room.currentRound += 1;
      beginRound(io, room);
      callback({ ok: true });
    });

    // 10. Play again (return room to lobby or restart)
    socket.on('game:play_again', ({ roomCode }, callback) => {
      const code = (roomCode || '').toUpperCase();
      const room = rooms.get(code);
      const mapping = socketToRoom.get(socket.id);
      if (!room || !mapping) {
        callback({ ok: false, error: 'Sala no encontrada' });
        return;
      }

      const caller = room.players.get(mapping.playerId);
      if (!caller || !caller.isHost) {
        callback({ ok: false, error: 'Solo el anfitrión puede reiniciar la sala al lobby' });
        return;
      }

      clearRoundTimer(room);
      room.seenCards.clear();
      room.gameId = null;
      room.status = 'lobby';
      room.phase = 'lobby';
      room.secretWordId = null;
      room.secretWord = null;
      room.secretHint = null;
      room.currentRound = 0;
      room.currentTurnPlayerId = null;
      room.pendingMrWhitePlayerId = null;
      room.clues = [];
      room.allVotes = [];
      room.roundCluesSubmitted.clear();
      room.roundVotesSubmitted.clear();
      room.lastRoundResult = null;
      room.winnerSide = null;
      room.finishSummary = null;

      for (const p of room.players.values()) {
        p.isEliminated = false;
        p.eliminatedRound = null;
        p.won = false;
        p.role = 'civil';
      }

      emitRoomState(io, room);
      callback({ ok: true });
    });

    socket.on('game:card_seen', ({ roomCode }) => {
      const room = rooms.get((roomCode || '').toUpperCase());
      const mapping = socketToRoom.get(socket.id);
      if (!room || !mapping || mapping.roomCode !== room.roomCode) return;
      if (room.phase !== 'role_reveal') return;
      room.seenCards.add(mapping.playerId);
      emitRoomState(io, room);
      advanceIfReady(io, room);
    });

    // Cualquier jugador no expulsado puede abrir la votación sin esperar las pistas
    socket.on('game:call_vote', ({ roomCode }, callback) => {
      const room = rooms.get((roomCode || '').toUpperCase());
      const mapping = socketToRoom.get(socket.id);
      if (!room || !mapping || mapping.roomCode !== room.roomCode) {
        callback({ ok: false, error: 'Sala no encontrada' });
        return;
      }
      if (room.status !== 'playing' || room.phase !== 'clues') {
        callback({ ok: false, error: 'Todavía no se puede llamar a votación' });
        return;
      }
      const player = room.players.get(mapping.playerId);
      if (!player || player.isEliminated) {
        callback({ ok: false, error: 'Los jugadores eliminados no pueden llamar a votación' });
        return;
      }
      openVoting(room);
      emitRoomState(io, room);
      io.to(room.roomCode).emit('room:notification', {
        type: 'info',
        message: `🗳️ ${player.name} llamó a votación`
      });
      callback({ ok: true });
    });

    // Salir de la sala o perder la conexión
    const handleDeparture = () => {
      const mapping = socketToRoom.get(socket.id);
      if (!mapping) return;
      socketToRoom.delete(socket.id);

      const room = rooms.get(mapping.roomCode);
      if (!room) return;

      const player = room.players.get(mapping.playerId);
      if (!player) return;

      if (player.socketId === socket.id) {
        player.isConnected = false;
        player.socketId = null;
      }

      // If host disconnected while in lobby, assign host to another connected player if available
      if (player.isHost) {
        const connectedOther = Array.from(room.players.values()).find(
          (p) => p.isConnected && p.playerId !== player.playerId
        );
        if (connectedOther) {
          player.isHost = false;
          connectedOther.isHost = true;
        }
      }

      emitRoomState(io, room);
      advanceIfReady(io, room);
    };

    socket.on('disconnect', handleDeparture);
    socket.on('room:leave', () => {
      const mapping = socketToRoom.get(socket.id);
      if (mapping) socket.leave(mapping.roomCode);
      handleDeparture();
    });
  });
}
