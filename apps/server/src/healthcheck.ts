import { healthy } from './heartbeat.ts';

// The compose healthcheck of every Node service (#293): exit 0 iff the heartbeat is fresh. Its own entry, never
// main.ts: main.ts imports every role (138 MB RSS), and that second Node in the watchdog's cgroup got the watchdog
// OOM-killed on hosts without swap. Import nothing else here (test/compose-prod.test.ts).
process.exitCode = healthy() ? 0 : 1;
