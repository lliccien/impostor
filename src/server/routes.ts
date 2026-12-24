import { Router, Request, Response } from 'express';
import {
  assignRoles,
  createCategory,
  createGameInDb,
  createWord,
  db,
  deleteCategory,
  deletePlayer,
  deleteWord,
  ensurePlayerByName,
  finishGameInDb,
  getGameClues,
  getGameVotes,
  getStatsAndRecords,
  listCategories,
  listPlayers,
  listWords,
  markPlayerEliminatedInDb,
  normalizeText,
  pickRandomCategoryAndWord,
  recordClueInDb,
  recordVoteInDb
} from './db';
import {
  LocalGameCreateRequest,
  LocalGamePlayerAssignment,
  LocalGameSession,
  PlayerRole,
  WinnerSide,
  WordDifficulty
} from '../../shared/types';

export const apiRouter = Router();

// --- Healthcheck (Docker / Dokploy) ---
apiRouter.get('/health', (_req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT 1 as ok').get() as { ok: number };
    res.json({ status: 'ok', db: row?.ok === 1, timestamp: new Date().toISOString() });
  } catch (err: any) {
    res.status(500).json({ status: 'error', error: err.message });
  }
});

// --- Players CRUD ---
apiRouter.get('/players', (_req: Request, res: Response) => {
  try {
    res.json(listPlayers());
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/players', (req: Request, res: Response) => {
  try {
    const { name } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Nombre de jugador obligatorio' });
      return;
    }
    const player = ensurePlayerByName(name);
    res.status(201).json(player);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/players/:id', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const deleted = deletePlayer(id);
    if (!deleted) {
      res.status(404).json({ error: 'Jugador no encontrado' });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- Categories CRUD ---
apiRouter.get('/categories', (_req: Request, res: Response) => {
  try {
    res.json(listCategories());
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/categories', (req: Request, res: Response) => {
  try {
    const { name } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Nombre de categoría obligatorio' });
      return;
    }
    const cat = createCategory(name);
    res.status(201).json(cat);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/categories/:id', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const deleted = deleteCategory(id);
    if (!deleted) {
      res.status(404).json({ error: 'Categoría no encontrada' });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- Words CRUD ---
apiRouter.get('/words', (req: Request, res: Response) => {
  try {
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;
    res.json(listWords(categoryId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

apiRouter.post('/words', (req: Request, res: Response) => {
  try {
    const { categoryId, word, difficulty, hint } = req.body;
    if (!categoryId || !word || typeof word !== 'string') {
      res.status(400).json({ error: 'categoryId y word son obligatorios' });
      return;
    }
    const created = createWord(
      Number(categoryId),
      word,
      difficulty as WordDifficulty,
      typeof hint === 'string' ? hint : undefined
    );
    res.status(201).json(created);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.delete('/words/:id', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const deleted = deleteWord(id);
    if (!deleted) {
      res.status(404).json({ error: 'Palabra no encontrada' });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- Local Games API ---
apiRouter.post('/local-games', (req: Request, res: Response) => {
  try {
    const body = req.body as LocalGameCreateRequest;
    const rawNames = Array.isArray(body.playerNames) ? body.playerNames : [];
    const cleanedNames = Array.from(
      new Set(rawNames.map((n) => n.trim()).filter((n) => n.length > 0))
    );

    if (cleanedNames.length < 3 || cleanedNames.length > 16) {
      res
        .status(400)
        .json({ error: 'Se requieren entre 3 y 16 jugadores únicos para una partida local' });
      return;
    }

    const playerRecords = cleanedNames.map((name) => ensurePlayerByName(name));
    const playerIds = playerRecords.map((p) => p.id);

    const impostorCount = Math.max(
      1,
      Math.min(Number(body.impostorCount) || 1, Math.floor((playerIds.length - 1) / 2))
    );
    const hasMrWhite = Boolean(body.hasMrWhite) && playerIds.length - impostorCount >= 2;
    const totalRounds = Math.max(1, Math.min(Number(body.totalRounds) || 3, 10));

    const picked = pickRandomCategoryAndWord(body.categoryId ? Number(body.categoryId) : null);
    const roleMap = assignRoles(playerIds, impostorCount, hasMrWhite);

    const playersForDb = playerRecords.map((p, idx) => ({
      playerId: p.id,
      role: roleMap.get(p.id) || 'civil',
      isHost: idx === 0
    }));

    const gameId = createGameInDb({
      mode: 'local',
      roomCode: null,
      categoryId: picked.categoryId,
      secretWordId: picked.wordId,
      impostorCount,
      hasMrWhite,
      status: 'playing',
      totalRounds,
      players: playersForDb
    });

    const assignments: LocalGamePlayerAssignment[] = playerRecords.map((p, idx) => ({
      playerId: p.id,
      name: p.name,
      role: roleMap.get(p.id) || 'civil',
      isHost: idx === 0,
      isEliminated: false,
      eliminatedRound: null,
      won: false
    }));

    const session: LocalGameSession = {
      gameId,
      categoryId: picked.categoryId,
      categoryName: picked.categoryName,
      secretWordId: picked.wordId,
      secretWord: picked.word,
      hint: body.impostorHint !== false ? picked.hint : null,
      impostorCount,
      hasMrWhite,
      totalRounds,
      status: 'playing',
      winnerSide: null,
      players: assignments
    };

    res.status(201).json(session);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/local-games/:id/clues', (req: Request, res: Response) => {
  try {
    const gameId = Number(req.params.id);
    const { roundNumber, playerId, clueText } = req.body;
    if (!playerId || !clueText || typeof clueText !== 'string') {
      res.status(400).json({ error: 'playerId y clueText son requeridos' });
      return;
    }
    const item = recordClueInDb(gameId, Number(roundNumber) || 1, Number(playerId), clueText);
    res.status(201).json(item);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/local-games/:id/votes', (req: Request, res: Response) => {
  try {
    const gameId = Number(req.params.id);
    const { roundNumber, votes } = req.body as {
      roundNumber: number;
      votes: { voterId: number; targetId: number }[];
    };

    if (!Array.isArray(votes) || votes.length === 0) {
      res.status(400).json({ error: 'Se requiere una lista de votos' });
      return;
    }

    const saved = votes.map((v) =>
      recordVoteInDb(gameId, Number(roundNumber) || 1, Number(v.voterId), Number(v.targetId))
    );
    res.status(201).json(saved);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/local-games/:id/eliminate', (req: Request, res: Response) => {
  try {
    const gameId = Number(req.params.id);
    const { playerId, roundNumber } = req.body;
    if (!playerId) {
      res.status(400).json({ error: 'playerId es requerido' });
      return;
    }
    markPlayerEliminatedInDb(gameId, Number(playerId), Number(roundNumber) || 1);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/local-games/:id/mr-white-guess', (req: Request, res: Response) => {
  try {
    const gameId = Number(req.params.id);
    const { playerId, guess } = req.body;
    const gameRow = db
      .prepare(
        `SELECT g.id, w.word as secret_word
         FROM games g
         JOIN words w ON w.id = g.secret_word_id
         WHERE g.id = ?`
      )
      .get(gameId) as { id: number; secret_word: string } | undefined;

    if (!gameRow) {
      res.status(404).json({ error: 'Partida no encontrada' });
      return;
    }

    const correct = normalizeText(String(guess || '')) === normalizeText(gameRow.secret_word);
    if (correct) {
      finishGameInDb(gameId, 'mr_white', Number(playerId) || undefined);
    }

    res.json({
      ok: true,
      correct,
      winnerSide: correct ? 'mr_white' : null
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

apiRouter.post('/local-games/:id/finish', (req: Request, res: Response) => {
  try {
    const gameId = Number(req.params.id);
    const { winnerSide, mrWhitePlayerId } = req.body as {
      winnerSide: Exclude<WinnerSide, null>;
      mrWhitePlayerId?: number;
    };

    if (!['civils', 'impostors', 'mr_white'].includes(winnerSide)) {
      res.status(400).json({ error: 'winnerSide inválido' });
      return;
    }

    finishGameInDb(gameId, winnerSide, mrWhitePlayerId);

    const players = db
      .prepare(
        `SELECT gp.player_id as playerId, p.name, gp.role, gp.is_host as isHost,
                gp.is_eliminated as isEliminated, gp.eliminated_round as eliminatedRound, gp.won
         FROM game_players gp
         JOIN players p ON p.id = gp.player_id
         WHERE gp.game_id = ?`
      )
      .all(gameId) as {
      playerId: number;
      name: string;
      role: PlayerRole;
      isHost: number;
      isEliminated: number;
      eliminatedRound: number | null;
      won: number;
    }[];

    res.json({
      ok: true,
      gameId,
      winnerSide,
      players: players.map((p) => ({
        ...p,
        isHost: p.isHost === 1,
        isEliminated: p.isEliminated === 1,
        won: p.won === 1
      })),
      clues: getGameClues(gameId),
      votes: getGameVotes(gameId)
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- Stats & Records API ---
apiRouter.get('/stats', (_req: Request, res: Response) => {
  try {
    const stats = getStatsAndRecords();
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
