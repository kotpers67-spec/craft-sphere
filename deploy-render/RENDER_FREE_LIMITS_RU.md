# Render Free — ограничения, которые архитектура обязана учитывать

Проверено по официальной документации Render на 25.11.2026:
https://render.com/docs/free

1. Free Web Service засыпает после 15 минут без входящего HTTP-трафика или входящих WebSocket-сообщений.
2. Пробуждение следующим запросом занимает примерно минуту.
3. Локальная файловая система эфемерна; изменения теряются при restart, redeploy и spin-down.
4. Free Web Service нельзя подключить к Persistent Disk.
5. Render может перезапустить Free инстанс в любой момент.
6. Лимит — 750 Free instance-hours на workspace за календарный месяц.
7. Free Render Postgres истекает через 30 дней; это не постоянная база для продукта.
8. В комплекте оставлен необязательный best-effort self-ping (настройки `SELF_PING_ENABLED`, `SELF_PING_URL`, `SELF_PING_INTERVAL_MS`). Он не гарантирует предотвращение spin-down: Render может не учитывать такие запросы для правил активности.

Архитектурные выводы:
- Не размещать на Render игровые миры Minecraft и не запускать там игровые серверы.
- Не использовать память процесса как долговременное хранилище.
- Комнаты и online presence считать временными lease-записями с TTL.
- Клиент должен переживать cold start: таймаут, повтор запроса с backoff, сообщение «сервер просыпается».
- Не полагаться на непрерывный WebSocket; клиент должен переподключаться после сна/рестарта.
- Не обещать 24/7 availability на Free.
- Для production потребуется платный always-on backend и отдельный сетевой relay, если нужен relay игрового трафика.

Источники:
- https://render.com/docs/free
- https://render.com/docs/faq
- https://render.com/changelog/free-web-services-now-remain-active-while-receiving-websocket-messages
