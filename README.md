# 🕵️ Impostor

Juego web de fiesta y deducción social en español. Todos los civiles reciben la misma palabra secreta, excepto el Impostor. Por turnos, cada jugador da una pista y después el grupo vota a quién expulsar.

Full-stack en TypeScript con Express, Socket.IO, SQLite y Vite.

## Características

- **Modo local:** de 3 a 16 jugadores pasándose un mismo dispositivo, con pantalla de transición antes de revelar cada rol.
- **Modo en línea:** salas en tiempo real (hasta 16 jugadores) con código corto o enlace directo (`/?room=CÓDIGO`). Cada jugador ve su rol desde su propio dispositivo y puede reconectarse.
- **Rol opcional Sr. Blanco.**
- **Pista para impostores:** ven una palabra relacionada con la secreta. Viene activada y se puede desactivar al configurar la partida.
- **Rondas y reloj:** de 1 a 10 rondas, con límite de 1 a 15 minutos por ronda (3 por defecto) o sin límite.
- **Palabras personalizadas:** gestión de categorías, palabras y jugadores desde la interfaz.
- **Récords:** ranking, rachas, victorias por rol e historial de las últimas 20 partidas.
- **Tema claro y oscuro.**

De inicio se cargan 6 categorías con 100 palabras cada una: Comida, Animales, Lugares, Deportes, Profesiones y Tecnología.

## Cómo se juega

| Rol | Qué sabe | Cómo gana |
| --- | --- | --- |
| **Civil** | La categoría y la palabra secreta | Expulsando a todos los impostores |
| **Impostor** | La categoría y, si está activada, una pista | Igualando o superando en número a los civiles, o sobreviviendo hasta la última ronda |
| **Sr. Blanco** | La categoría, pero no la palabra | Adivinando la palabra cuando es expulsado |

1. Cada jugador mira su rol en secreto.
2. Por turnos, cada uno da una pista relacionada con la palabra: en voz alta en el modo local y escrita en el modo en línea.
3. Se vota a un sospechoso. En caso de empate no se expulsa a nadie.
4. Se repiten las rondas hasta que un bando gana.

Cada ronda con límite de tiempo, y todas las rondas en línea, empiezan cuando todos los participantes ven su palabra. El reloj cubre pistas y votación: si se agota durante las pistas se pasa a votar, y la votación no se corta. En línea, cualquier jugador no expulsado puede llamar a votación sin esperar las pistas, el anfitrión puede cambiar las opciones desde el lobby y la partida no espera a quien se haya desconectado.

Se permiten hasta 3 impostores, siempre en minoría respecto al total de jugadores.

## Requisitos

- Node.js 22
- pnpm (se puede activar con `corepack enable`)

`better-sqlite3` es un módulo nativo. Si no hay binario precompilado para tu plataforma, necesitarás Python 3, `make` y un compilador de C++.

## Desarrollo

```bash
pnpm install
```

El backend y el frontend se ejecutan en dos terminales:

```bash
# Terminal 1: API y Socket.IO en http://localhost:3000
pnpm dev

# Terminal 2: Vite en http://localhost:5173
pnpm exec vite
```

Abre <http://localhost:5173>. Vite redirige `/api` y `/socket.io` al puerto 3000. El script `dev` no recarga el servidor automáticamente: reinícialo tras cambiar el backend.

## Producción

```bash
pnpm build
pnpm start
```

El servidor sirve la API y el frontend compilado en <http://localhost:3000>.

| Script | Descripción |
| --- | --- |
| `pnpm dev` | Servidor con `tsx` |
| `pnpm build` | Compila cliente y servidor en `dist/` |
| `pnpm start` | Ejecuta el servidor compilado |
| `pnpm typecheck` | Verifica tipos de cliente y servidor |

## Docker

```bash
docker compose up -d --build
```

La aplicación queda en <http://localhost:3080>. La base de datos persiste en el volumen `impostor-data`.

| Variable | Valor por defecto | Descripción |
| --- | --- | --- |
| `HOST_PORT` | `3080` | Puerto publicado en el host por Docker Compose |
| `PORT` | `3000` | Puerto del servidor. En Compose está fijado en `3000` |

### Dokploy

Crea un servicio de tipo Docker Compose apuntando a este repositorio y asigna el dominio al servicio `impostor`, puerto `3000`.

## Estructura

```
├── shared/types.ts     # Tipos compartidos, incluidos los eventos de Socket.IO
├── src/
│   ├── client/         # Interfaz (TypeScript sin framework) y estilos
│   └── server/
│       ├── index.ts    # Express, Socket.IO y archivos estáticos
│       ├── routes.ts   # API REST
│       ├── socket.ts   # Salas y lógica del modo en línea
│       ├── db.ts       # SQLite y estadísticas
│       └── seed.ts     # Palabras y pistas iniciales
├── schema.sql          # Esquema de la base de datos
├── Dockerfile
└── docker-compose.yml
```

La base de datos se crea automáticamente en `data/impostor.db`. El servidor busca `data/`, `schema.sql` y `dist/client` en el directorio desde el que se ejecuta, así que lánzalo desde la raíz del proyecto.

## API REST

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Estado del servidor y la base de datos |
| `GET` `POST` | `/api/players` | Listar y registrar jugadores |
| `DELETE` | `/api/players/:id` | Eliminar un jugador |
| `GET` `POST` | `/api/categories` | Listar y crear categorías |
| `DELETE` | `/api/categories/:id` | Eliminar una categoría |
| `GET` `POST` | `/api/words` | Listar (`?categoryId=`) y crear palabras |
| `DELETE` | `/api/words/:id` | Eliminar una palabra |
| `POST` | `/api/local-games` | Crear una partida local |
| `POST` | `/api/local-games/:id/votes` | Registrar los votos de una ronda |
| `POST` | `/api/local-games/:id/eliminate` | Marcar un jugador como expulsado |
| `POST` | `/api/local-games/:id/mr-white-guess` | Comprobar la palabra de Sr. Blanco |
| `POST` | `/api/local-games/:id/finish` | Cerrar la partida |
| `GET` | `/api/stats` | Resumen, ranking e historial |

Los eventos en tiempo real del modo en línea están tipados en [`shared/types.ts`](shared/types.ts).

## Limitaciones

- **Sin autenticación.** La API acepta cualquier origen y cualquier cliente puede crear o borrar jugadores, categorías y palabras. Tenlo en cuenta antes de exponerla en internet.
- **Salas en memoria.** Al reiniciar el servidor se pierden las salas en línea activas, y no se pueden repartir entre varias instancias.
