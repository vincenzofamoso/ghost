# Managed research preview

Deploy the clean pushed main tip with `sudo luma-deploy deploy ghost <full-sha>`. The registry policy is luma-deploy.conf. No production daemon, AI worker, background chain poller or shared signer is installed.

Initial registration installs the root-owned registry policy, creates root:www-data release parents (0750) and includes nginx-preview.conf in the existing exitpump.net HTTPS vhost for `/ghost/`. This attaches no new domain/subdomain and changes no DNS. A separate loopback-only health server uses port 19043. Preserve unrelated routes, back up the vhost, validate Nginx before reloading and use the managed release/health/retention workflow. Do not copy builds into active targets.

The CSP permits same-origin WASM loading plus the one pinned devnet RPC. It includes no analytics, remote fonts, shared credentials or arbitrary RPC settings. Public writes only occur after a visitor's explicit consent. Never use the app deployment workflow as authority to broadcast contracts or fund public-chain accounts.
