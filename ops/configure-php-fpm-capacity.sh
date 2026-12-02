#!/usr/bin/env bash
set -Eeuo pipefail

pool_file="${PHP_FPM_POOL_FILE:-/etc/php/8.4/fpm/pool.d/www.conf}"
fpm_binary="${PHP_FPM_BINARY:-php-fpm8.4}"

# Other environments may run PHP in a container or use a different pool.
if [ ! -f "$pool_file" ]; then
    exit 0
fi

for key in pm.max_children pm.start_servers pm.min_spare_servers pm.max_spare_servers; do
    escaped_key="${key//./\\.}"
    if ! grep -Eq "^[[:space:]]*${escaped_key}[[:space:]]*=" "$pool_file"; then
        echo "Missing PHP-FPM pool setting: $key" >&2
        exit 1
    fi
done

backup="$(mktemp)"
cp -p "$pool_file" "$backup"

sed -i -E \
    -e 's/^[[:space:]]*pm\.max_children[[:space:]]*=.*/pm.max_children = 10/' \
    -e 's/^[[:space:]]*pm\.start_servers[[:space:]]*=.*/pm.start_servers = 5/' \
    -e 's/^[[:space:]]*pm\.min_spare_servers[[:space:]]*=.*/pm.min_spare_servers = 3/' \
    -e 's/^[[:space:]]*pm\.max_spare_servers[[:space:]]*=.*/pm.max_spare_servers = 7/' \
    "$pool_file"

if ! "$fpm_binary" -t >/dev/null 2>&1; then
    cp -p "$backup" "$pool_file"
    rm -f "$backup"
    echo 'PHP-FPM configuration check failed; restored the original pool file.' >&2
    exit 1
fi

rm -f "$backup"
echo 'PHP-FPM pool capacity configured: 10 workers, 5 warm workers.'
