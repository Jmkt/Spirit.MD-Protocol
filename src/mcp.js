'use strict';

// Minimal Model Context Protocol server over stdio (newline-delimited JSON-RPC 2.0).
// No SDK: it exposes every spirit as a prompt (so "@atenea" shows up in Claude Desktop,
// Claude Code, Cursor and other MCP clients) and as a read-only resource.
// It never writes files and never runs anything a spirit says.

const readline = require('readline');
const { compile, chain, listAll, resolve, estimateTokens } = require('./spirit');

const SERVER_INFO = { name: 'spirit-md', version: require('../package.json').version };
const KNOWN_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];

function describe(entry) {
  const fm = entry.spirit.frontmatter || {};
  const id = entry.spirit.sections.find((s) => s.number === 1);
  const role = id ? (id.text.match(/^Role:\s*(.+)$/m) || [])[1] : null;
  const alias = Array.isArray(fm.alias) ? ` ${fm.alias.join(' ')}` : '';
  return `${role || fm.tag || 'Spirit'}${alias}`.trim();
}

function promptList(options) {
  return listAll(options).map((e) => ({
    name: e.name,
    title: `Spirit: ${e.name}`,
    description: describe(e),
    arguments: [
      { name: 'depth', description: 'L0, L1, L2, L3, L4, FAST or FULL (default: the spirit\'s own depth, else L0)', required: false },
      { name: 'task', description: 'What you want the spirit to work on', required: false },
      { name: 'chain', description: 'Name of a second spirit to overlay (§1-§3), like [CHAIN X]', required: false },
    ],
  }));
}

function getPrompt(params, options) {
  const name = params && params.name;
  const args = (params && params.arguments) || {};
  const entry = name && resolve(name, options);
  if (!entry) throw rpcError(-32602, `Unknown spirit: ${name}`);

  let text;
  if (args.chain) {
    const other = resolve(args.chain, options);
    if (!other) throw rpcError(-32602, `Unknown spirit to chain: ${args.chain}`);
    text = chain(entry.spirit, other.spirit);
  } else {
    try {
      text = compile(entry.spirit, { depth: args.depth });
    } catch (err) {
      throw rpcError(-32602, err.message);
    }
  }
  if (args.task) text += `\n---\nTask from the user: ${args.task}\n`;

  return {
    description: `${entry.name} (~${estimateTokens(text)} tokens)`,
    messages: [{ role: 'user', content: { type: 'text', text } }],
  };
}

function resourceList(options) {
  return listAll(options).map((e) => ({
    uri: `spirit://${e.name}`,
    name: e.name,
    description: describe(e),
    mimeType: 'text/markdown',
  }));
}

function readResource(params, options) {
  const m = String((params && params.uri) || '').match(/^spirit:\/\/([^/?#]+)/);
  const entry = m && resolve(decodeURIComponent(m[1]), options);
  if (!entry) throw rpcError(-32602, `Unknown resource: ${params && params.uri}`);
  const fs = require('fs');
  return { contents: [{ uri: `spirit://${entry.name}`, mimeType: 'text/markdown', text: fs.readFileSync(entry.file, 'utf8') }] };
}

function rpcError(code, message) {
  const err = new Error(message);
  err.rpcCode = code;
  return err;
}

function handle(msg, options = {}) {
  const { method, params } = msg;
  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      return {
        protocolVersion: KNOWN_PROTOCOLS.includes(asked) ? asked : '2025-06-18',
        capabilities: { prompts: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'Each prompt is a Spirit.MD persona. Pick one by name; pass depth (L0-L4) to load less or more of it.',
      };
    }
    case 'ping':
      return {};
    case 'prompts/list':
      return { prompts: promptList(options) };
    case 'prompts/get':
      return getPrompt(params, options);
    case 'resources/list':
      return { resources: resourceList(options) };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read':
      return readResource(params, options);
    default:
      throw rpcError(-32601, `Method not found: ${method}`);
  }
}

// Handles one raw line; returns the response object or null for notifications.
function handleLine(line, options = {}) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
  }
  const isRequest = msg && msg.id !== undefined && msg.id !== null;
  if (!msg || typeof msg.method !== 'string') {
    return isRequest ? { jsonrpc: '2.0', id: msg.id, error: { code: -32600, message: 'Invalid request' } } : null;
  }
  if (!isRequest) return null; // notifications (e.g. notifications/initialized) need no answer
  try {
    return { jsonrpc: '2.0', id: msg.id, result: handle(msg, options) };
  } catch (err) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: err.rpcCode || -32603, message: err.message } };
  }
}

function serve(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const rl = readline.createInterface({ input, terminal: false });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    const res = handleLine(line, options);
    if (res) output.write(JSON.stringify(res) + '\n');
  });
  return rl;
}

module.exports = { handle, handleLine, serve };
