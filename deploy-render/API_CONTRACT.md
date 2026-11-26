# API-контракт CraftSphere Relay

Base URL: `https://<service>.onrender.com`

## Health
`GET /healthz`
```json
{
  "status": "alive",
  "time": "2026-11-25T18:30:00.000Z",
  "uptimeSeconds": 120,
  "activeRooms": 3,
  "activeUsers": 8,
  "persistence": {
    "enabled": true,
    "mode": "json-file",
    "dirty": false,
    "lastSavedAt": "2026-11-25T18:29:55.000Z",
    "error": null
  }
}
```

## Service info
`GET /` → состояние сервиса (`status`, `service`, `mode`, `uptimeSeconds`, `activeRooms`, `activeUsers`).

## Register / Update Room
`POST /api/rooms/register`
```json
{
  "roomCode": "ABCD12",
  "serverAddress": "host.example:25565",
  "gameVersion": "1.21.1",
  "motd": "My Minecraft world",
  "software": "paper",
  "hostUserTag": "USER123",
  "hostToken": "optional-owner-secret",
  "userToken": "optional-user-token-for-protected-hostUserTag",
  "connectionType": "playit"
}
```
Ответ:
```json
{ "success": true, "roomCode": "ABCD12", "hostToken": "<48-hex-or-client-token>" }
```
Правила:
- Если комната создаётся впервые и `hostToken` не передан, сервер генерирует криптостойкий `hostToken` (`24` байта hex) и возвращает его в ответе.
- Обновление существующей комнаты требует совпадающего `hostToken` (иначе `403`, сравнение через `crypto.timingSafeEqual`).
- `serverAddress` обязан соответствовать `host[:port]` (порт `1..65535`, без пробелов, HTML и управляющих символов).
- Если для `hostUserTag` уже существует защищённая запись в `userStatuses` (с `userToken`), `POST /api/rooms/register` не перезаписывает её без совпадающего `userToken`.

## Deregister Room
`POST /api/rooms/deregister`
```json
{ "roomCode": "ABCD12", "hostToken": "<owner-token>" }
```
Требует валидный `hostToken` (иначе `403`) и ограничен rate limiting (`429` с заголовком `Retry-After`).

## Get Room
`GET /api/rooms/ABCD12`
Возвращает публичные поля комнаты (`hostToken` никогда не возвращается). При истечении TTL или отсутствии комнаты — `404`.

## Friend Heartbeat
`POST /api/friends/heartbeat`
```json
{
  "userTag": "USER123",
  "userToken": "optional-returned-on-first-seen",
  "nickname": "Player",
  "isPlaying": true,
  "serverName": "My world",
  "roomCode": "ABCD12",
  "serverAddress": "host.example:25565",
  "gameVersion": "1.21.1"
}
```
Ответ: `{ "success": true, "userToken": "<token>" }`
Правила:
- При первом появлении `userTag` генерируется `userToken` (если не передан клиентом) и возвращается в ответе.
- Последующие heartbeat для этого `userTag` обязаны передавать совпадающий `userToken` (иначе `403`).

## Check Friends
`POST /api/friends/check`
```json
{ "friendTags": ["USER123", "USER456"] }
```
Максимум 50 тегов за запрос. `userToken` никогда не возвращается в ответе.

## Invite Page & OpenGraph
- `GET /join/:code` — HTML-страница приглашения (Swiss Clean UI, `dark`/`light` по `prefers-color-scheme`), поддерживает deep links `craft-sphere://join/:code` и `mcbridge://join/:code`, копирование `serverAddress` и необязательную ссылку `CRAFTSPHERE_DOWNLOAD_URL`. `hostToken` никогда не попадает на страницу.
- `GET /api/og/:code` — SVG-миниатюра `1200x630` для превью в мессенджерах.

## Безопасность и эксплуатация
- Rate limiting на `register`, `deregister`, `heartbeat`, `friends-check`: при превышении возвращается `429` и заголовок `Retry-After` (в секундах).
- `trustProxy` включён по умолчанию (учитывает `X-Forwarded-For` за Render proxy).
- В `NODE_ENV=production` браузерные запросы с заголовком `Origin` требуют явного перечисления в `ALLOWED_ORIGINS` (или `ALLOWED_ORIGINS=*`); desktop-клиенты без `Origin` разрешены всегда.
- Состояние комнат и пользователей сохраняется на диск атомарно (`.tmp` + `rename`) в файл `RELAY_DATA_FILE` (по умолчанию `<tmpdir>/craftsphere-relay-state.json`) с очисткой просроченных записей при старте и сбросом в `onClose`. На Render Free `/tmp` эфемерен между полными редеплоями; для долгосрочного хранения используйте Render Persistent Disk или внешнюю БД.
