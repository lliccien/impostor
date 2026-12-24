import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import {
  CategoryRecord,
  ClueItem,
  GameMode,
  GameStatus,
  PlayerRecord,
  PlayerRole,
  PlayerStatsRow,
  RecentGameHistoryItem,
  StatsApiResponse,
  VoteItem,
  WinnerSide,
  WordDifficulty,
  WordRecord
} from '../../shared/types';
import { INITIAL_SEED } from './seed';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'impostor.db');
const SCHEMA_PATH = path.resolve(process.cwd(), 'schema.sql');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
  db.exec(schemaSql);

  // Migración: las bases creadas antes de las pistas no tienen la columna
  const wordColumns = db.prepare('PRAGMA table_info(words)').all() as { name: string }[];
  if (!wordColumns.some((c) => c.name === 'hint')) {
    db.exec('ALTER TABLE words ADD COLUMN hint TEXT');
  }

  const insertCategory = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
  const getCategory = db.prepare('SELECT id FROM categories WHERE name = ?');
  const insertWord = db.prepare(
    'INSERT OR IGNORE INTO words (category_id, word, difficulty, hint) VALUES (?, ?, ?, ?)'
  );
  const fillHint = db.prepare(
    'UPDATE words SET hint = ? WHERE category_id = ? AND word = ? AND hint IS NULL'
  );

  const seedTx = db.transaction(() => {
    for (const [categoryName, words] of Object.entries(INITIAL_SEED)) {
      insertCategory.run(categoryName);
      const row = getCategory.get(categoryName) as { id: number } | undefined;
      if (!row) continue;
      for (const item of words) {
        insertWord.run(row.id, item.word, item.difficulty, item.hint);
        fillHint.run(item.hint, row.id, item.word);
      }
    }
  });

  seedTx();
}

export function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function ensurePlayerByName(rawName: string): PlayerRecord {
  const name = rawName.trim();
  if (!name) {
    throw new Error('El nombre del jugador no puede estar vacío');
  }
  db.prepare('INSERT OR IGNORE INTO players (name) VALUES (?)').run(name);
  const player = db
    .prepare('SELECT id, name, created_at FROM players WHERE name = ? COLLATE NOCASE')
    .get(name) as PlayerRecord | undefined;
  if (!player) {
    throw new Error(`No se pudo obtener o crear el jugador ${name}`);
  }
  return player;
}

export function listPlayers(): PlayerRecord[] {
  return db
    .prepare('SELECT id, name, created_at FROM players ORDER BY name COLLATE NOCASE ASC')
    .all() as PlayerRecord[];
}

export function deletePlayer(id: number): boolean {
  const res = db.prepare('DELETE FROM players WHERE id = ?').run(id);
  return res.changes > 0;
}

export function listCategories(): CategoryRecord[] {
  return db
    .prepare(
      `SELECT c.id, c.name, COUNT(w.id) as word_count
       FROM categories c
       LEFT JOIN words w ON w.category_id = c.id
       GROUP BY c.id
       ORDER BY c.name COLLATE NOCASE ASC`
    )
    .all() as CategoryRecord[];
}

export function createCategory(rawName: string): CategoryRecord {
  const name = rawName.trim();
  if (!name) throw new Error('Nombre de categoría requerido');
  db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
  const cat = db
    .prepare('SELECT id, name FROM categories WHERE name = ? COLLATE NOCASE')
    .get(name) as CategoryRecord;
  return { ...cat, word_count: 0 };
}

export function deleteCategory(id: number): boolean {
  const res = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  return res.changes > 0;
}

export function listWords(categoryId?: number): WordRecord[] {
  if (categoryId) {
    return db
      .prepare(
        `SELECT w.id, w.category_id, c.name as category_name, w.word, w.difficulty, w.hint
         FROM words w
         JOIN categories c ON c.id = w.category_id
         WHERE w.category_id = ?
         ORDER BY w.word COLLATE NOCASE ASC`
      )
      .all(categoryId) as WordRecord[];
  }
  return db
    .prepare(
      `SELECT w.id, w.category_id, c.name as category_name, w.word, w.difficulty, w.hint
       FROM words w
       JOIN categories c ON c.id = w.category_id
       ORDER BY c.name COLLATE NOCASE ASC, w.word COLLATE NOCASE ASC`
    )
    .all() as WordRecord[];
}

export function createWord(
  categoryId: number,
  rawWord: string,
  difficulty: WordDifficulty = 'media',
  rawHint?: string
): WordRecord {
  const word = rawWord.trim();
  if (!word) throw new Error('La palabra es obligatoria');
  const validDiff: WordDifficulty = ['facil', 'media', 'dificil'].includes(difficulty)
    ? difficulty
    : 'media';

  const info = db
    .prepare('INSERT INTO words (category_id, word, difficulty, hint) VALUES (?, ?, ?, ?)')
    .run(categoryId, word, validDiff, rawHint?.trim() || null);

  return db
    .prepare(
      `SELECT w.id, w.category_id, c.name as category_name, w.word, w.difficulty, w.hint
       FROM words w
       JOIN categories c ON c.id = w.category_id
       WHERE w.id = ?`
    )
    .get(Number(info.lastInsertRowid)) as WordRecord;
}

export function deleteWord(id: number): boolean {
  const res = db.prepare('DELETE FROM words WHERE id = ?').run(id);
  return res.changes > 0;
}

export function pickRandomCategoryAndWord(preferredCategoryId: number | null): {
  categoryId: number;
  categoryName: string;
  wordId: number;
  word: string;
  hint: string | null;
} {
  let categoryRow: { id: number; name: string } | undefined;

  if (preferredCategoryId) {
    categoryRow = db
      .prepare(
        `SELECT c.id, c.name
         FROM categories c
         WHERE c.id = ? AND EXISTS (SELECT 1 FROM words w WHERE w.category_id = c.id)`
      )
      .get(preferredCategoryId) as { id: number; name: string } | undefined;
  }

  if (!categoryRow) {
    categoryRow = db
      .prepare(
        `SELECT c.id, c.name
         FROM categories c
         WHERE EXISTS (SELECT 1 FROM words w WHERE w.category_id = c.id)
         ORDER BY RANDOM()
         LIMIT 1`
      )
      .get() as { id: number; name: string } | undefined;
  }

  if (!categoryRow) {
    throw new Error('No hay categorías con palabras disponibles en la base de datos');
  }

  const wordRow = db
    .prepare('SELECT id, word, hint FROM words WHERE category_id = ? ORDER BY RANDOM() LIMIT 1')
    .get(categoryRow.id) as { id: number; word: string; hint: string | null } | undefined;

  if (!wordRow) {
    throw new Error('No se encontró palabra para la categoría seleccionada');
  }

  return {
    categoryId: categoryRow.id,
    categoryName: categoryRow.name,
    wordId: wordRow.id,
    word: wordRow.word,
    hint: wordRow.hint
  };
}

export function assignRoles(
  playerIds: number[],
  impostorCount: number,
  hasMrWhite: boolean
): Map<number, PlayerRole> {
  const total = playerIds.length;
  if (total < 3) {
    throw new Error('Se requieren al menos 3 jugadores para iniciar');
  }
  const clampedImpostors = Math.max(1, Math.min(impostorCount, Math.floor((total - 1) / 2)));
  const mrWhiteCount = hasMrWhite && total - clampedImpostors >= 2 ? 1 : 0;

  const shuffled = [...playerIds];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const roles = new Map<number, PlayerRole>();
  shuffled.forEach((pid, index) => {
    if (index < clampedImpostors) {
      roles.set(pid, 'impostor');
    } else if (index < clampedImpostors + mrWhiteCount) {
      roles.set(pid, 'mr_white');
    } else {
      roles.set(pid, 'civil');
    }
  });

  return roles;
}

export function createGameInDb(params: {
  mode: GameMode;
  roomCode: string | null;
  categoryId: number;
  secretWordId: number;
  impostorCount: number;
  hasMrWhite: boolean;
  status: GameStatus;
  totalRounds: number;
  players: { playerId: number; role: PlayerRole; isHost: boolean }[];
}): number {
  const insertGame = db.prepare(
    `INSERT INTO games (
      mode, room_code, category_id, secret_word_id,
      impostor_count, has_mr_white, status, total_rounds, started_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  const insertGamePlayer = db.prepare(
    `INSERT INTO game_players (
      game_id, player_id, role, is_host, is_eliminated, won
    ) VALUES (?, ?, ?, ?, 0, 0)`
  );

  const tx = db.transaction(() => {
    const res = insertGame.run(
      params.mode,
      params.roomCode,
      params.categoryId,
      params.secretWordId,
      params.impostorCount,
      params.hasMrWhite ? 1 : 0,
      params.status,
      params.totalRounds
    );
    const gameId = Number(res.lastInsertRowid);
    for (const p of params.players) {
      insertGamePlayer.run(gameId, p.playerId, p.role, p.isHost ? 1 : 0);
    }
    return gameId;
  });

  return tx();
}

export function recordClueInDb(
  gameId: number,
  roundNumber: number,
  playerId: number,
  clueText: string
): ClueItem {
  const clean = clueText.trim();
  const info = db
    .prepare(
      `INSERT INTO clues (game_id, round_number, player_id, clue_text)
       VALUES (?, ?, ?, ?)`
    )
    .run(gameId, roundNumber, playerId, clean);

  return db
    .prepare(
      `SELECT c.id, c.round_number, c.player_id, p.name as player_name, c.clue_text, c.created_at
       FROM clues c
       JOIN players p ON p.id = c.player_id
       WHERE c.id = ?`
    )
    .get(Number(info.lastInsertRowid)) as ClueItem;
}

export function recordVoteInDb(
  gameId: number,
  roundNumber: number,
  voterId: number,
  targetId: number
): VoteItem {
  const info = db
    .prepare(
      `INSERT INTO votes (game_id, round_number, voter_id, target_id)
       VALUES (?, ?, ?, ?)`
    )
    .run(gameId, roundNumber, voterId, targetId);

  return db
    .prepare(
      `SELECT v.id, v.round_number, v.voter_id, pv.name as voter_name,
              v.target_id, pt.name as target_name
       FROM votes v
       JOIN players pv ON pv.id = v.voter_id
       JOIN players pt ON pt.id = v.target_id
       WHERE v.id = ?`
    )
    .get(Number(info.lastInsertRowid)) as VoteItem;
}

export function markPlayerEliminatedInDb(
  gameId: number,
  playerId: number,
  roundNumber: number
): void {
  db.prepare(
    `UPDATE game_players
     SET is_eliminated = 1, eliminated_round = ?
     WHERE game_id = ? AND player_id = ?`
  ).run(roundNumber, gameId, playerId);
}

export function finishGameInDb(
  gameId: number,
  winnerSide: Exclude<WinnerSide, null>,
  winningMrWhitePlayerId?: number
): void {
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE games
       SET status = 'finished', winner_side = ?, ended_at = datetime('now')
       WHERE id = ?`
    ).run(winnerSide, gameId);

    if (winnerSide === 'civils') {
      db.prepare(
        `UPDATE game_players SET won = CASE WHEN role = 'civil' THEN 1 ELSE 0 END WHERE game_id = ?`
      ).run(gameId);
    } else if (winnerSide === 'impostors') {
      db.prepare(
        `UPDATE game_players SET won = CASE WHEN role = 'impostor' THEN 1 ELSE 0 END WHERE game_id = ?`
      ).run(gameId);
    } else if (winnerSide === 'mr_white') {
      if (winningMrWhitePlayerId) {
        db.prepare(
          `UPDATE game_players SET won = CASE WHEN player_id = ? THEN 1 ELSE 0 END WHERE game_id = ?`
        ).run(winningMrWhitePlayerId, gameId);
      } else {
        db.prepare(
          `UPDATE game_players SET won = CASE WHEN role = 'mr_white' THEN 1 ELSE 0 END WHERE game_id = ?`
        ).run(gameId);
      }
    }
  });

  tx();
}

export function getGameClues(gameId: number): ClueItem[] {
  return db
    .prepare(
      `SELECT c.id, c.round_number, c.player_id, p.name as player_name, c.clue_text, c.created_at
       FROM clues c
       JOIN players p ON p.id = c.player_id
       WHERE c.game_id = ?
       ORDER BY c.round_number ASC, c.id ASC`
    )
    .all(gameId) as ClueItem[];
}

export function getGameVotes(gameId: number): VoteItem[] {
  return db
    .prepare(
      `SELECT v.id, v.round_number, v.voter_id, pv.name as voter_name,
              v.target_id, pt.name as target_name
       FROM votes v
       JOIN players pv ON pv.id = v.voter_id
       JOIN players pt ON pt.id = v.target_id
       WHERE v.game_id = ?
       ORDER BY v.round_number ASC, v.id ASC`
    )
    .all(gameId) as VoteItem[];
}

export function getStatsAndRecords(): StatsApiResponse {
  const overviewRow = db
    .prepare(
      `SELECT
        COUNT(*) as totalFinishedGames,
        SUM(CASE WHEN winner_side = 'civils' THEN 1 ELSE 0 END) as civilWinCount,
        SUM(CASE WHEN winner_side = 'impostors' THEN 1 ELSE 0 END) as impostorWinCount,
        SUM(CASE WHEN winner_side = 'mr_white' THEN 1 ELSE 0 END) as mrWhiteWinCount
       FROM games
       WHERE status = 'finished'`
    )
    .get() as {
    totalFinishedGames: number;
    civilWinCount: number | null;
    impostorWinCount: number | null;
    mrWhiteWinCount: number | null;
  };

  const totalPlayersRow = db.prepare('SELECT COUNT(*) as cnt FROM players').get() as {
    cnt: number;
  };

  const rawStats = db
    .prepare(
      `SELECT
        p.id as playerId,
        p.name as name,
        COUNT(gp.id) as gamesPlayed,
        SUM(CASE WHEN gp.won = 1 THEN 1 ELSE 0 END) as totalWins,
        SUM(CASE WHEN gp.role = 'civil' THEN 1 ELSE 0 END) as civilGames,
        SUM(CASE WHEN gp.role = 'civil' AND gp.won = 1 THEN 1 ELSE 0 END) as civilWins,
        SUM(CASE WHEN gp.role = 'impostor' THEN 1 ELSE 0 END) as impostorGames,
        SUM(CASE WHEN gp.role = 'impostor' AND gp.won = 1 THEN 1 ELSE 0 END) as impostorWins,
        SUM(CASE WHEN gp.role = 'mr_white' THEN 1 ELSE 0 END) as mrWhiteGames,
        SUM(CASE WHEN gp.role = 'mr_white' AND gp.won = 1 THEN 1 ELSE 0 END) as mrWhiteWins
       FROM players p
       LEFT JOIN game_players gp ON gp.player_id = p.id
       LEFT JOIN games g ON g.id = gp.game_id AND g.status = 'finished'
       GROUP BY p.id
       HAVING COUNT(g.id) > 0
       ORDER BY totalWins DESC, gamesPlayed DESC, p.name ASC`
    )
    .all() as {
    playerId: number;
    name: string;
    gamesPlayed: number;
    totalWins: number;
    civilGames: number;
    civilWins: number;
    impostorGames: number;
    impostorWins: number;
    mrWhiteGames: number;
    mrWhiteWins: number;
  }[];

  // Calculate current win streak per player over finished games
  const playerOutcomesStmt = db.prepare(
    `SELECT gp.won
     FROM game_players gp
     JOIN games g ON g.id = gp.game_id
     WHERE gp.player_id = ? AND g.status = 'finished'
     ORDER BY COALESCE(g.ended_at, g.started_at) DESC, g.id DESC`
  );

  // Recompute counts filtering strictly on finished games
  const finishedStatsRows = db
    .prepare(
      `SELECT
        p.id as playerId,
        p.name as name,
        COUNT(g.id) as gamesPlayed,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.won = 1 THEN 1 ELSE 0 END), 0) as totalWins,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'civil' THEN 1 ELSE 0 END), 0) as civilGames,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'civil' AND gp.won = 1 THEN 1 ELSE 0 END), 0) as civilWins,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'impostor' THEN 1 ELSE 0 END), 0) as impostorGames,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'impostor' AND gp.won = 1 THEN 1 ELSE 0 END), 0) as impostorWins,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'mr_white' THEN 1 ELSE 0 END), 0) as mrWhiteGames,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.role = 'mr_white' AND gp.won = 1 THEN 1 ELSE 0 END), 0) as mrWhiteWins
       FROM players p
       JOIN game_players gp ON gp.player_id = p.id
       JOIN games g ON g.id = gp.game_id AND g.status = 'finished'
       GROUP BY p.id
       ORDER BY totalWins DESC, gamesPlayed DESC, p.name ASC`
    )
    .all() as typeof rawStats;

  const leaderboard: PlayerStatsRow[] = finishedStatsRows.map((row) => {
    const outcomes = playerOutcomesStmt.all(row.playerId) as { won: number }[];
    let streak = 0;
    for (const o of outcomes) {
      if (o.won === 1) streak++;
      else break;
    }
    const winRate =
      row.gamesPlayed > 0 ? Math.round((row.totalWins / row.gamesPlayed) * 1000) / 10 : 0;
    return {
      ...row,
      winRate,
      currentStreak: streak
    };
  });

  const gamesRows = db
    .prepare(
      `SELECT
        g.id, g.mode, g.room_code, c.name as category_name, w.word as secret_word,
        g.impostor_count, g.has_mr_white, g.status, g.winner_side,
        g.total_rounds, g.started_at, g.ended_at
       FROM games g
       JOIN categories c ON c.id = g.category_id
       JOIN words w ON w.id = g.secret_word_id
       WHERE g.status = 'finished'
       ORDER BY COALESCE(g.ended_at, g.started_at) DESC, g.id DESC
       LIMIT 20`
    )
    .all() as {
    id: number;
    mode: GameMode;
    room_code: string | null;
    category_name: string;
    secret_word: string;
    impostor_count: number;
    has_mr_white: number;
    status: GameStatus;
    winner_side: WinnerSide;
    total_rounds: number;
    started_at: string;
    ended_at: string | null;
  }[];

  const participantsStmt = db.prepare(
    `SELECT gp.player_id, p.name, gp.role, gp.is_eliminated, gp.eliminated_round, gp.won
     FROM game_players gp
     JOIN players p ON p.id = gp.player_id
     WHERE gp.game_id = ?
     ORDER BY gp.id ASC`
  );

  const recentGames: RecentGameHistoryItem[] = gamesRows.map((g) => {
    const rawParticipants = participantsStmt.all(g.id) as {
      player_id: number;
      name: string;
      role: PlayerRole;
      is_eliminated: number;
      eliminated_round: number | null;
      won: number;
    }[];

    return {
      ...g,
      has_mr_white: g.has_mr_white === 1,
      participants: rawParticipants.map((p) => ({
        player_id: p.player_id,
        name: p.name,
        role: p.role,
        is_eliminated: p.is_eliminated === 1,
        eliminated_round: p.eliminated_round,
        won: p.won === 1
      })),
      clues: getGameClues(g.id),
      votes: getGameVotes(g.id)
    };
  });

  return {
    overview: {
      totalFinishedGames: overviewRow.totalFinishedGames || 0,
      totalPlayers: totalPlayersRow.cnt || 0,
      civilWinCount: overviewRow.civilWinCount || 0,
      impostorWinCount: overviewRow.impostorWinCount || 0,
      mrWhiteWinCount: overviewRow.mrWhiteWinCount || 0
    },
    leaderboard,
    recentGames
  };
}
