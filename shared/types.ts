export type GameMode = 'local' | 'online';
export type GameStatus = 'lobby' | 'playing' | 'finished';
export type PlayerRole = 'civil' | 'impostor' | 'mr_white';
export type WinnerSide = 'civils' | 'impostors' | 'mr_white' | null;
export type WordDifficulty = 'facil' | 'media' | 'dificil';

export type OnlinePhase =
  | 'lobby'
  | 'role_reveal'
  | 'clues'
  | 'voting'
  | 'mr_white_guess'
  | 'round_summary'
  | 'finished';

export interface PlayerRecord {
  id: number;
  name: string;
  created_at: string;
}

export interface CategoryRecord {
  id: number;
  name: string;
  word_count?: number;
}

export interface WordRecord {
  id: number;
  category_id: number;
  category_name?: string;
  word: string;
  difficulty: WordDifficulty;
  hint: string | null;
}

export interface ClueItem {
  id?: number;
  round_number: number;
  player_id: number;
  player_name: string;
  clue_text: string;
  created_at?: string;
}

export interface VoteItem {
  id?: number;
  round_number: number;
  voter_id: number;
  voter_name: string;
  target_id: number;
  target_name: string;
}

export interface PublicRoomPlayer {
  playerId: number;
  name: string;
  isHost: boolean;
  isConnected: boolean;
  isEliminated: boolean;
  eliminatedRound: number | null;
  hasSubmittedClue: boolean;
  hasVoted: boolean;
  hasSeenCard: boolean;
  // Revealed only when the game is finished or the player is eliminated:
  revealedRole?: PlayerRole;
  won?: boolean;
}

export interface PublicRoomState {
  roomCode: string;
  gameId: number | null;
  status: GameStatus;
  phase: OnlinePhase;
  categoryId: number | null;
  categoryName: string;
  impostorCount: number;
  hasMrWhite: boolean;
  impostorHint: boolean;
  totalRounds: number;
  roundMinutes: number | null; // null: sin límite
  timeLeftMs: number | null; // null: reloj detenido
  currentRound: number;
  currentTurnPlayerId: number | null;
  pendingMrWhitePlayerId: number | null;
  players: PublicRoomPlayer[];
  clues: ClueItem[];
  lastRoundResult: RoundResultPayload | null;
  winnerSide: WinnerSide;
  secretWord?: string; // Only populated when status === 'finished'
}

export interface RoleSecretPayload {
  gameId: number;
  roomCode: string;
  playerId: number;
  playerName: string;
  role: PlayerRole;
  categoryName: string;
  secretWord: string | null; // null for impostor and mr_white
  hint: string | null; // only for impostor, when enabled
}

export interface RoundResultPayload {
  roundNumber: number;
  votes: {
    voterId: number;
    voterName: string;
    targetId: number;
    targetName: string;
  }[];
  tally: {
    playerId: number;
    playerName: string;
    count: number;
  }[];
  isTie: boolean;
  eliminatedPlayer: {
    playerId: number;
    playerName: string;
    role: PlayerRole;
  } | null;
  awaitingMrWhiteGuess: boolean;
  message: string;
}

export interface GameFinishedPayload {
  gameId: number;
  roomCode?: string;
  winnerSide: Exclude<WinnerSide, null>;
  reason: string;
  categoryName: string;
  secretWord: string;
  mrWhiteGuess?: {
    playerName: string;
    guess: string;
    correct: boolean;
  };
  players: {
    playerId: number;
    name: string;
    role: PlayerRole;
    isEliminated: boolean;
    eliminatedRound: number | null;
    won: boolean;
  }[];
  clues: ClueItem[];
  votes: VoteItem[];
}

export interface RoomCreatePayload {
  hostName: string;
  categoryId: number | null; // null means random
  impostorCount: number;
  hasMrWhite: boolean;
  impostorHint?: boolean; // default true
  totalRounds: number;
  roundMinutes?: number | null; // default 3, null: sin límite
  sessionToken?: string;
}

export interface RoomJoinPayload {
  roomCode: string;
  playerName: string;
  sessionToken?: string;
}

export interface RoomActionResponse {
  ok: boolean;
  error?: string;
  roomCode?: string;
  playerId?: number;
  playerName?: string;
  sessionToken?: string;
  state?: PublicRoomState;
}

export interface BasicAckResponse {
  ok: boolean;
  error?: string;
}

export interface ServerToClientEvents {
  'room:state': (state: PublicRoomState) => void;
  'game:role_secret': (secret: RoleSecretPayload) => void;
  'game:round_result': (result: RoundResultPayload) => void;
  'game:finished': (summary: GameFinishedPayload) => void;
  'room:notification': (notice: { type: 'info' | 'warning' | 'success'; message: string }) => void;
}

export interface ClientToServerEvents {
  'room:create': (payload: RoomCreatePayload, callback: (res: RoomActionResponse) => void) => void;
  'room:join': (payload: RoomJoinPayload, callback: (res: RoomActionResponse) => void) => void;
  'room:reconnect': (
    payload: { roomCode: string; sessionToken: string },
    callback: (res: RoomActionResponse) => void
  ) => void;
  'room:update_config': (
    payload: {
      roomCode: string;
      categoryId: number | null;
      impostorCount: number;
      hasMrWhite: boolean;
      impostorHint?: boolean;
      totalRounds: number;
      roundMinutes?: number | null;
    },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'game:start': (payload: { roomCode: string }, callback: (res: BasicAckResponse) => void) => void;
  'game:card_seen': (payload: { roomCode: string }) => void;
  'room:leave': () => void;
  'game:call_vote': (payload: { roomCode: string }, callback: (res: BasicAckResponse) => void) => void;
  'game:submit_clue': (
    payload: { roomCode: string; clueText: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'game:submit_vote': (
    payload: { roomCode: string; targetPlayerId: number },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'game:mr_white_guess': (
    payload: { roomCode: string; guess: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'game:next_round': (
    payload: { roomCode: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'game:play_again': (
    payload: { roomCode: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
}

// REST API types for Local Game & Stats
export interface LocalGameCreateRequest {
  playerNames: string[];
  categoryId: number | null;
  impostorCount: number;
  hasMrWhite: boolean;
  impostorHint?: boolean; // default true
  totalRounds: number;
}

export interface LocalGamePlayerAssignment {
  playerId: number;
  name: string;
  role: PlayerRole;
  isHost: boolean;
  isEliminated: boolean;
  eliminatedRound: number | null;
  won: boolean;
}

export interface LocalGameSession {
  gameId: number;
  categoryId: number;
  categoryName: string;
  secretWordId: number;
  secretWord: string;
  hint: string | null; // null when disabled or the word has no hint
  impostorCount: number;
  hasMrWhite: boolean;
  totalRounds: number;
  status: GameStatus;
  winnerSide: WinnerSide;
  players: LocalGamePlayerAssignment[];
}

export interface PlayerStatsRow {
  playerId: number;
  name: string;
  gamesPlayed: number;
  totalWins: number;
  winRate: number;
  currentStreak: number;
  civilGames: number;
  civilWins: number;
  impostorGames: number;
  impostorWins: number;
  mrWhiteGames: number;
  mrWhiteWins: number;
}

export interface RecentGameHistoryItem {
  id: number;
  mode: GameMode;
  room_code: string | null;
  category_name: string;
  secret_word: string;
  impostor_count: number;
  has_mr_white: boolean;
  status: GameStatus;
  winner_side: WinnerSide;
  total_rounds: number;
  started_at: string;
  ended_at: string | null;
  participants: {
    player_id: number;
    name: string;
    role: PlayerRole;
    is_eliminated: boolean;
    eliminated_round: number | null;
    won: boolean;
  }[];
  clues: ClueItem[];
  votes: VoteItem[];
}

export interface StatsApiResponse {
  overview: {
    totalFinishedGames: number;
    totalPlayers: number;
    civilWinCount: number;
    impostorWinCount: number;
    mrWhiteWinCount: number;
  };
  leaderboard: PlayerStatsRow[];
  recentGames: RecentGameHistoryItem[];
}
