// A stand-in for the toolkit's MCP server, over stdio: echo answers with its arguments, refuse answers as the toolkit
// does when a tool fails, and crash ends the process.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'kit-fixture', version: '0' });
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
server.registerTool('echo', { inputSchema: { a: z.number().optional() } }, async (args) => text(args));
server.registerTool('refuse', { inputSchema: {} }, async () => ({ ...text({ error: 'no corpus' }), isError: true }));
server.registerTool('slow', { inputSchema: { ms: z.number() } }, async ({ ms }) => {
  await new Promise((done) => setTimeout(done, ms));
  return text({ done: true });
});
server.registerTool('env', { inputSchema: {} }, async () => text(Object.keys(process.env).sort()));
server.registerTool('pid', { inputSchema: {} }, async () => text(process.pid));
server.registerTool('crash', { inputSchema: {} }, async () => process.exit(1));
await server.connect(new StdioServerTransport());
