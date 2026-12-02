import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function resolveClashDataDir({ env = process.env } = {}) {
  const override = String(env.STEP_VPN_DATA_DIR ?? '').trim();
  return override ? resolve(override) : join(homedir(), '.stepcode', 'data', 'step-vpn');
}

export function getClashPaths({ env = process.env } = {}) {
  const dataDir = resolveClashDataDir({ env });
  return {
    dataDir,
    importsDir: join(dataDir, 'imports'),
    importsMetadata: join(dataDir, 'imports.json'),
    profilesDir: join(dataDir, 'profiles'),
    profilesMetadata: join(dataDir, 'profiles.json'),
    usagePath: join(dataDir, 'usage.json'),
    settingsPath: join(dataDir, 'settings.json'),
    coreDir: join(dataDir, 'core'),
    coreRuntimeConfig: join(dataDir, 'core', 'runtime.yaml'),
    coreState: join(dataDir, 'core', 'state.json'),
    coreLog: join(dataDir, 'core', 'mihomo.log'),
  };
}
