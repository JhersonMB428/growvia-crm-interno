#!/bin/bash
# Instala o repara Authentik en la VM sin entrar por SSH:
#   az vm run-command invoke -g growvia-auth-rg -n growvia-auth --command-id RunShellScript --scripts @instalar.sh
# Se puede repetir: no borra datos ni cambia los secretos si ya existen. Solo caracteres ASCII.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -qq
apt-get install -y -qq caddy >/dev/null
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh >/dev/null
usermod -aG docker growvia || true

mkdir -p /opt/authentik/respaldos
cd /opt/authentik
[ -f docker-compose.yml ] || curl -fsSLo docker-compose.yml https://docs.goauthentik.io/docker-compose.yml
if [ ! -f .env ]; then
  # Secretos generados en el servidor: nunca pasan por el chat ni por el repositorio
  {
    echo "PG_PASS=$(openssl rand -base64 36 | tr -d '\n')"
    echo "AUTHENTIK_SECRET_KEY=$(openssl rand -base64 60 | tr -d '\n')"
    echo "AUTHENTIK_ERROR_REPORTING__ENABLED=false"
  } > .env
  chmod 600 .env
fi
docker compose pull -q
docker compose up -d

cat > /etc/caddy/Caddyfile <<'CADDY'
auth.growvia.global {
  reverse_proxy localhost:9000
}
CADDY
systemctl restart caddy

cat > /opt/authentik/respaldo.sh <<'RESPALDO'
#!/bin/bash
set -euo pipefail
cd /opt/authentik
mkdir -p respaldos
docker compose exec -T postgresql pg_dump -U authentik authentik | gzip > "respaldos/ak-$(date +%F).sql.gz"
cp .env "respaldos/env-$(date +%F)"
chmod 600 respaldos/*
find respaldos -type f -mtime +14 -delete
RESPALDO
chmod 750 /opt/authentik/respaldo.sh
# 07:30 UTC = 02:30 de Lima
echo '30 7 * * * root /opt/authentik/respaldo.sh >> /var/log/authentik-respaldo.log 2>&1' > /etc/cron.d/authentik-respaldo

echo "--- Listo"
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "caddy: $(systemctl is-active caddy)"
