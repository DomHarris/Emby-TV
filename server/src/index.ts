import { config } from './config.js';
import { buildApp } from './app.js';
import { getDb, getPersistedDeviceId } from './store/db.js';
import { setDeviceId } from './emby/client.js';
import { startCacheLoop } from './cache/libraryCache.js';
import { startFollowerLoop } from './playback/followerLoop.js';
import { isEmbyConfigured, loadPersistedEmbyConfig } from './setup.js';

getDb();
loadPersistedEmbyConfig();
setDeviceId(getPersistedDeviceId());
if (isEmbyConfigured()) startCacheLoop();
startFollowerLoop();

const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
console.log(`Emby Guide server listening on http://${config.host}:${config.port}`);
