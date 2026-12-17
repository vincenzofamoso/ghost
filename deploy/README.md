# Managed research preview

Deploy the clean pushed main tip with `sudo luma-deploy deploy ghost <full-sha>`. The registry policy is luma-deploy.conf. A deterministic request-only RPC relay runs as the dedicated unprivileged ghost-rpc system user. No AI worker, background chain poller or shared signer is installed. The relay reads the exact active release server.mjs and is restarted by luma-deploy.

Initial registration installs the root-owned registry policy, creates root:www-data release parents (0750) and includes nginx-preview.conf in the existing exitpump.net HTTPS vhost for `/ghost/`. This attaches no new domain/subdomain and changes no DNS. A separate loopback-only static health server uses port 19043; the relay binds port 19044 and has its own health check. Install ghost-rpc.service and the per-IP nginx-rpc-limit.conf zone before activation. Preserve unrelated routes, back up the vhost, validate Nginx before reloading and use the managed release/health/retention workflow. Do not copy builds into active targets.

The CSP permits same-origin WASM loading plus the same-origin relay. It includes no analytics, remote fonts, shared credentials or arbitrary RPC settings. Public writes only occur after a visitor's explicit consent. Never use the app deployment workflow as authority to broadcast contracts or fund public-chain accounts.

The host has both Node 18 at /usr/bin/node and Node 22 at /usr/local/bin/node. The service must use the tested Node 22 executable; verify /usr/local/bin/node --version before activation. The managed symlink launch is covered by a startup test.
