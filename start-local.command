#!/bin/bash
# Double-click to open the site on THIS computer only (http://localhost:5173, or the next free port).
# Nobody else on the Wi-Fi can reach it. Close this window (or press Ctrl+C) to stop it.
cd "$(dirname "$0")" || exit 1
set -e

if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js не найден. Установите его с https://nodejs.org (версия LTS) и запустите снова."
  read -r -p "Нажмите Enter, чтобы закрыть..." _; exit 1
fi

# libraries: install exactly what package-lock.json says, only when it changed
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Устанавливаю библиотеки (один раз, ~1 минута)..."
  npm ci --no-audit --no-fund
fi

# first free port from 5173 (another copy of the site may already be running)
PORT=5173
while lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done

echo "Собираю сайт..."
npm run build >/dev/null
echo
echo "Сайт работает: http://localhost:$PORT  (закройте это окно, чтобы остановить)"
( sleep 2; open "http://localhost:$PORT" ) &
exec npm -w @hos/web run preview -- --host 127.0.0.1 --port $PORT --strictPort
