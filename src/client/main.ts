import { io, Socket } from 'socket.io-client';
import {
  CategoryRecord,
  ClientToServerEvents,
  ClueItem,
  GameFinishedPayload,
  LocalGameSession,
  PlayerRecord,
  PlayerRole,
  PublicRoomState,
  RoleSecretPayload,
  RoundResultPayload,
  ServerToClientEvents,
  StatsApiResponse,
  VoteItem,
  WinnerSide,
  WordDifficulty,
  WordRecord
} from '../../shared/types';

type NavTab = 'home' | 'words' | 'stats';
type HomeSubView =
  | 'selector'
  | 'local_setup'
  | 'local_play'
  | 'online_create'
  | 'online_join'
  | 'online_room';

type LocalPlayPhase =
  | 'pass_device'
  | 'reveal_role'
  | 'clues'
  | 'voting'
  | 'round_result'
  | 'mr_white_guess'
  | 'finished';

interface LocalPlayState {
  session: LocalGameSession;
  phase: LocalPlayPhase;
  revealIndex: number;
  currentRound: number;
  votes: VoteItem[];
  votingIndex: number;
  currentRoundVotes: { voterId: number; targetId: number }[];
  lastEliminated: { playerId: number; name: string; role: PlayerRole } | null;
  lastRoundTie: boolean;
  lastRoundTally: { name: string; count: number }[];
  winnerReason: string;
  deadline: number | null; // fin del reloj de la ronda
}

interface StoredOnlineSession {
  roomCode: string;
  sessionToken: string;
  playerId: number;
  playerName: string;
}

const STORAGE_KEY_ONLINE = 'impostor_online_session_v1';
const STORAGE_KEY_THEME = 'impostor_theme_v1';

type ThemeMode = 'dark' | 'light';
let currentTheme: ThemeMode = 'dark';

function applyTheme(theme: ThemeMode): void {
  currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORAGE_KEY_THEME, theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.textContent = theme === 'dark' ? '☀️ Claro' : '🌙 Oscuro';
  }
}

function initTheme(): void {
  const saved = localStorage.getItem(STORAGE_KEY_THEME) as ThemeMode | null;
  if (saved === 'light' || saved === 'dark') {
    applyTheme(saved);
  } else {
    applyTheme('dark');
  }
}

// Global UI state
let currentTab: NavTab = 'home';
let homeSubView: HomeSubView = 'selector';

let categories: CategoryRecord[] = [];
let wordsList: WordRecord[] = [];
let selectedWordCategoryFilter: number | undefined = undefined;
let savedPlayers: PlayerRecord[] = [];
let statsData: StatsApiResponse | null = null;

// Local mode setup state
let localSetupPlayers: string[] = ['Ana', 'Maria', 'Jingle', 'Ludwring'];
let localCategoryId: number | null = null;
let localImpostorCount = 1;
let localHasMrWhite = false;
let localTotalRounds = 3;
let localImpostorHint = true;
let localRoundMinutes: number | null = 3;
let localPlayState: LocalPlayState | null = null;

// Online mode state
const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io();
let onlineRoomState: PublicRoomState | null = null;
let myOnlinePlayerId: number | null = null;
let myOnlinePlayerName: string = '';
let myRoleSecret: RoleSecretPayload | null = null;
let isOnlineRoleCardRevealed = false;
let onlineFinishedSummary: GameFinishedPayload | null = null;
let prefillJoinCode = '';
let onlineDeadline: number | null = null;
let lastRevealKey = '';

function setRoomState(state: PublicRoomState): void {
  onlineRoomState = state;
  onlineDeadline = state.timeLeftMs === null ? null : Date.now() + state.timeLeftMs;
  // Cada ronda con reloj vuelve a ocultar la tarjeta
  const key = `${state.gameId}:${state.currentRound}`;
  if (state.phase === 'role_reveal' && key !== lastRevealKey) {
    lastRevealKey = key;
    isOnlineRoleCardRevealed = false;
  }
}

// DOM references
const appRoot = document.getElementById('app-root') as HTMLElement;
const toastContainer = document.getElementById('toast-container') as HTMLElement;

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message: string, type: 'info' | 'success' | 'warning' = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

function roleLabel(role: PlayerRole): string {
  if (role === 'impostor') return 'IMPOSTOR';
  if (role === 'mr_white') return 'SR. BLANCO';
  return 'CIVIL';
}

function roleBadgeHtml(role: PlayerRole): string {
  return `<span class="badge badge-${role}">${roleLabel(role)}</span>`;
}

function hintHtml(hint: string | null): string {
  return hint ? `<p style="margin-top: 6px;">💡 Pista: <strong>${escapeHtml(hint)}</strong></p>` : '';
}

function formatClock(deadline: number): string {
  const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  if (secs === 0) return '⏰ Tiempo agotado';
  return `⏱️ ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function clockHtml(deadline: number | null): string {
  if (deadline === null) return '';
  return `<div class="secret-word-value round-clock" data-deadline="${deadline}" style="text-align: center; margin-bottom: 12px;">${formatClock(
    deadline
  )}</div>`;
}

function roundOptionsHtml(selected: number): string {
  return Array.from({ length: 10 }, (_, i) => i + 1)
    .map(
      (r) =>
        `<option value="${r}" ${selected === r ? 'selected' : ''}>${r} ronda${r > 1 ? 's' : ''}</option>`
    )
    .join('');
}

function minuteOptionsHtml(selected: number | null): string {
  const options = Array.from({ length: 15 }, (_, i) => i + 1).map(
    (m) =>
      `<option value="${m}" ${selected === m ? 'selected' : ''}>${m} minuto${m > 1 ? 's' : ''}</option>`
  );
  return `<option value="" ${selected === null ? 'selected' : ''}>Sin límite</option>${options.join('')}`;
}

// Actualiza el reloj sin redibujar la vista, para no borrar lo que se escribe
setInterval(() => {
  document.querySelectorAll<HTMLElement>('.round-clock').forEach((el) => {
    el.textContent = formatClock(Number(el.dataset.deadline));
  });

  const st = localPlayState;
  if (st && st.phase === 'clues' && st.deadline !== null && Date.now() >= st.deadline) {
    st.phase = 'voting';
    st.votingIndex = 0;
    st.currentRoundVotes = [];
    showToast('⏰ Tiempo agotado. ¡A votar!', 'warning');
    if (currentTab === 'home' && homeSubView === 'local_play') render();
  }
}, 250);

function winnerLabel(winner: WinnerSide): string {
  if (winner === 'civils') return '🎉 ¡Ganan los Civiles!';
  if (winner === 'impostors') return '🕵️ ¡Ganan los Impostores!';
  if (winner === 'mr_white') return '🎩 ¡Gana Sr. Blanco!';
  return 'En curso';
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Error en la petición al servidor');
  }
  return data as T;
}

async function loadInitialCatalogs(): Promise<void> {
  try {
    const [cats, pls] = await Promise.all([
      apiFetch<CategoryRecord[]>('/api/categories'),
      apiFetch<PlayerRecord[]>('/api/players')
    ]);
    categories = cats;
    savedPlayers = pls;
  } catch (err: any) {
    showToast(err.message || 'Error cargando catálogos', 'warning');
  }
}

function saveOnlineSession(sess: StoredOnlineSession): void {
  localStorage.setItem(STORAGE_KEY_ONLINE, JSON.stringify(sess));
}

function getStoredOnlineSession(): StoredOnlineSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ONLINE);
    if (!raw) return null;
    return JSON.parse(raw) as StoredOnlineSession;
  } catch {
    return null;
  }
}

function clearStoredOnlineSession(): void {
  localStorage.removeItem(STORAGE_KEY_ONLINE);
}

// --- Socket.IO Event Listeners ---
socket.on('connect', () => {
  const stored = getStoredOnlineSession();
  if (stored && stored.roomCode && stored.sessionToken) {
    socket.emit(
      'room:reconnect',
      { roomCode: stored.roomCode, sessionToken: stored.sessionToken },
      (res) => {
        if (res.ok && res.state && res.playerId) {
          setRoomState(res.state);
          myOnlinePlayerId = res.playerId;
          myOnlinePlayerName = res.playerName || stored.playerName;
          currentTab = 'home';
          homeSubView = 'online_room';
          render();
        } else {
          clearStoredOnlineSession();
        }
      }
    );
  }
});

socket.on('room:state', (state) => {
  setRoomState(state);
  if (state.status === 'lobby') {
    myRoleSecret = null;
    onlineFinishedSummary = null;
    isOnlineRoleCardRevealed = false;
  }
  if (currentTab === 'home' && homeSubView === 'online_room') {
    render();
  }
});

socket.on('game:role_secret', (secret) => {
  myRoleSecret = secret;
  isOnlineRoleCardRevealed = false;
  showToast('🔒 Se te ha asignado tu rol secreto. Toca tu tarjeta para verlo.', 'success');
  if (currentTab === 'home' && homeSubView === 'online_room') {
    render();
  }
});

socket.on('game:round_result', (result: RoundResultPayload) => {
  showToast(result.message, result.eliminatedPlayer ? 'warning' : 'info');
  if (currentTab === 'home' && homeSubView === 'online_room') {
    render();
  }
});

socket.on('game:finished', (summary: GameFinishedPayload) => {
  onlineFinishedSummary = summary;
  showToast(summary.reason, 'success');
  if (currentTab === 'home' && homeSubView === 'online_room') {
    render();
  }
});

socket.on('room:notification', (notice) => {
  showToast(notice.message, notice.type);
});

// --- Top Navigation Switching ---
function setActiveTab(tab: NavTab): void {
  currentTab = tab;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const nav = (btn as HTMLElement).dataset.nav;
    btn.classList.toggle('active', nav === tab);
  });

  if (tab === 'words') {
    Promise.all([
      apiFetch<CategoryRecord[]>('/api/categories'),
      apiFetch<PlayerRecord[]>('/api/players')
    ]).then(async ([cats, pls]) => {
      categories = cats;
      savedPlayers = pls;
      // Se muestra una categoría a la vez
      if (!cats.some((c) => c.id === selectedWordCategoryFilter)) {
        selectedWordCategoryFilter = cats[0]?.id;
      }
      wordsList = selectedWordCategoryFilter
        ? await apiFetch<WordRecord[]>(`/api/words?categoryId=${selectedWordCategoryFilter}`)
        : [];
      render();
    });
    return;
  }

  if (tab === 'stats') {
    apiFetch<StatsApiResponse>('/api/stats').then((st) => {
      statsData = st;
      render();
    });
    return;
  }

  render();
}

// --- Rendering Views ---
function render(): void {
  if (currentTab === 'words') {
    renderWordsAndCategoriesView();
    return;
  }
  if (currentTab === 'stats') {
    renderStatsView();
    return;
  }

  // Home subviews
  switch (homeSubView) {
    case 'local_setup':
      renderLocalSetupView();
      break;
    case 'local_play':
      renderLocalPlayView();
      break;
    case 'online_create':
      renderOnlineCreateView();
      break;
    case 'online_join':
      renderOnlineJoinView();
      break;
    case 'online_room':
      renderOnlineRoomView();
      break;
    case 'selector':
    default:
      renderModeSelectorView();
      break;
  }
}

function renderModeSelectorView(): void {
  const hasActiveOnline = Boolean(onlineRoomState && myOnlinePlayerId);

  appRoot.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">Elige el modo de juego</h2>
          <p class="section-desc">
            Descubre quién miente entre tus amigos. Todos reciben la palabra secreta excepto el <strong>Impostor</strong> (y <strong>Sr. Blanco</strong>).
          </p>
        </div>
        ${
          hasActiveOnline
            ? `<button class="btn btn-primary btn-sm" id="btn-return-room">
                 ⚡ Volver a Sala ${escapeHtml(onlineRoomState!.roomCode)}
               </button>`
            : ''
        }
      </div>

      <div class="mode-grid">
        <div class="mode-card">
          <div>
            <span class="mode-tag">Modo A · 1 Dispositivo</span>
            <div class="mode-icon">📱</div>
            <h3>Pasar el Dispositivo</h3>
            <p class="section-desc" style="margin-top: 6px;">
              De 3 a 16 jugadores en una misma pantalla. Incluye pantalla de transición privada antes de revelar el rol de cada jugador.
            </p>
          </div>
          <button class="btn btn-primary btn-block" id="btn-go-local">
            Jugar en este dispositivo
          </button>
        </div>

        <div class="mode-card">
          <div>
            <span class="mode-tag">Modo B · Tiempo Real</span>
            <div class="mode-icon">🌐</div>
            <h3>Crear Sala en Línea</h3>
            <p class="section-desc" style="margin-top: 6px;">
              Crea una sala con código corto para compartir por WhatsApp. Cada jugador ve su rol y vota en secreto desde su propio celular.
            </p>
          </div>
          <button class="btn btn-primary btn-block" id="btn-go-online-create">
            Crear Sala Online
          </button>
        </div>

        <div class="mode-card">
          <div>
            <span class="mode-tag">Modo B · Unirse</span>
            <div class="mode-icon">🔑</div>
            <h3>Unirse con Código</h3>
            <p class="section-desc" style="margin-top: 6px;">
              ¿Un amigo ya creó la sala? Ingresa tu nombre y el código de 5 letras para entrar al Lobby en tiempo real.
            </p>
          </div>
          <button class="btn btn-secondary btn-block" id="btn-go-online-join">
            Ingresar Código de Sala
          </button>
        </div>
      </div>
    </section>

    <section class="card">
      <h3 style="margin-bottom: 10px;">📜 Reglas rápidas</h3>
      <div class="mode-grid">
        <div>
          <strong>1. Roles Secretos</strong>
          <p class="section-desc">Los Civiles ven la palabra secreta. Los Impostores saben la categoría pero no la palabra. Sr. Blanco no conoce nada.</p>
        </div>
        <div>
          <strong>2. Rondas de Pistas</strong>
          <p class="section-desc">Por turno, cada jugador dice una palabra relacionada. Si eres muy obvio ayudarás al impostor; si eres muy ambiguo sospecharán de ti.</p>
        </div>
        <div>
          <strong>3. Votación y Sr. Blanco</strong>
          <p class="section-desc">Al final de cada ronda se vota para expulsar a un sospechoso. Si expulsan a Sr. Blanco y adivina la palabra secreta, ¡roba la victoria!</p>
        </div>
      </div>
    </section>
  `;

  document.getElementById('btn-go-local')?.addEventListener('click', () => {
    homeSubView = 'local_setup';
    render();
  });
  document.getElementById('btn-go-online-create')?.addEventListener('click', () => {
    homeSubView = 'online_create';
    render();
  });
  document.getElementById('btn-go-online-join')?.addEventListener('click', () => {
    homeSubView = 'online_join';
    render();
  });
  document.getElementById('btn-return-room')?.addEventListener('click', () => {
    homeSubView = 'online_room';
    render();
  });
}

// ============================================================================
// MODO A: PASAR EL DISPOSITIVO (LOCAL)
// ============================================================================
function renderLocalSetupView(): void {
  const maxImpostors = Math.max(1, Math.min(3, Math.floor((localSetupPlayers.length - 1) / 2)));
  if (localImpostorCount > maxImpostors) localImpostorCount = maxImpostors;

  const availableSavedPlayers = savedPlayers.filter(
    (sp) => !localSetupPlayers.some((lp) => lp.toLowerCase() === sp.name.toLowerCase())
  );

  appRoot.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">📱 Configurar Partida Local (Pasar el dispositivo)</h2>
          <p class="section-desc">Agrega de 3 a 16 jugadores y configura las reglas de la partida.</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-back-home">← Volver</button>
      </div>

      <form id="form-add-local-player" class="form-row" style="align-items: end; margin-bottom: 12px;">
        <div class="form-group" style="margin-bottom: 0;">
          <label for="input-local-player">Agregar jugador (${localSetupPlayers.length}/16)</label>
          <input type="text" id="input-local-player" placeholder="Nombre del jugador..." maxlength="24" />
        </div>
        <button type="submit" class="btn btn-secondary">➕ Añadir a la lista</button>
      </form>

      ${
        availableSavedPlayers.length > 0
          ? `<div style="margin-bottom: 14px;">
               <label style="display:block; margin-bottom:6px;">Jugadores frecuentes (toca para añadir):</label>
               <div class="chip-list">
                 ${availableSavedPlayers
                   .slice(0, 12)
                   .map(
                     (sp) =>
                       `<button type="button" class="btn btn-secondary btn-sm quick-add-player" data-name="${escapeHtml(
                         sp.name
                       )}">+ ${escapeHtml(sp.name)}</button>`
                   )
                   .join('')}
               </div>
             </div>`
          : ''
      }

      <div class="form-group">
        <label>Jugadores en la partida (${localSetupPlayers.length}):</label>
        <div class="chip-list">
          ${localSetupPlayers
            .map(
              (name, idx) => `
              <span class="chip">
                ${idx + 1}. ${escapeHtml(name)}
                <button type="button" class="remove-local-player" data-idx="${idx}" title="Quitar">×</button>
              </span>
            `
            )
            .join('')}
        </div>
      </div>

      <hr style="border: none; border-top: 1px solid var(--border-color); margin: 18px 0;" />

      <div class="form-row">
        <div class="form-group">
          <label for="local-category">Categoría de palabra</label>
          <select id="local-category">
            <option value="">🎲 Aleatoria (Todas las categorías)</option>
            ${categories
              .map(
                (c) =>
                  `<option value="${c.id}" ${localCategoryId === c.id ? 'selected' : ''}>${escapeHtml(
                    c.name
                  )} (${c.word_count ?? 0} palabras)</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="form-group">
          <label for="local-impostors">Cantidad de Impostores (máx ${maxImpostors})</label>
          <select id="local-impostors">
            ${[1, 2, 3]
              .filter((n) => n <= maxImpostors)
              .map(
                (n) =>
                  `<option value="${n}" ${localImpostorCount === n ? 'selected' : ''}>${n} Impostor${
                    n > 1 ? 'es' : ''
                  }</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="form-group">
          <label for="local-rounds">Rondas máximas</label>
          <select id="local-rounds">
            ${roundOptionsHtml(localTotalRounds)}
          </select>
        </div>

        <div class="form-group">
          <label for="local-minutes">Tiempo por ronda</label>
          <select id="local-minutes">
            ${minuteOptionsHtml(localRoundMinutes)}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label class="checkbox-row">
          <input type="checkbox" id="local-mrwhite" ${localHasMrWhite ? 'checked' : ''} />
          <span>
            <strong>Incluir Sr. Blanco</strong> — No recibe palabra secreta, pero si es descubierto puede adivinar la palabra para ganar.
          </span>
        </label>
      </div>

      <div class="form-group">
        <label class="checkbox-row">
          <input type="checkbox" id="local-hint" ${localImpostorHint ? 'checked' : ''} />
          <span><strong>Dar pista a los impostores</strong> — Ven una palabra relacionada con la secreta.</span>
        </label>
      </div>

      <button class="btn btn-primary btn-block" id="btn-start-local-game" ${
        localSetupPlayers.length < 3 ? 'disabled' : ''
      }>
        🚀 Iniciar Partida Local (${localSetupPlayers.length} jugadores)
      </button>
    </section>
  `;

  document.getElementById('btn-back-home')?.addEventListener('click', () => {
    homeSubView = 'selector';
    render();
  });

  document.getElementById('form-add-local-player')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-local-player') as HTMLInputElement;
    const val = input.value.trim();
    if (!val) return;
    if (localSetupPlayers.length >= 16) {
      showToast('Máximo 16 jugadores permitidos', 'warning');
      return;
    }
    if (localSetupPlayers.some((p) => p.toLowerCase() === val.toLowerCase())) {
      showToast('Ese jugador ya está en la lista', 'warning');
      return;
    }
    localSetupPlayers.push(val);
    input.value = '';
    render();
  });

  document.querySelectorAll('.quick-add-player').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = (btn as HTMLElement).dataset.name;
      if (!name || localSetupPlayers.length >= 16) return;
      localSetupPlayers.push(name);
      render();
    });
  });

  document.querySelectorAll('.remove-local-player').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number((btn as HTMLElement).dataset.idx);
      localSetupPlayers.splice(idx, 1);
      render();
    });
  });

  document.getElementById('local-category')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    localCategoryId = val ? Number(val) : null;
  });

  document.getElementById('local-impostors')?.addEventListener('change', (e) => {
    localImpostorCount = Number((e.target as HTMLSelectElement).value) || 1;
  });

  document.getElementById('local-rounds')?.addEventListener('change', (e) => {
    localTotalRounds = Number((e.target as HTMLSelectElement).value) || 3;
  });

  document.getElementById('local-minutes')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    localRoundMinutes = val ? Number(val) : null;
  });

  document.getElementById('local-mrwhite')?.addEventListener('change', (e) => {
    localHasMrWhite = (e.target as HTMLInputElement).checked;
  });

  document.getElementById('local-hint')?.addEventListener('change', (e) => {
    localImpostorHint = (e.target as HTMLInputElement).checked;
  });

  document.getElementById('btn-start-local-game')?.addEventListener('click', async () => {
    try {
      const session = await apiFetch<LocalGameSession>('/api/local-games', {
        method: 'POST',
        body: JSON.stringify({
          playerNames: localSetupPlayers,
          categoryId: localCategoryId,
          impostorCount: localImpostorCount,
          hasMrWhite: localHasMrWhite,
          impostorHint: localImpostorHint,
          totalRounds: localTotalRounds
        })
      });

      localPlayState = {
        session,
        phase: 'pass_device',
        revealIndex: 0,
        currentRound: 1,
        votes: [],
        votingIndex: 0,
        currentRoundVotes: [],
        lastEliminated: null,
        lastRoundTie: false,
        lastRoundTally: [],
        winnerReason: '',
        deadline: null
      };

      homeSubView = 'local_play';
      render();
    } catch (err: any) {
      showToast(err.message || 'No se pudo iniciar la partida local', 'warning');
    }
  });
}

function getLocalAlivePlayers(state: LocalPlayState) {
  return state.session.players.filter((p) => !p.isEliminated);
}

function renderLocalPlayView(): void {
  if (!localPlayState) {
    homeSubView = 'local_setup';
    render();
    return;
  }

  const st = localPlayState;
  const { session } = st;

  // 1. Pass device transition screen
  if (st.phase === 'pass_device') {
    const currentPlayer = getLocalAlivePlayers(st)[st.revealIndex];
    appRoot.innerHTML = `
      <section class="card" style="text-align: center; padding: 36px 22px;">
        <span class="badge badge-neutral">Jugador ${st.revealIndex + 1} de ${getLocalAlivePlayers(st).length}</span>
        <div style="font-size: 3rem; margin: 14px 0;">🤳</div>
        <h2 class="section-title">Pasa el dispositivo a <span style="color: #818cf8;">${escapeHtml(
          currentPlayer.name
        )}</span></h2>
        <p class="section-desc" style="max-width: 420px; margin: 10px auto 24px;">
          Asegúrate de que nadie más esté mirando la pantalla antes de revelar tu rol secreto.
        </p>
        <button class="btn btn-primary" id="btn-local-reveal-now">
          👁️ Soy ${escapeHtml(currentPlayer.name)}, revelar mi rol
        </button>
      </section>
    `;

    document.getElementById('btn-local-reveal-now')?.addEventListener('click', () => {
      st.phase = 'reveal_role';
      render();
    });
    return;
  }

  // 2. Reveal Role Card screen
  if (st.phase === 'reveal_role') {
    const currentPlayer = getLocalAlivePlayers(st)[st.revealIndex];
    const isLast = st.revealIndex === getLocalAlivePlayers(st).length - 1;

    let secretDetailsHtml = '';
    if (currentPlayer.role === 'civil') {
      secretDetailsHtml = `
        <p style="color: var(--text-muted); font-size: 0.9rem;">Categoría: <strong>${escapeHtml(
          session.categoryName
        )}</strong></p>
        <div class="secret-word-box">
          <div style="font-size: 0.76rem; text-transform: uppercase; color: var(--text-muted);">Palabra Secreta</div>
          <div class="secret-word-value">${escapeHtml(session.secretWord)}</div>
        </div>
        <p class="section-desc">Da pistas sutiles para que los demás civiles te reconozcan sin regalarle la palabra al Impostor.</p>
      `;
    } else if (currentPlayer.role === 'impostor') {
      secretDetailsHtml = `
        <p style="color: var(--text-muted); font-size: 0.9rem;">Categoría: <strong>${escapeHtml(
          session.categoryName
        )}</strong></p>
        <div class="secret-word-box">
          <div style="font-size: 0.76rem; text-transform: uppercase; color: #fca5a5;">No conoces la palabra secreta</div>
          <div class="secret-word-value" style="color: #f87171;">🕵️ IMPOSTOR</div>
          ${hintHtml(session.hint)}
        </div>
        <p class="section-desc">Escucha las pistas de los demás, finge que conoces la palabra y evita que te descubran.</p>
      `;
    } else {
      secretDetailsHtml = `
        <p style="color: var(--text-muted); font-size: 0.9rem;">Categoría: <strong>${escapeHtml(
          session.categoryName
        )}</strong></p>
        <div class="secret-word-box">
          <div style="font-size: 0.76rem; text-transform: uppercase; color: #fde047;">Sin palabra secreta</div>
          <div class="secret-word-value" style="color: #fde047;">🎩 SR. BLANCO</div>
        </div>
        <p class="section-desc">No tienes palabra secreta, pero si te descubren en la votación tendrás una oportunidad de adivinarla y ganar la partida.</p>
      `;
    }

    appRoot.innerHTML = `
      <section class="card" style="text-align: center;">
        <span class="badge badge-neutral">Turno privado de ${escapeHtml(currentPlayer.name)}</span>
        <div class="role-card-wrapper">
          <div class="role-secret-card revealed role-${currentPlayer.role}">
            <div style="margin-bottom: 10px;">${roleBadgeHtml(currentPlayer.role)}</div>
            <h3>Hola, ${escapeHtml(currentPlayer.name)}</h3>
            ${secretDetailsHtml}
          </div>
        </div>
        <button class="btn btn-primary btn-block" id="btn-local-hide-and-next" style="max-width: 440px;">
          🙈 ${
            isLast
              ? `Ocultar rol y comenzar Ronda ${st.currentRound} de Pistas`
              : `Ocultar rol y pasar al siguiente jugador`
          }
        </button>
      </section>
    `;

    document.getElementById('btn-local-hide-and-next')?.addEventListener('click', () => {
      if (isLast) {
        st.phase = 'clues';
        st.deadline = localRoundMinutes === null ? null : Date.now() + localRoundMinutes * 60_000;
      } else {
        st.revealIndex += 1;
        st.phase = 'pass_device';
      }
      render();
    });
    return;
  }

  // 3. Clues Phase: las pistas se dicen en voz alta
  if (st.phase === 'clues') {
    appRoot.innerHTML = `
      <section class="card" style="text-align: center;">
        <span class="badge badge-neutral">Ronda ${st.currentRound} de ${session.totalRounds} · Fase de Pistas</span>
        <h2 class="section-title" style="margin-top: 10px;">Categoría: ${escapeHtml(
          session.categoryName
        )}</h2>
        <p class="section-desc" style="margin: 8px auto 20px;">🎙️ Digan sus pistas en voz alta.</p>

        ${clockHtml(st.deadline)}

        <button class="btn btn-primary btn-block" id="btn-go-voting">Ir a votación →</button>
      </section>
    `;

    document.getElementById('btn-go-voting')?.addEventListener('click', () => {
      st.phase = 'voting';
      st.votingIndex = 0;
      st.currentRoundVotes = [];
      render();
    });
    return;
  }

  // 4. Voting Phase (Secret pass-device voting per alive player)
  if (st.phase === 'voting') {
    const alivePlayers = getLocalAlivePlayers(st);
    const currentVoter = alivePlayers[st.votingIndex];

    appRoot.innerHTML = `
      <section class="card">
        <div class="section-header">
          <div>
            <span class="badge badge-neutral">Ronda ${st.currentRound} · Votación (${
      st.votingIndex + 1
    }/${alivePlayers.length})</span>
            <h2 class="section-title" style="margin-top: 6px;">🗳️ Turno de votar de: <span style="color:#818cf8;">${escapeHtml(
              currentVoter.name
            )}</span></h2>
            <p class="section-desc">Selecciona a quién quieres expulsar como sospechoso de ser Impostor.</p>
          </div>
        </div>

        ${clockHtml(st.deadline)}

        <div class="players-grid">
          ${alivePlayers
            .filter((p) => p.playerId !== currentVoter.playerId)
            .map(
              (candidate) => `
              <button type="button" class="btn btn-secondary local-vote-target" data-target-id="${
                candidate.playerId
              }" style="justify-content: space-between; padding: 14px;">
                <span>👤 ${escapeHtml(candidate.name)}</span>
                <span class="badge badge-neutral">Votar</span>
              </button>
            `
            )
            .join('')}
        </div>
      </section>
    `;

    document.querySelectorAll('.local-vote-target').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = Number((btn as HTMLElement).dataset.targetId);
        st.currentRoundVotes.push({ voterId: currentVoter.playerId, targetId });

        if (st.votingIndex + 1 < alivePlayers.length) {
          st.votingIndex += 1;
          render();
          return;
        }

        // All alive players voted -> persist votes in SQLite and resolve round
        try {
          const savedVotes = await apiFetch<VoteItem[]>(
            `/api/local-games/${session.gameId}/votes`,
            {
              method: 'POST',
              body: JSON.stringify({
                roundNumber: st.currentRound,
                votes: st.currentRoundVotes
              })
            }
          );
          st.votes.push(...savedVotes);
          st.deadline = null;

          // Tally votes
          const counts = new Map<number, number>();
          for (const v of st.currentRoundVotes) {
            counts.set(v.targetId, (counts.get(v.targetId) || 0) + 1);
          }

          const sorted = Array.from(counts.entries())
            .map(([pid, count]) => ({
              playerId: pid,
              name: session.players.find((p) => p.playerId === pid)?.name || 'Jugador',
              count
            }))
            .sort((a, b) => b.count - a.count);

          st.lastRoundTally = sorted.map((s) => ({ name: s.name, count: s.count }));
          const topCount = sorted[0]?.count || 0;
          const topMatches = sorted.filter((s) => s.count === topCount);

          if (topMatches.length !== 1) {
            st.lastRoundTie = true;
            st.lastEliminated = null;
            st.phase = 'round_result';
            render();
            return;
          }

          st.lastRoundTie = false;
          const elimPlayer = session.players.find((p) => p.playerId === topMatches[0].playerId)!;
          elimPlayer.isEliminated = true;
          elimPlayer.eliminatedRound = st.currentRound;

          await apiFetch(`/api/local-games/${session.gameId}/eliminate`, {
            method: 'POST',
            body: JSON.stringify({
              playerId: elimPlayer.playerId,
              roundNumber: st.currentRound
            })
          });

          st.lastEliminated = {
            playerId: elimPlayer.playerId,
            name: elimPlayer.name,
            role: elimPlayer.role
          };

          if (elimPlayer.role === 'mr_white') {
            st.phase = 'mr_white_guess';
          } else {
            st.phase = 'round_result';
          }
          render();
        } catch (err: any) {
          showToast(err.message || 'Error al registrar votos', 'warning');
        }
      });
    });
    return;
  }

  // 5. Mr. White word guess screen (when Sr. Blanco is eliminated)
  if (st.phase === 'mr_white_guess' && st.lastEliminated) {
    appRoot.innerHTML = `
      <section class="card" style="text-align: center;">
        <span class="badge badge-mr_white">¡Sr. Blanco descubierto!</span>
        <h2 class="section-title" style="margin-top: 10px;">🎩 ¡${escapeHtml(
          st.lastEliminated.name
        )} era Sr. Blanco!</h2>
        <p class="section-desc" style="max-width: 480px; margin: 8px auto 20px;">
          Antes de quedar fuera, <strong>${escapeHtml(
            st.lastEliminated.name
          )}</strong> tiene una única oportunidad de escribir la palabra secreta de los Civiles. Si acierta, ¡gana la partida inmediatamente!
        </p>

        <form id="form-local-mrwhite-guess" style="max-width: 400px; margin: 0 auto;">
          <div class="form-group">
            <input type="text" id="input-local-mrwhite-guess" placeholder="Escribe la palabra secreta..." required autofocus />
          </div>
          <button type="submit" class="btn btn-primary btn-block">🎯 Confirmar Palabra</button>
        </form>
      </section>
    `;

    document.getElementById('form-local-mrwhite-guess')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('input-local-mrwhite-guess') as HTMLInputElement;
      const guess = input.value.trim();
      if (!guess) return;

      try {
        const res = await apiFetch<{ ok: boolean; correct: boolean; winnerSide: WinnerSide }>(
          `/api/local-games/${session.gameId}/mr-white-guess`,
          {
            method: 'POST',
            body: JSON.stringify({
              playerId: st.lastEliminated!.playerId,
              guess
            })
          }
        );

        if (res.correct) {
          session.winnerSide = 'mr_white';
          session.status = 'finished';
          st.winnerReason = `¡${st.lastEliminated!.name} (Sr. Blanco) adivinó la palabra secreta "${
            session.secretWord
          }"!`;
          st.phase = 'finished';
          render();
        } else {
          showToast(
            `❌ "${guess}" no era la palabra secreta. Sr. Blanco queda eliminado.`,
            'warning'
          );
          st.phase = 'round_result';
          render();
        }
      } catch (err: any) {
        showToast(err.message || 'Error al verificar palabra', 'warning');
      }
    });
    return;
  }

  // 6. Round Result & Check Victory
  if (st.phase === 'round_result') {
    const alive = getLocalAlivePlayers(st);
    const aliveImpostors = alive.filter((p) => p.role === 'impostor').length;
    const aliveCivils = alive.filter((p) => p.role === 'civil').length;

    let detectedWinner: Exclude<WinnerSide, null> | null = null;
    let reason = '';

    if (aliveImpostors === 0) {
      detectedWinner = 'civils';
      reason = '¡Todos los impostores han sido descubiertos! Ganan los Civiles.';
    } else if (aliveImpostors >= aliveCivils) {
      detectedWinner = 'impostors';
      reason = 'Los impostores igualan o superan en número a los civiles restantes.';
    } else if (st.currentRound >= session.totalRounds) {
      detectedWinner = 'impostors';
      reason = `Se agotaron las ${session.totalRounds} rondas sin atrapar a todos los impostores.`;
    }

    appRoot.innerHTML = `
      <section class="card" style="text-align: center;">
        <span class="badge badge-neutral">Resultado de Ronda ${st.currentRound}</span>
        ${
          st.lastRoundTie
            ? `<h2 class="section-title" style="margin-top: 10px;">⚖️ ¡Empate en la votación!</h2>
               <p class="section-desc">Nadie fue eliminado en esta ronda.</p>`
            : `<h2 class="section-title" style="margin-top: 10px;">🚨 ${escapeHtml(
                st.lastEliminated?.name || ''
              )} fue expulsado</h2>
               <div style="margin: 12px 0;">
                 Su verdadero rol era: ${
                   st.lastEliminated ? roleBadgeHtml(st.lastEliminated.role) : ''
                 }
               </div>`
        }

        <div class="card" style="background: var(--bg-secondary); max-width: 440px; margin: 16px auto; text-align: left;">
          <h4 style="margin-bottom: 8px;">Recuento de votos:</h4>
          ${st.lastRoundTally
            .map(
              (t) =>
                `<div style="display:flex; justify-content:space-between; padding: 4px 0;">
                   <span>${escapeHtml(t.name)}</span>
                   <strong>${t.count} voto${t.count > 1 ? 's' : ''}</strong>
                 </div>`
            )
            .join('')}
        </div>

        <button class="btn btn-primary" id="btn-local-continue">
          ${detectedWinner ? '🏆 Ver Resultados Finales' : `➡️ Pasar a Ronda ${st.currentRound + 1}`}
        </button>
      </section>
    `;

    document.getElementById('btn-local-continue')?.addEventListener('click', async () => {
      if (detectedWinner) {
        try {
          await apiFetch(`/api/local-games/${session.gameId}/finish`, {
            method: 'POST',
            body: JSON.stringify({ winnerSide: detectedWinner })
          });
          session.winnerSide = detectedWinner;
          session.status = 'finished';
          st.winnerReason = reason;
          st.phase = 'finished';
          render();
        } catch (err: any) {
          showToast(err.message || 'Error al cerrar partida', 'warning');
        }
      } else {
        st.currentRound += 1;
        if (localRoundMinutes === null) {
          st.phase = 'clues';
        } else {
          st.revealIndex = 0;
          st.phase = 'pass_device';
        }
        render();
      }
    });
    return;
  }

  // 7. Finished screen
  if (st.phase === 'finished') {
    appRoot.innerHTML = `
      <section class="card" style="text-align: center;">
        <span class="badge badge-neutral">Partida Finalizada</span>
        <h2 class="section-title" style="font-size: 1.8rem; margin-top: 8px;">${winnerLabel(
          session.winnerSide
        )}</h2>
        <p class="section-desc">${escapeHtml(st.winnerReason)}</p>

        <div class="secret-word-box" style="max-width: 420px; margin: 16px auto;">
          <div style="font-size: 0.78rem; color: var(--text-muted); text-transform: uppercase;">
            Categoría: ${escapeHtml(session.categoryName)} · Palabra Secreta
          </div>
          <div class="secret-word-value">${escapeHtml(session.secretWord)}</div>
        </div>

        <h3 style="margin: 18px 0 10px; text-align: left;">Identidades reveladas</h3>
        <div class="players-grid" style="text-align: left;">
          ${session.players
            .map(
              (p) => `
              <div class="player-tile">
                <div>
                  <strong>${escapeHtml(p.name)}</strong>
                  ${
                    p.isEliminated
                      ? `<div style="font-size: 0.75rem; color: var(--text-muted);">Eliminado en ronda ${p.eliminatedRound}</div>`
                      : `<div style="font-size: 0.75rem; color: #34d399;">Sobrevivió</div>`
                  }
                </div>
                ${roleBadgeHtml(p.role)}
              </div>
            `
            )
            .join('')}
        </div>

        <div class="form-row" style="margin-top: 22px;">
          <button class="btn btn-primary" id="btn-local-play-again">🔄 Jugar otra vez con este grupo</button>
          <button class="btn btn-secondary" id="btn-local-view-stats">🏆 Ver Récords y Estadísticas</button>
        </div>
      </section>
    `;

    document.getElementById('btn-local-play-again')?.addEventListener('click', () => {
      localPlayState = null;
      homeSubView = 'local_setup';
      render();
    });

    document.getElementById('btn-local-view-stats')?.addEventListener('click', () => {
      setActiveTab('stats');
    });
  }
}

// ============================================================================
// MODO B: SALAS EN LÍNEA EN TIEMPO REAL (SOCKET.IO)
// ============================================================================
function renderOnlineCreateView(): void {
  appRoot.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">🌐 Crear Sala en Línea (Multi-dispositivo)</h2>
          <p class="section-desc">Crea una sala y comparte el código corto con tus amigos para que cada uno juegue desde su celular o PC.</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-back-selector">← Volver</button>
      </div>

      <form id="form-online-create">
        <div class="form-row">
          <div class="form-group">
            <label for="host-name">Tu nombre de jugador (Anfitrión)</label>
            <input type="text" id="host-name" placeholder="Ej. Alejandro" value="${escapeHtml(
              myOnlinePlayerName
            )}" required maxlength="24" />
          </div>

          <div class="form-group">
            <label for="online-category">Categoría</label>
            <select id="online-category">
              <option value="">🎲 Aleatoria</option>
              ${categories
                .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
                .join('')}
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="online-impostors">Cantidad de Impostores</label>
            <select id="online-impostors">
              <option value="1" selected>1 Impostor</option>
              <option value="2">2 Impostores</option>
              <option value="3">3 Impostores</option>
            </select>
          </div>

          <div class="form-group">
            <label for="online-rounds">Rondas máximas</label>
            <select id="online-rounds">
              ${roundOptionsHtml(3)}
            </select>
          </div>

          <div class="form-group">
            <label for="online-minutes">Tiempo por ronda</label>
            <select id="online-minutes">
              ${minuteOptionsHtml(3)}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label class="checkbox-row">
            <input type="checkbox" id="online-mrwhite" />
            <span><strong>Activar Sr. Blanco</strong> — Sin palabra secreta, gana si es descubierto y adivina la palabra.</span>
          </label>
        </div>

        <div class="form-group">
          <label class="checkbox-row">
            <input type="checkbox" id="online-hint" checked />
            <span><strong>Dar pista a los impostores</strong> — Ven una palabra relacionada con la secreta.</span>
          </label>
        </div>

        <button type="submit" class="btn btn-primary btn-block">⚡ Crear Sala y Generar Código</button>
      </form>
    </section>
  `;

  document.getElementById('btn-back-selector')?.addEventListener('click', () => {
    homeSubView = 'selector';
    render();
  });

  document.getElementById('form-online-create')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const hostName = (document.getElementById('host-name') as HTMLInputElement).value.trim();
    const catVal = (document.getElementById('online-category') as HTMLSelectElement).value;
    const impostorCount = Number(
      (document.getElementById('online-impostors') as HTMLSelectElement).value
    );
    const totalRounds = Number(
      (document.getElementById('online-rounds') as HTMLSelectElement).value
    );
    const hasMrWhite = (document.getElementById('online-mrwhite') as HTMLInputElement).checked;

    const impostorHint = (document.getElementById('online-hint') as HTMLInputElement).checked;

    const minutesVal = (document.getElementById('online-minutes') as HTMLSelectElement).value;

    socket.emit(
      'room:create',
      {
        hostName,
        categoryId: catVal ? Number(catVal) : null,
        impostorCount,
        hasMrWhite,
        impostorHint,
        totalRounds,
        roundMinutes: minutesVal ? Number(minutesVal) : null
      },
      (res) => {
        if (!res.ok || !res.state || !res.roomCode || !res.playerId || !res.sessionToken) {
          showToast(res.error || 'No se pudo crear la sala', 'warning');
          return;
        }
        setRoomState(res.state);
        myOnlinePlayerId = res.playerId;
        myOnlinePlayerName = res.playerName || hostName;
        myRoleSecret = null;
        onlineFinishedSummary = null;
        saveOnlineSession({
          roomCode: res.roomCode,
          sessionToken: res.sessionToken,
          playerId: res.playerId,
          playerName: myOnlinePlayerName
        });
        homeSubView = 'online_room';
        render();
      }
    );
  });
}

function renderOnlineJoinView(): void {
  appRoot.innerHTML = `
    <section class="card" style="max-width: 520px; margin: 0 auto; width: 100%;">
      <div class="section-header">
        <div>
          <h2 class="section-title">🔑 Unirse a Sala en Línea</h2>
          <p class="section-desc">Ingresa tu nombre y el código corto que te compartieron.</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-back-selector">← Volver</button>
      </div>

      <form id="form-online-join">
        <div class="form-group">
          <label for="join-room-code">Código de la Sala</label>
          <input type="text" id="join-room-code" placeholder="Ej. K7M2P" value="${escapeHtml(
            prefillJoinCode
          )}" style="text-transform: uppercase; font-weight: 800; letter-spacing: 0.14em; font-size: 1.2rem;" required maxlength="8" />
        </div>

        <div class="form-group">
          <label for="join-player-name">Tu Nombre</label>
          <input type="text" id="join-player-name" placeholder="Tu nombre o apodo..." value="${escapeHtml(
            myOnlinePlayerName
          )}" required maxlength="24" />
        </div>

        <button type="submit" class="btn btn-primary btn-block">🚀 Entrar al Lobby</button>
      </form>
    </section>
  `;

  document.getElementById('btn-back-selector')?.addEventListener('click', () => {
    homeSubView = 'selector';
    render();
  });

  document.getElementById('form-online-join')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const roomCode = (document.getElementById('join-room-code') as HTMLInputElement).value
      .trim()
      .toUpperCase();
    const playerName = (
      document.getElementById('join-player-name') as HTMLInputElement
    ).value.trim();

    const stored = getStoredOnlineSession();
    const token =
      stored && stored.roomCode === roomCode ? stored.sessionToken : undefined;

    socket.emit('room:join', { roomCode, playerName, sessionToken: token }, (res) => {
      if (!res.ok || !res.state || !res.roomCode || !res.playerId || !res.sessionToken) {
        showToast(res.error || 'No se pudo entrar a la sala', 'warning');
        return;
      }
      setRoomState(res.state);
      myOnlinePlayerId = res.playerId;
      myOnlinePlayerName = res.playerName || playerName;
      saveOnlineSession({
        roomCode: res.roomCode,
        sessionToken: res.sessionToken,
        playerId: res.playerId,
        playerName: myOnlinePlayerName
      });
      // Clean ?room= param if present without reloading
      if (window.location.search.includes('room=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      homeSubView = 'online_room';
      render();
    });
  });
}

function renderPrivateRoleBannerHtml(): string {
  if (!myRoleSecret) {
    return '';
  }

  if (!isOnlineRoleCardRevealed) {
    return `
      <div class="role-card-wrapper">
        <div class="role-secret-card" id="btn-toggle-secret-card" style="cursor: pointer;">
          <span class="badge badge-neutral">🔒 Tarjeta Privada de ${escapeHtml(
            myRoleSecret.playerName
          )}</span>
          <h3 style="margin-top: 8px;">Toca para revelar tu rol y palabra secreta</h3>
          <p class="section-desc" style="margin-bottom: 0;">Solo tú puedes ver esta tarjeta en tu dispositivo.</p>
        </div>
      </div>
    `;
  }

  let bodyHtml = '';
  if (myRoleSecret.role === 'civil') {
    bodyHtml = `
      <p style="font-size: 0.88rem; color: var(--text-muted);">Categoría: <strong>${escapeHtml(
        myRoleSecret.categoryName
      )}</strong></p>
      <div class="secret-word-box">
        <div style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted);">Tu Palabra Secreta</div>
        <div class="secret-word-value">${escapeHtml(myRoleSecret.secretWord || '')}</div>
      </div>
    `;
  } else if (myRoleSecret.role === 'impostor') {
    bodyHtml = `
      <p style="font-size: 0.88rem; color: var(--text-muted);">Categoría: <strong>${escapeHtml(
        myRoleSecret.categoryName
      )}</strong></p>
      <div class="secret-word-box">
        <div style="font-size: 0.75rem; text-transform: uppercase; color: #fca5a5;">No tienes palabra secreta</div>
        <div class="secret-word-value" style="color: #f87171;">🕵️ ERES IMPOSTOR</div>
        ${hintHtml(myRoleSecret.hint)}
      </div>
    `;
  } else {
    bodyHtml = `
      <p style="font-size: 0.88rem; color: var(--text-muted);">Categoría: <strong>${escapeHtml(
        myRoleSecret.categoryName
      )}</strong></p>
      <div class="secret-word-box">
        <div style="font-size: 0.75rem; text-transform: uppercase; color: #fde047;">Sin palabra secreta</div>
        <div class="secret-word-value" style="color: #fde047;">🎩 ERES SR. BLANCO</div>
      </div>
    `;
  }

  return `
    <div class="role-card-wrapper">
      <div class="role-secret-card revealed role-${myRoleSecret.role}" id="btn-toggle-secret-card" style="cursor: pointer;">
        <div style="margin-bottom: 8px;">${roleBadgeHtml(myRoleSecret.role)}</div>
        ${bodyHtml}
        <span class="badge badge-neutral">🙈 Toca para ocultar tu tarjeta</span>
      </div>
    </div>
  `;
}

// Opciones de la partida que el anfitrión puede cambiar en el lobby
function lobbyConfigHtml(state: PublicRoomState): string {
  return `
    <div id="lobby-config" style="margin-top: 20px;">
      <div class="form-row">
        <div class="form-group">
          <label for="lobby-category">Categoría</label>
          <select id="lobby-category">
            <option value="">🎲 Aleatoria</option>
            ${categories
              .map(
                (c) =>
                  `<option value="${c.id}" ${state.categoryId === c.id ? 'selected' : ''}>${escapeHtml(
                    c.name
                  )}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="lobby-impostors">Cantidad de Impostores</label>
          <select id="lobby-impostors">
            ${[1, 2, 3]
              .map(
                (n) =>
                  `<option value="${n}" ${state.impostorCount === n ? 'selected' : ''}>${n} Impostor${
                    n > 1 ? 'es' : ''
                  }</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="lobby-rounds">Rondas máximas</label>
          <select id="lobby-rounds">${roundOptionsHtml(state.totalRounds)}</select>
        </div>
        <div class="form-group">
          <label for="lobby-minutes">Tiempo por ronda</label>
          <select id="lobby-minutes">${minuteOptionsHtml(state.roundMinutes)}</select>
        </div>
      </div>
      <div class="form-group">
        <label class="checkbox-row">
          <input type="checkbox" id="lobby-mrwhite" ${state.hasMrWhite ? 'checked' : ''} />
          <span><strong>Activar Sr. Blanco</strong></span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="lobby-hint" ${state.impostorHint ? 'checked' : ''} />
          <span><strong>Dar pista a los impostores</strong></span>
        </label>
      </div>
    </div>
  `;
}

function bindLobbyConfig(roomCode: string): void {
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  document.getElementById('lobby-config')?.addEventListener('change', () => {
    const minutes = field('lobby-minutes').value;
    socket.emit(
      'room:update_config',
      {
        roomCode,
        categoryId: Number(field('lobby-category').value) || null,
        impostorCount: Number(field('lobby-impostors').value),
        totalRounds: Number(field('lobby-rounds').value),
        roundMinutes: minutes ? Number(minutes) : null,
        hasMrWhite: field('lobby-mrwhite').checked,
        impostorHint: field('lobby-hint').checked
      },
      (res) => {
        if (!res.ok) showToast(res.error || 'No se pudo cambiar la configuración', 'warning');
      }
    );
  });
}

function renderOnlineRoomView(): void {
  if (!onlineRoomState || !myOnlinePlayerId) {
    homeSubView = 'selector';
    render();
    return;
  }

  const state = onlineRoomState;
  const me = state.players.find((p) => p.playerId === myOnlinePlayerId);
  const amHost = Boolean(me?.isHost);
  const shareUrl = `${window.location.origin}/?room=${encodeURIComponent(state.roomCode)}`;

  // 1. LOBBY VIEW
  if (state.status === 'lobby') {
    appRoot.innerHTML = `
      <section class="card">
        <div class="room-banner">
          <div>
            <div style="font-size: 0.78rem; text-transform: uppercase; color: #c7d2fe; font-weight: 700;">Código de Sala en Línea</div>
            <div class="room-code-display">${escapeHtml(state.roomCode)}</div>
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-code">📋 Copiar Código</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-copy-link">🔗 Copiar Enlace Directo</button>
            <button type="button" class="btn btn-danger btn-sm" id="btn-leave-room">Salir</button>
          </div>
        </div>

        <div class="section-header">
          <div>
            <h2 class="section-title">Jugadores conectados (${state.players.length}/16)</h2>
            <p class="section-desc">Se necesitan mínimo 3 jugadores para iniciar la partida.</p>
          </div>
          <span class="badge badge-neutral">Categoría: ${escapeHtml(state.categoryName)} · ${
      state.impostorCount
    } Impostor(es) ${state.hasMrWhite ? '+ Sr. Blanco' : ''} · ${
      state.impostorHint ? 'Con pista' : 'Sin pista'
    } · ${state.totalRounds} ronda(s) · ${
      state.roundMinutes === null ? 'Sin límite' : `${state.roundMinutes} min`
    }</span>
        </div>

        <div class="players-grid">
          ${state.players
            .map(
              (p) => `
              <div class="player-tile">
                <div>
                  <strong>${escapeHtml(p.name)}</strong>
                  ${p.playerId === myOnlinePlayerId ? ' <span class="badge badge-neutral">Tú</span>' : ''}
                  ${p.isHost ? ' <span title="Anfitrión">👑</span>' : ''}
                </div>
                <span style="font-size: 0.78rem; color: ${
                  p.isConnected ? '#34d399' : '#f87171'
                };">
                  ${p.isConnected ? '● En línea' : '○ Reconectando'}
                </span>
              </div>
            `
            )
            .join('')}
        </div>

        ${amHost ? lobbyConfigHtml(state) : ''}

        ${
          amHost
            ? `<div style="margin-top: 20px;">
                 <button type="button" class="btn btn-primary btn-block" id="btn-online-start" ${
                   state.players.length < 3 ? 'disabled' : ''
                 }>
                   🚀 Iniciar Partida para Todos (${state.players.length} jugadores)
                 </button>
               </div>`
            : `<p class="section-desc" style="text-align: center; margin-top: 18px;">
                 ⏳ Esperando a que el anfitrión inicie la partida...
               </p>`
        }
      </section>
    `;

    bindRoomBannerButtons(state.roomCode, shareUrl);
    bindLobbyConfig(state.roomCode);

    document.getElementById('btn-online-start')?.addEventListener('click', () => {
      socket.emit('game:start', { roomCode: state.roomCode }, (res) => {
        if (!res.ok) {
          showToast(res.error || 'No se pudo iniciar la partida', 'warning');
        }
      });
    });
    return;
  }

  // 2. PLAYING OR FINISHED VIEW
  const currentTurnPlayer = state.players.find((p) => p.playerId === state.currentTurnPlayerId);
  const isMyClueTurn =
    state.phase === 'clues' && state.currentTurnPlayerId === myOnlinePlayerId && !me?.isEliminated;
  const canIVote =
    state.phase === 'voting' && !me?.isEliminated && !me?.hasVoted;
  const alivePlayers = state.players.filter((p) => !p.isEliminated);
  const votedCount = alivePlayers.filter((p) => p.hasVoted).length;
  const currentRoundClues = state.clues.filter((c) => c.round_number === state.currentRound);

  let phaseActionHtml = '';

  if (state.phase === 'role_reveal') {
    const expected = alivePlayers.filter((p) => p.isConnected);
    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px; text-align: center;">
        <span class="badge badge-neutral">Ronda ${state.currentRound} de ${state.totalRounds}</span>
        <h3 style="margin: 8px 0;">👀 Abre tu tarjeta para ver tu palabra</h3>
        <p class="section-desc" style="margin-bottom: 0;">
          ${expected.filter((p) => p.hasSeenCard).length} de ${expected.length} ya la vieron. ${
            state.roundMinutes === null
              ? 'La ronda empieza con el último.'
              : 'El reloj arranca con el último.'
          }
        </p>
      </div>
    `;
  } else if (state.phase === 'clues') {
    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px;">
        <div class="section-header" style="margin-bottom: 8px;">
          <span class="badge badge-neutral">Ronda ${state.currentRound} de ${state.totalRounds} · Pistas</span>
          <span>Turno actual: <strong>${escapeHtml(
            currentTurnPlayer ? currentTurnPlayer.name : '...'
          )}</strong></span>
        </div>
        ${
          isMyClueTurn
            ? `<form id="form-online-clue" class="form-row" style="align-items: center;">
                 <input type="text" id="input-online-clue" placeholder="¡Es tu turno! Escribe tu pista..." required maxlength="60" autofocus />
                 <button type="submit" class="btn btn-primary">Enviar Pista</button>
               </form>`
            : `<p class="section-desc" style="margin-bottom: 0;">
                 🎙️ Esperando la pista de <strong>${escapeHtml(
                   currentTurnPlayer ? currentTurnPlayer.name : 'jugador'
                 )}</strong>...
               </p>`
        }
        ${
          me?.isEliminated
            ? ''
            : `<button type="button" class="btn btn-secondary btn-block" id="btn-call-vote" style="margin-top: 12px;">🗳️ Llamar a votación</button>`
        }
      </div>
    `;
  } else if (state.phase === 'voting') {
    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px;">
        <div class="section-header">
          <div>
            <span class="badge badge-impostor">Fase de Votación Secreta</span>
            <h3 style="margin-top: 6px;">¿Quién crees que es el Impostor?</h3>
          </div>
          <span class="badge badge-neutral">${votedCount} / ${alivePlayers.length} votos listos</span>
        </div>

        ${
          canIVote
            ? `<div class="players-grid">
                 ${alivePlayers
                   .filter((p) => p.playerId !== myOnlinePlayerId)
                   .map(
                     (cand) => `
                     <button type="button" class="btn btn-secondary online-vote-btn" data-target-id="${
                       cand.playerId
                     }" style="justify-content: space-between;">
                       <span>👤 ${escapeHtml(cand.name)}</span>
                       <span class="badge badge-neutral">Votar</span>
                     </button>
                   `
                   )
                   .join('')}
               </div>`
            : `<p class="section-desc" style="margin-bottom: 0;">
                 ${
                   me?.isEliminated
                     ? 'Estás eliminado y observas la votación en tiempo real.'
                     : '✅ Ya enviaste tu voto secreto. Esperando a los demás jugadores...'
                 }
               </p>`
        }
      </div>
    `;
  } else if (state.phase === 'mr_white_guess') {
    const mrWhitePlayer = state.players.find(
      (p) => p.playerId === state.pendingMrWhitePlayerId
    );
    const canGuess =
      myOnlinePlayerId === state.pendingMrWhitePlayerId || amHost;

    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px; text-align: center;">
        <span class="badge badge-mr_white">¡Sr. Blanco descubierto!</span>
        <h3 style="margin: 8px 0;">🎩 ¡${escapeHtml(
          mrWhitePlayer?.name || 'Sr. Blanco'
        )} tiene una oportunidad de adivinar la palabra secreta!</h3>
        ${
          canGuess
            ? `<form id="form-online-mrwhite" style="max-width: 400px; margin: 12px auto 0;">
                 <div class="form-group">
                   <input type="text" id="input-online-mrwhite" placeholder="Escribe la palabra secreta..." required autofocus />
                 </div>
                 <button type="submit" class="btn btn-primary btn-block">🎯 Enviar Adivinanza</button>
               </form>`
            : `<p class="section-desc">Esperando a que ${escapeHtml(
                mrWhitePlayer?.name || 'Sr. Blanco'
              )} escriba su palabra...</p>`
        }
      </div>
    `;
  } else if (state.phase === 'round_summary' && state.lastRoundResult) {
    const rr = state.lastRoundResult;
    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px;">
        <span class="badge badge-neutral">Resumen de Ronda ${rr.roundNumber}</span>
        <h3 style="margin: 8px 0;">${escapeHtml(rr.message)}</h3>
        <div style="margin: 10px 0;">
          ${rr.votes
            .map(
              (v) =>
                `<div style="font-size: 0.86rem; color: var(--text-muted);">
                   🗳️ <strong>${escapeHtml(v.voterName)}</strong> votó por <strong>${escapeHtml(
                  v.targetName
                )}</strong>
                 </div>`
            )
            .join('')}
        </div>
        <button type="button" class="btn btn-primary" id="btn-online-next-round">
          ➡️ Comenzar Ronda ${state.currentRound + 1}
        </button>
      </div>
    `;
  } else if (state.phase === 'finished') {
    const summary = onlineFinishedSummary;
    phaseActionHtml = `
      <div class="card" style="background: var(--bg-secondary); margin-bottom: 16px; text-align: center;">
        <span class="badge badge-neutral">Partida Finalizada</span>
        <h2 class="section-title" style="font-size: 1.75rem; margin-top: 8px;">${winnerLabel(
          state.winnerSide
        )}</h2>
        <p class="section-desc">${escapeHtml(summary?.reason || '')}</p>

        <div class="secret-word-box" style="max-width: 420px; margin: 14px auto;">
          <div style="font-size: 0.76rem; text-transform: uppercase; color: var(--text-muted);">
            Categoría: ${escapeHtml(state.categoryName)} · Palabra Secreta Revelada
          </div>
          <div class="secret-word-value">${escapeHtml(
            state.secretWord || summary?.secretWord || ''
          )}</div>
        </div>

        ${
          amHost
            ? `<button type="button" class="btn btn-primary" id="btn-online-play-again">
                 🔄 Volver al Lobby para jugar otra partida
               </button>`
            : `<p class="section-desc">El anfitrión puede reiniciar la sala para otra partida.</p>`
        }
      </div>
    `;
  }

  appRoot.innerHTML = `
    <section class="card">
      <div class="room-banner">
        <div>
          <span style="font-size: 0.78rem; color: #c7d2fe; font-weight: 700;">SALA ${escapeHtml(
            state.roomCode
          )}</span>
          <div style="font-weight: 700;">Categoría: ${escapeHtml(state.categoryName)}</div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-code">📋 Código</button>
          <button type="button" class="btn btn-danger btn-sm" id="btn-leave-room">Salir</button>
        </div>
      </div>

      ${renderPrivateRoleBannerHtml()}

      ${clockHtml(onlineDeadline)}

      ${phaseActionHtml}

      <div class="form-row">
        <div>
          <h4 style="margin-bottom: 8px;">Jugadores (${state.players.length})</h4>
          <div class="players-grid">
            ${state.players
              .map(
                (p) => `
                <div class="player-tile ${
                  state.currentTurnPlayerId === p.playerId ? 'active-turn' : ''
                } ${p.isEliminated ? 'eliminated' : ''}">
                  <div>
                    <strong>${escapeHtml(p.name)}</strong>
                    ${p.playerId === myOnlinePlayerId ? ' <span class="badge badge-neutral">Tú</span>' : ''}
                    ${
                      p.revealedRole
                        ? `<div style="margin-top: 4px;">${roleBadgeHtml(p.revealedRole)}</div>`
                        : ''
                    }
                  </div>
                  <div style="text-align: right; font-size: 0.78rem;">
                    ${
                      p.isEliminated
                        ? '<span style="color:#f87171;">Eliminado</span>'
                        : state.phase === 'voting'
                        ? p.hasVoted
                          ? '<span style="color:#34d399;">✓ Votó</span>'
                          : '<span style="color:var(--text-muted);">Votando...</span>'
                        : state.currentTurnPlayerId === p.playerId
                        ? '<span style="color:#818cf8;">🎙️ Turno</span>'
                        : ''
                    }
                  </div>
                </div>
              `
              )
              .join('')}
          </div>
        </div>

        <div>
          <h4 style="margin-bottom: 8px;">Pistas en Ronda ${state.currentRound} (${
    currentRoundClues.length
  })</h4>
          <div class="clue-feed">
            ${
               state.clues.length === 0
                ? `<p class="section-desc">Aún no se han enviado pistas.</p>`
                : state.clues
                    .map(
                      (c) => `
                      <div class="clue-bubble">
                        <div>
                          <span class="badge badge-neutral" style="margin-right: 6px;">R${
                            c.round_number
                          }</span>
                          <strong>${escapeHtml(c.player_name)}</strong>
                        </div>
                        <span>"${escapeHtml(c.clue_text)}"</span>
                      </div>
                    `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    </section>
  `;

  bindRoomBannerButtons(state.roomCode, shareUrl);

  document.getElementById('btn-toggle-secret-card')?.addEventListener('click', () => {
    isOnlineRoleCardRevealed = !isOnlineRoleCardRevealed;
    if (isOnlineRoleCardRevealed && state.phase === 'role_reveal') {
      socket.emit('game:card_seen', { roomCode: state.roomCode });
    }
    render();
  });

  document.getElementById('form-online-clue')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-online-clue') as HTMLInputElement;
    const clueText = input.value.trim();
    if (!clueText) return;

    socket.emit('game:submit_clue', { roomCode: state.roomCode, clueText }, (res) => {
      if (!res.ok) {
        showToast(res.error || 'Error enviando pista', 'warning');
      }
    });
  });

  document.querySelectorAll('.online-vote-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPlayerId = Number((btn as HTMLElement).dataset.targetId);
      socket.emit('game:submit_vote', { roomCode: state.roomCode, targetPlayerId }, (res) => {
        if (!res.ok) {
          showToast(res.error || 'No se pudo registrar tu voto', 'warning');
        }
      });
    });
  });

  document.getElementById('btn-call-vote')?.addEventListener('click', () => {
    socket.emit('game:call_vote', { roomCode: state.roomCode }, (res) => {
      if (!res.ok) {
        showToast(res.error || 'No se pudo llamar a votación', 'warning');
      }
    });
  });

  document.getElementById('form-online-mrwhite')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-online-mrwhite') as HTMLInputElement;
    const guess = input.value.trim();
    if (!guess) return;

    socket.emit('game:mr_white_guess', { roomCode: state.roomCode, guess }, (res) => {
      if (!res.ok) {
        showToast(res.error || 'No se pudo enviar la adivinanza', 'warning');
      }
    });
  });

  document.getElementById('btn-online-next-round')?.addEventListener('click', () => {
    socket.emit('game:next_round', { roomCode: state.roomCode }, (res) => {
      if (!res.ok) {
        showToast(res.error || 'Error avanzando de ronda', 'warning');
      }
    });
  });

  document.getElementById('btn-online-play-again')?.addEventListener('click', () => {
    socket.emit('game:play_again', { roomCode: state.roomCode }, (res) => {
      if (!res.ok) {
        showToast(res.error || 'No se pudo reiniciar la sala', 'warning');
      }
    });
  });
}

function bindRoomBannerButtons(roomCode: string, shareUrl: string): void {
  document.getElementById('btn-copy-code')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(roomCode);
    showToast(`Código ${roomCode} copiado al portapapeles`, 'success');
  });

  document.getElementById('btn-copy-link')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(shareUrl);
    showToast('Enlace directo a la sala copiado', 'success');
  });

  document.getElementById('btn-leave-room')?.addEventListener('click', () => {
    socket.emit('room:leave');
    clearStoredOnlineSession();
    onlineRoomState = null;
    myOnlinePlayerId = null;
    myRoleSecret = null;
    onlineFinishedSummary = null;
    homeSubView = 'selector';
    render();
  });
}

// ============================================================================
// VISTA DE PALABRAS, CATEGORÍAS Y JUGADORES (CRUD REST)
// ============================================================================
function renderWordsAndCategoriesView(): void {
  appRoot.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">📚 Categorías y Palabras Personalizadas</h2>
          <p class="section-desc">Añade tus propias categorías y palabras en español a la base de datos SQLite.</p>
        </div>
      </div>

      <div class="form-row">
        <form id="form-new-category" class="card" style="background: var(--bg-secondary);">
          <h3 style="margin-bottom: 10px;">Nueva Categoría</h3>
          <div class="form-group">
            <label for="new-cat-name">Nombre de la categoría</label>
            <input type="text" id="new-cat-name" placeholder="Ej. Películas, Anime, Países..." required maxlength="32" />
          </div>
          <button type="submit" class="btn btn-primary btn-sm">➕ Crear Categoría</button>
        </form>

        <form id="form-new-word" class="card" style="background: var(--bg-secondary);">
          <h3 style="margin-bottom: 10px;">Nueva Palabra Secreta</h3>
          <div class="form-row">
            <div class="form-group">
              <label for="new-word-cat">Categoría</label>
              <select id="new-word-cat" required>
                ${categories
                  .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group">
              <label for="new-word-diff">Dificultad</label>
              <select id="new-word-diff">
                <option value="facil">Fácil</option>
                <option value="media" selected>Media</option>
                <option value="dificil">Difícil</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label for="new-word-text">Palabra</label>
            <input type="text" id="new-word-text" placeholder="Ej. Telescopio" required maxlength="40" />
          </div>
          <div class="form-group">
            <label for="new-word-hint">Pista para impostores (opcional)</label>
            <input type="text" id="new-word-hint" placeholder="Ej. Estrellas" maxlength="40" />
          </div>
          <button type="submit" class="btn btn-primary btn-sm">➕ Guardar Palabra</button>
        </form>
      </div>

      <div class="section-header" style="margin-top: 20px;">
        <h3>Palabras registradas (${wordsList.length})</h3>
        <select id="filter-word-category" style="max-width: 240px;">
          ${categories
            .map(
              (c) =>
                `<option value="${c.id}" ${
                  selectedWordCategoryFilter === c.id ? 'selected' : ''
                }>${escapeHtml(c.name)} (${c.word_count ?? 0})</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="chip-list">
        ${wordsList
          .map(
            (w) => `
            <span class="chip">
              <strong>${escapeHtml(w.word)}</strong>
              <small style="opacity:0.75;">(${escapeHtml(w.category_name || '')} · ${
              w.difficulty
            }${w.hint ? ` · 💡 ${escapeHtml(w.hint)}` : ''})</small>
              <button type="button" class="delete-word-btn" data-id="${w.id}" title="Eliminar palabra">×</button>
            </span>
          `
          )
          .join('')}
      </div>
    </section>

    <section class="card">
      <div class="section-header">
        <div>
          <h3 class="section-title">👥 Jugadores Registrados (${savedPlayers.length})</h3>
          <p class="section-desc">Jugadores guardados en SQLite para selección rápida y estadísticas.</p>
        </div>
      </div>

      <form id="form-new-saved-player" class="form-row" style="align-items: end; margin-bottom: 14px;">
        <div class="form-group" style="margin-bottom: 0;">
          <label for="new-saved-player-name">Registrar nuevo jugador</label>
          <input type="text" id="new-saved-player-name" placeholder="Nombre..." required maxlength="24" />
        </div>
        <button type="submit" class="btn btn-secondary">➕ Registrar Jugador</button>
      </form>

      <div class="chip-list">
        ${savedPlayers
          .map(
            (p) => `
            <span class="chip">
              👤 ${escapeHtml(p.name)}
              <button type="button" class="delete-player-btn" data-id="${p.id}" title="Eliminar jugador">×</button>
            </span>
          `
          )
          .join('')}
      </div>
    </section>
  `;

  document.getElementById('form-new-category')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('new-cat-name') as HTMLInputElement;
    const name = input.value.trim();
    if (!name) return;
    try {
      await apiFetch('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      showToast(`Categoría "${name}" creada`, 'success');
      setActiveTab('words');
    } catch (err: any) {
      showToast(err.message, 'warning');
    }
  });

  document.getElementById('form-new-word')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const categoryId = Number((document.getElementById('new-word-cat') as HTMLSelectElement).value);
    const difficulty = (document.getElementById('new-word-diff') as HTMLSelectElement)
      .value as WordDifficulty;
    const word = (document.getElementById('new-word-text') as HTMLInputElement).value.trim();
    if (!word) return;
    const hint = (document.getElementById('new-word-hint') as HTMLInputElement).value.trim();
    try {
      await apiFetch('/api/words', {
        method: 'POST',
        body: JSON.stringify({ categoryId, word, difficulty, hint })
      });
      showToast(`Palabra "${word}" añadida`, 'success');
      setActiveTab('words');
    } catch (err: any) {
      showToast(err.message, 'warning');
    }
  });

  document.getElementById('filter-word-category')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    selectedWordCategoryFilter = Number(val);
    setActiveTab('words');
  });

  document.querySelectorAll('.delete-word-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number((btn as HTMLElement).dataset.id);
      try {
        await apiFetch(`/api/words/${id}`, { method: 'DELETE' });
        setActiveTab('words');
      } catch (err: any) {
        showToast(err.message, 'warning');
      }
    });
  });

  document.getElementById('form-new-saved-player')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('new-saved-player-name') as HTMLInputElement;
    const name = input.value.trim();
    if (!name) return;
    try {
      await apiFetch('/api/players', {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      showToast(`Jugador "${name}" registrado`, 'success');
      setActiveTab('words');
    } catch (err: any) {
      showToast(err.message, 'warning');
    }
  });

  document.querySelectorAll('.delete-player-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number((btn as HTMLElement).dataset.id);
      try {
        await apiFetch(`/api/players/${id}`, { method: 'DELETE' });
        setActiveTab('words');
      } catch (err: any) {
        showToast(err.message, 'warning');
      }
    });
  });
}

// ============================================================================
// VISTA DE RÉCORDS, RANKING E HISTORIAL (/api/stats)
// ============================================================================
function renderStatsView(): void {
  if (!statsData) {
    appRoot.innerHTML = `<section class="card"><p>Cargando estadísticas...</p></section>`;
    return;
  }

  const { overview, leaderboard, recentGames } = statsData;

  appRoot.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">🏆 Panel de Récords y Estadísticas</h2>
          <p class="section-desc">Datos en tiempo real almacenados en SQLite de partidas locales y en línea.</p>
        </div>
        <button class="btn btn-secondary btn-sm" id="btn-refresh-stats">🔄 Actualizar</button>
      </div>

      <div class="stat-cards-grid">
        <div class="stat-box">
          <div class="stat-value">${overview.totalFinishedGames}</div>
          <div class="stat-label">Partidas Finalizadas</div>
        </div>
        <div class="stat-box">
          <div class="stat-value" style="color: var(--civil-text);">${overview.civilWinCount}</div>
          <div class="stat-label">Victorias Civiles</div>
        </div>
        <div class="stat-box">
          <div class="stat-value" style="color: var(--impostor-text);">${overview.impostorWinCount}</div>
          <div class="stat-label">Victorias Impostores</div>
        </div>
        <div class="stat-box">
          <div class="stat-value" style="color: var(--mrwhite-text);">${overview.mrWhiteWinCount}</div>
          <div class="stat-label">Victorias Sr. Blanco</div>
        </div>
      </div>

      <h3 style="margin: 18px 0 10px;">🥇 Ranking General de Jugadores</h3>
      ${
        leaderboard.length === 0
          ? `<p class="section-desc">Aún no hay partidas finalizadas registradas. ¡Juega una partida para inaugurar el ranking!</p>`
          : `<div class="table-wrap">
               <table>
                 <thead>
                   <tr>
                     <th>#</th>
                     <th>Jugador</th>
                     <th>Partidas</th>
                     <th>Victorias</th>
                     <th>% Victoria</th>
                     <th>Racha Actual</th>
                     <th>Como Civil</th>
                     <th>Como Impostor</th>
                     <th>Como Sr. Blanco</th>
                   </tr>
                 </thead>
                 <tbody>
                   ${leaderboard
                     .map(
                       (r, idx) => `
                       <tr>
                         <td><strong>${idx + 1}</strong></td>
                         <td><strong>${escapeHtml(r.name)}</strong></td>
                         <td>${r.gamesPlayed}</td>
                         <td><strong>${r.totalWins}</strong></td>
                         <td><span class="badge badge-neutral">${r.winRate}%</span></td>
                         <td>${r.currentStreak > 0 ? `🔥 ${r.currentStreak}` : '0'}</td>
                         <td>${r.civilWins}/${r.civilGames}</td>
                         <td>${r.impostorWins}/${r.impostorGames}</td>
                         <td>${r.mrWhiteWins}/${r.mrWhiteGames}</td>
                       </tr>
                     `
                     )
                     .join('')}
                 </tbody>
               </table>
             </div>`
      }
    </section>

    <section class="card">
      <h3 class="section-title" style="margin-bottom: 12px;">🕒 Historial de Partidas Recientes</h3>
      ${
        recentGames.length === 0
          ? `<p class="section-desc">No hay partidas finalizadas todavía.</p>`
          : `<div style="display: flex; flex-direction: column; gap: 14px;">
               ${recentGames
                 .map(
                   (g) => `
                   <div class="card" style="background: var(--bg-secondary); padding: 16px;">
                     <div class="section-header" style="margin-bottom: 8px;">
                       <div>
                         <span class="badge badge-neutral">${
                           g.mode === 'online'
                             ? `🌐 Online (${escapeHtml(g.room_code || '')})`
                             : '📱 Local'
                         }</span>
                         <strong style="margin-left: 8px;">Categoría: ${escapeHtml(
                           g.category_name
                         )} · Palabra: "${escapeHtml(g.secret_word)}"</strong>
                       </div>
                       <span>${winnerLabel(g.winner_side)}</span>
                     </div>

                     <div class="chip-list" style="margin-bottom: 8px;">
                       ${g.participants
                         .map(
                           (p) => `
                           <span class="chip" style="background: rgba(255,255,255,0.04);">
                             ${escapeHtml(p.name)} ${roleBadgeHtml(p.role)}
                             ${p.won ? '🏆' : ''}
                           </span>
                         `
                         )
                         .join('')}
                     </div>

                     ${
                       g.clues.length > 0
                         ? `<div style="font-size: 0.83rem; color: var(--text-muted); margin-top: 6px;">
                              <strong>Pistas (${g.clues.length}):</strong>
                              ${g.clues
                                .map(
                                  (c) =>
                                    `[R${c.round_number}] ${escapeHtml(
                                      c.player_name
                                    )}: "${escapeHtml(c.clue_text)}"`
                                )
                                .join(' · ')}
                            </div>`
                         : ''
                     }

                     ${
                       g.votes.length > 0
                         ? `<div style="font-size: 0.83rem; color: var(--text-muted); margin-top: 4px;">
                              <strong>Votos (${g.votes.length}):</strong>
                              ${g.votes
                                .map(
                                  (v) =>
                                    `[R${v.round_number}] ${escapeHtml(
                                      v.voter_name
                                    )} → ${escapeHtml(v.target_name)}`
                                )
                                .join(' · ')}
                            </div>`
                         : ''
                     }
                   </div>
                 `
                 )
                 .join('')}
             </div>`
      }
    </section>
  `;

  document.getElementById('btn-refresh-stats')?.addEventListener('click', () => {
    setActiveTab('stats');
  });
}

// --- Bootstrap Application ---
async function initApp(): Promise<void> {
  initTheme();

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
  });

  // Navigation bar clicks
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = (btn as HTMLElement).dataset.nav as NavTab;
      if (tab === 'home') {
        homeSubView = onlineRoomState && myOnlinePlayerId ? 'online_room' : 'selector';
      }
      setActiveTab(tab);
    });
  });

  document.getElementById('nav-brand')?.addEventListener('click', () => {
    homeSubView = onlineRoomState && myOnlinePlayerId ? 'online_room' : 'selector';
    setActiveTab('home');
  });

  await loadInitialCatalogs();

  // Check if URL has ?room=CODIGO
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');
  if (roomParam) {
    prefillJoinCode = roomParam.trim().toUpperCase();
    homeSubView = 'online_join';
  }

  render();
}

initApp();
