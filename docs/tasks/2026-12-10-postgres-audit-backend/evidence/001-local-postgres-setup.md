# Local disposable PostgreSQL for verification (coordinator setup, 2026-12-10)

Owner context: the Windows host has no PostgreSQL; WSL Ubuntu 24.04 has only `postgresql-client-18`; sudo needs a
password. The owner offered their server databases (questions/001.md); their development settings file had not been
provided when this was done.

Non-invasive user-space setup in WSL (no sudo, no system package installed, nothing under the repository):

    mkdir -p /tmp/kordrun-pg/deb && cd /tmp/kordrun-pg/deb
    apt-get download postgresql-18 liburing2      # from the configured apt sources (apt.postgresql.org PGDG, Ubuntu)
    for f in *.deb; do dpkg -x "$f" /tmp/kordrun-pg/root; done
    export LD_LIBRARY_PATH=/tmp/kordrun-pg/root/usr/lib/x86_64-linux-gnu
    export KORDRUN_TEST_PG_BIN=/tmp/kordrun-pg/root/usr/lib/postgresql/18/bin

Observed: packages postgresql-18 18.7-1.pgdg24.04+5 and liburing2; `ldd postgres` had no missing libraries once
LD_LIBRARY_PATH was set; a throwaway cluster (initdb with scram-sha-256, 127.0.0.1, port 54329, no Unix socket) started,
answered `select version()` with "PostgreSQL 18.7 (Ubuntu 18.7-1.pgdg24.04+5) on x86_64-pc-linux-gnu", and was stopped.
That probe cluster used a throwaway password and was deleted afterwards. The test harness creates its own clusters
(cluster mode) from KORDRUN_TEST_PG_BIN.

Limits: /tmp is cleared when WSL restarts; this covers Linux (WSL) only. Windows-side real-PostgreSQL coverage comes from
the hosted Windows check, unless a supplied-mode run is arranged later.
