import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { parseUnique } from '../json.ts';
import { connect } from './chthonios.ts';
import { kitClient } from './kit.ts';
import { DEFAULT_LIMITS, limitsFor, resolveProfile, type Profile } from './provider.ts';
import { settingsFromEnv, taskServer, taskSettings } from './tasks.ts';
import { settings, triggered } from './triggered.ts';

async function start() {
  const {
    CHTHONIOS_AGENT_PROFILES,
    AGENT_SENDER_TOKEN,
    CHTHONIOS_AUTHORIZATION,
    CHTHONIOS_PUBLISHER_AUTHORIZATION,
    CHTHONIOS_MCP_CONFIG,
  } = process.env;
  const file = process.argv[2];
  if (!file || !CHTHONIOS_AGENT_PROFILES || !AGENT_SENDER_TOKEN)
    throw Error('Supply a settings file, CHTHONIOS_AGENT_PROFILES and AGENT_SENDER_TOKEN');
  const raw = z.record(z.string(), z.unknown()).parse(parseUnique(await readFile(file, 'utf8')));
  // Named tasks, or the earlier demonstration with one preconfigured ingest Event.
  const tasks = 'requests' in raw ? settingsFromEnv(taskSettings.parse(raw), process.env) : undefined;
  const config = tasks ?? settings.parse(raw);
  const profiles = parseUnique(await readFile(CHTHONIOS_AGENT_PROFILES, 'utf8')) as Record<string, Profile>;
  if (!profiles || !Object.hasOwn(profiles, config.profile)) throw Error('Missing model profile');
  const models = (profile: string, id: string) => {
    if (!Object.hasOwn(profiles, profile)) throw Error('Missing model profile');
    return resolveProfile(profiles[profile]!, process.env, id);
  };
  // Every profile's limits, read once, so a malformed limit stops the agent server at start.
  const limits = Object.fromEntries(Object.entries(profiles).map(([name, p]) => [name, limitsFor(name, p, process.env)]));
  const model = (id: string) => models(config.profile, id);
  model('preflight');
  const store = connect(config.base, CHTHONIOS_AUTHORIZATION);
  const publisher = config.publisher ? connect(config.publisher, CHTHONIOS_PUBLISHER_AUTHORIZATION) : store;
  // The toolkit's MCP server, run as a child process. It reads its profile, and so the Chthonios server, from the
  // file CHTHONIOS_MCP_CONFIG names.
  function toolkit() {
    if (!CHTHONIOS_MCP_CONFIG) throw Error('Supply CHTHONIOS_MCP_CONFIG for the kit');
    const cli = createRequire(import.meta.url).resolve('@chthonios/context-agents/bin/cli.js');
    const kit = kitClient(process.execPath, [cli, 'mcp'], {
      CHTHONIOS_MCP_CONFIG,
      HOME: process.env.HOME ?? '/tmp',
      ...(CHTHONIOS_AUTHORIZATION && { CHTHONIOS_AUTHORIZATION }),
    });
    return kit;
  }
  const kit = tasks ? toolkit() : undefined;
  const { app, ...started } = tasks
    ? { ...taskServer(tasks, AGENT_SENDER_TOKEN, store, publisher, models, kit!, (profile) => limits[profile] ?? DEFAULT_LIMITS), requests: tasks.requests }
    : await triggered(settings.parse(raw), AGENT_SENDER_TOKEN, store, publisher, model);
  if (kit) app.addHook('onClose', () => kit.close());
  const url = await app.listen({ host: process.env.AGENT_HOST || '127.0.0.1', port: config.port });
  console.log(JSON.stringify({ url, ...started }));
  const close = () => {
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
try {
  await start();
} catch (error) {
  const message =
    error instanceof Error &&
    /^(Missing or invalid (persona|skill) release|Missing or invalid provider credential|Missing model profile|Supply a settings file, CHTHONIOS_AGENT_PROFILES and AGENT_SENDER_TOKEN|Supply CHTHONIOS_MCP_CONFIG for the kit)$/.test(
      error.message
    )
      ? error.message
      : 'Check settings, service access, provider profile and listener port';
  console.error(message);
  process.exitCode = 1;
}
