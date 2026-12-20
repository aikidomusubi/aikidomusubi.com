#!/bin/sh
# A new key for the register's sync (docs/membership/REGISTRO.md, step 1):
# stored as the live Worker's REGISTER_SYNC_KEY and left on the clipboard for
# the sheet's script properties. It is never printed.
set -e
cd "$(dirname "$0")/.."
key=$(openssl rand -hex 32)
printf %s "$key" | npx wrangler secret put REGISTER_SYNC_KEY --env live >/dev/null
printf %s "$key" | pbcopy
key=
echo "Hecho: la clave está en el Worker y en el portapapeles. Pégala en Apps Script → Propiedades del script → REGISTER_SYNC_KEY."
