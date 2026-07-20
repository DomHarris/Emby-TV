import { config, isEmbyConfigured, setEmbyConfig } from './config.js';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './security/secrets.js';
import { getAppSetting, purgeDeletedContent, setAppSetting } from './store/db.js';

const URL_SETTING = 'emby_url';
const KEY_SETTING = 'emby_api_key';

/** Fill only values not explicitly provided by the process environment. */
export function loadPersistedEmbyConfig(): void {
  const url = config.embyUrl || getAppSetting(URL_SETTING) || '';
  const storedKey = getAppSetting(KEY_SETTING);
  let persistedApiKey = '';

  if (storedKey) {
    if (!url) throw new Error('A saved Emby admin key exists without its server URL');
    if (isEncryptedSecret(storedKey)) {
      persistedApiKey = decryptSecret(storedKey, url);
    } else {
      // One-time migration from builds that stored the API key directly.
      // secure_delete plus checkpoint/VACUUM removes recoverable old bytes.
      persistedApiKey = storedKey;
      setAppSetting(KEY_SETTING, encryptSecret(storedKey, url));
      purgeDeletedContent();
      console.log('[setup] migrated the saved Emby admin key to encrypted storage');
    }
  }

  const apiKey = config.embyApiKey || persistedApiKey;
  setEmbyConfig(url, apiKey);
}

export function persistEmbyConfig(embyUrl: string, apiKey: string): void {
  setAppSetting(URL_SETTING, embyUrl);
  setAppSetting(KEY_SETTING, encryptSecret(apiKey, embyUrl));
  setEmbyConfig(embyUrl, apiKey);
}

export { isEmbyConfigured };
