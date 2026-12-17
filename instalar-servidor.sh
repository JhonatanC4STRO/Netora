#!/usr/bin/env bash
# Installs or updates Netora on a Linux server with Docker. Run it from the unzipped folder:
#   bash instalar-servidor.sh
set -euo pipefail
cd "$(dirname "$0")"
say() { printf '\n== %s\n' "$*"; }
docker compose version >/dev/null 2>&1 || {
  echo "Falta Docker Engine con el complemento Compose: https://docs.docker.com/engine/install/"
  exit 1
}
if [ ! -f .env ]; then
  say "Configuración inicial"
  read -rp "Dominio público de Netora (por ejemplo netora.miempresa.com): " domain
  [[ "$domain" =~ ^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ ]] || { echo "Dominio inválido"; exit 1; }
  read -rp "Clave de ArcGIS para la vista Híbrido (Enter para omitir): " arcgis
  read -rp "¿Publicas con un túnel de Cloudflare ya instalado en este equipo? (s/N): " tunnel
  umask 077
  {
    echo "DB_PASSWORD=$(openssl rand -hex 32)"
    echo "APP_DB_PASSWORD=$(openssl rand -hex 32)"
    echo "NETORA_DOMAIN=${domain,,}"
    # With a tunnel Cloudflare provides HTTPS; otherwise Caddy does on ports 80/443.
    [[ "${tunnel,,}" == s* ]] || echo "COMPOSE_PROFILES=server"
    [ -n "$arcgis" ] && echo "ARCGIS_KEY=$arcgis"
  } > .env
  echo "Se creó .env. Guárdalo en un lugar seguro junto con las copias de respaldo."
else
  say "Actualización: se conserva .env"
  grep -q '^APP_DB_PASSWORD=' .env || echo "APP_DB_PASSWORD=$(openssl rand -hex 32)" >> .env
fi
domain=$(grep '^NETORA_DOMAIN=' .env | cut -d= -f2-)
say "Comprobaciones"
ip=$(curl -fsS https://api.ipify.org || true)
resolved=$(getent hosts "$domain" | awk '{print $1}' | head -1 || true)
echo "IP pública de este equipo: ${ip:-desconocida} · $domain apunta a: ${resolved:-sin registro DNS}"
[ -n "$ip" ] && [ "$ip" != "$resolved" ] && echo "AVISO: el dominio no apunta a esta IP. Caddy no podrá obtener el certificado hasta corregir el DNS."
for port in 80 443; do
  if ss -ltn "sport = :$port" 2>/dev/null | grep -q LISTEN && ! docker compose ps caddy 2>/dev/null | grep -q Up; then
    echo "AVISO: el puerto $port está ocupado por otro programa."
  fi
done
# Ask before starting containers: docker compose can consume the script's input.
if [ ! -d backups ] || ! ls backups/netora-*.dump >/dev/null 2>&1; then
  say "Primer administrador (se omite si ya existe uno)"
  read -rp "Correo: " email
  read -rp "Nombre: " name
fi
say "Construyendo e iniciando"
mkdir -p backups
docker compose up -d --build --wait </dev/null
docker compose ps
if ! docker compose exec -T db psql -U postgres -d netora -Atc "SELECT 1 FROM users WHERE role = 'admin' AND NOT disabled LIMIT 1" | grep -q 1; then
  if [ -z "${email:-}" ]; then
    read -rp "Correo del administrador: " email
    read -rp "Nombre: " name
  fi
  docker compose exec -T app node admin.mjs "$email" "$name" </dev/null
fi
say "Listo"
if grep -q '^COMPOSE_PROFILES=server' .env; then
  echo "Abre https://$domain. La primera vez el certificado puede tardar un minuto."
else
  echo "En Cloudflare Zero Trust > Networks > Tunnels agrega el nombre público $domain"
  port=$(grep '^PORT=' .env | cut -d= -f2- || true)
  echo "con el servicio HTTP localhost:${port:-8080}. Si ya existe un registro A con ese nombre, bórralo antes."
fi
echo "Respaldos diarios en $(pwd)/backups. Cópialos también fuera de este equipo."
