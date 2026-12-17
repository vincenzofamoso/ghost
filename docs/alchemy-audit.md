# New-project Alchemy audit · 17 December 2026

Read-only local inspection covered loaded systemd services and timers, cron configuration, containers and restart policies, process environments and application configuration. No account-wide billing API was available; these findings are not a spending total.

The running X Account Hub service inherited two Alchemy-bearing environment values and a numeric `POLL_INTERVAL_MS=3000`. Its current application source did not show Alchemy/RPC use, so the timer is not evidence of chain polling. The user was asked whether to keep it running; stopping it would disable social scheduling, with no verified Alchemy saving. No shutdown was performed without authorization.

The older autonomous-bean journal bridge and NFT rewards services remained inactive/disabled; its profit flywheel timer remained inactive/disabled. Stopped milady strategy gateway containers had restart policy `no` and stayed stopped. No active container advertised an Alchemy RPC endpoint in its effective environment. Configuration-only Alchemy references were distinguished from running consumers. No worker was re-enabled for GHOST.

This audit cannot establish request counts or account-wide costs. GHOST has no Alchemy dependency, server key or background RPC worker; its public devnet RPC is read only until a visitor explicitly funds, announces or submits a test transaction.
