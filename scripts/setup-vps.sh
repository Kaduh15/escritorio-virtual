#!/usr/bin/env bash
# Prepara ou atualiza o Escritório Virtual em uma VPS com Docker (e Tailscale opcional).
#
# Uso (na raiz do projeto, dentro da VPS):
#   ./scripts/setup-vps.sh [--data-dir /caminho/do/OpenBot] [--port 4173]
#                          [--https-port 8443] [--no-tailscale]
#
# O que faz:
#   1. cria .env com OPENBOT_DATA_DIR/OFFICE_PORT se ainda não existir;
#   2. constrói a imagem e sobe o container (porta presa a 127.0.0.1);
#   3. configura `tailscale serve` em HTTPS na porta indicada (padrão 8443),
#      sem mexer em outras regras já existentes.
#
# Para atualizar depois de um `git pull`, basta rodar o script de novo.
set -euo pipefail

DATA_DIR="${OPENBOT_DATA_DIR:-/var/lib/openbot/.config/OpenBot}"
OFFICE_PORT="${OFFICE_PORT:-4173}"
HTTPS_PORT="${HTTPS_PORT:-8443}"
USE_TAILSCALE=1

while [ $# -gt 0 ]; do
  case "$1" in
    --data-dir) DATA_DIR="${2:?faltou o caminho}"; shift 2 ;;
    --port) OFFICE_PORT="${2:?faltou a porta}"; shift 2 ;;
    --https-port) HTTPS_PORT="${2:?faltou a porta}"; shift 2 ;;
    --no-tailscale) USE_TAILSCALE=0; shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."

command -v docker >/dev/null 2>&1 || { echo "Docker não encontrado nesta VPS." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Plugin 'docker compose' não encontrado." >&2; exit 1; }

if [ ! -f .env ]; then
  {
    echo "OPENBOT_DATA_DIR=${DATA_DIR}"
    echo "OFFICE_PORT=${OFFICE_PORT}"
    echo "OFFICE_SOURCE=openbot"
  } > .env
  echo "[setup-vps] .env criado com OPENBOT_DATA_DIR=${DATA_DIR}"
else
  echo "[setup-vps] usando o .env existente"
fi

# Lê o .env para usar os mesmos valores no restante do script.
set -a
# shellcheck disable=SC1091
. ./.env
set +a
OFFICE_PORT="${OFFICE_PORT:-$OFFICE_PORT}"

if [ ! -f "${OPENBOT_DATA_DIR:-}/openbot.db" ] && [ "$(id -u)" -ne 0 ]; then
  echo "[setup-vps] aviso: não consegui ver ${OPENBOT_DATA_DIR:-}/openbot.db como $(id -un)." >&2
  echo "[setup-vps] o container roda como root e consegue ler; se o caminho estiver errado o painel mostrará 'Indisponível'." >&2
fi

echo "[setup-vps] construindo e subindo o container..."
docker compose up -d --build

echo "[setup-vps] saúde local:"
curl -fsS --max-time 5 "http://127.0.0.1:${OFFICE_PORT}/api/health" || {
  echo "[setup-vps] o serviço não respondeu em http://127.0.0.1:${OFFICE_PORT}/api/health" >&2
  docker compose logs --tail=40 escritorio >&2 || true
  exit 1
}
echo

if [ "$USE_TAILSCALE" = "1" ]; then
  if command -v tailscale >/dev/null 2>&1; then
    echo "[setup-vps] publicando no Tailscale (HTTPS ${HTTPS_PORT})..."
    if ! sudo -n tailscale serve --bg --https="${HTTPS_PORT}" "http://127.0.0.1:${OFFICE_PORT}" 2>/dev/null; then
      sudo tailscale serve --bg --https="${HTTPS_PORT}" "http://127.0.0.1:${OFFICE_PORT}"
    fi
    tailscale serve status | head -12 || true
  else
    echo "[setup-vps] Tailscale não encontrado; publique a porta ${OFFICE_PORT} como preferir." >&2
  fi
fi

echo "[setup-vps] pronto. Logs: docker compose logs -f escritorio"
