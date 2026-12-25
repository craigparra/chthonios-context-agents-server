// Calls the toolkit's tools through its MCP server, which runs as a child process over stdio. The agent server holds no
// task logic: a route names a kit tool, and this is how the agent server calls it.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// The tool refused, or the call failed: the kit stopped, timed out or answered with something that isn't JSON.
export class ToolError extends Error {}

export interface Kit {
  // timeout is in milliseconds. Without it, a call may take 60 seconds.
  call(tool: string, args: Record<string, unknown>, signal: AbortSignal, timeout?: number): Promise<unknown>;
  close(): Promise<void>;
}

const TIMEOUT = 60_000;

// Settings the toolkit reads from its own environment, handed on by name when they are set. The agent server reads
// none of them.
const PASSED = ['FLOW_DELIVER_REMOTE', 'FLOW_DELIVER_SSH_KEY', 'FLOW_DELIVER_KNOWN_HOSTS', 'FLOW_DELIVER_AUTHOR_NAME',
  'FLOW_DELIVER_AUTHOR_EMAIL'];

// The whole environment of the toolkit's process, besides PATH: its configuration file, a home, the Chthonios
// server's authorization and the settings above. Nothing else of the agent server's environment reaches it.
export function kitEnv(env: NodeJS.ProcessEnv, config: string): Record<string, string> {
  const out: Record<string, string> = { CHTHONIOS_MCP_CONFIG: config, HOME: env.HOME || '/tmp' };
  for (const key of ['CHTHONIOS_AUTHORIZATION', ...PASSED]) if (env[key]) out[key] = env[key];
  return out;
}

export function kitClient(command: string, args: string[], env: Record<string, string>): Kit {
  let open: Promise<Client> | undefined;

  // Drops the client, so the next call starts a new child process.
  const drop = async (client?: Promise<Client>) => {
    if (!client || open !== client) return;
    open = undefined;
    await (await client.catch(() => undefined))?.close().catch(() => undefined);
  };

  const connect = () => {
    if (open) return open;
    const transport = new StdioClientTransport({ command, args, env: { PATH: process.env.PATH ?? '', ...env }, stderr: 'ignore' });
    const client = new Client({ name: 'chthonios-context-agents-server', version: '0' });
    const started: Promise<Client> = client.connect(transport).then(() => client);
    client.onclose = () => void drop(started);
    open = started;
    return started;
  };

  return {
    async call(tool, input, signal, timeout = TIMEOUT) {
      const using = connect();
      let result;
      try {
        const client = await using;
        result = await client.callTool({ name: tool, arguments: input }, undefined, { signal, timeout });
      } catch (e) {
        await drop(using);
        throw new ToolError(`${tool}: ${(e as Error).message}`);
      }
      const text = (result.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text;
      let value: unknown;
      try {
        value = JSON.parse(text ?? '');
      } catch {
        throw new ToolError(`${tool} answered with something that isn't JSON`);
      }
      if (result.isError) {
        const message = (value as { error?: unknown })?.error;
        throw new ToolError(typeof message === 'string' ? message : `${tool} failed`);
      }
      return value;
    },
    async close() {
      await drop(open);
    },
  };
}
