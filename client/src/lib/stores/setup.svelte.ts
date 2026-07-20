import { api, ApiError } from '../api/client.js';

type SetupStatus = 'loading' | 'unconfigured' | 'configured' | 'error';

interface SetupResponse {
  configured: boolean;
  serverUrl: string;
  needsApiKey: boolean;
}

export const setup = $state<{
  status: SetupStatus;
  serverUrl: string;
  needsApiKey: boolean;
}>({
  status: 'loading',
  serverUrl: '',
  needsApiKey: true,
});

export async function loadSetup(): Promise<void> {
  setup.status = 'loading';
  try {
    const response = await api<SetupResponse>('/api/setup');
    setup.serverUrl = response.serverUrl;
    setup.needsApiKey = response.needsApiKey;
    setup.status = response.configured ? 'configured' : 'unconfigured';
  } catch {
    setup.status = 'error';
  }
}

export async function completeSetup(serverUrl: string, apiKey?: string): Promise<string> {
  try {
    const response = await api<{ configured: true; serverName: string }>('/api/setup', {
      method: 'POST',
      body: { serverUrl, apiKey },
    });
    setup.serverUrl = serverUrl;
    setup.status = 'configured';
    return response.serverName;
  } catch (err) {
    // Another browser may have completed setup while this form was open.
    if (err instanceof ApiError && err.code === 'ALREADY_CONFIGURED') {
      await loadSetup();
    }
    throw err;
  }
}
