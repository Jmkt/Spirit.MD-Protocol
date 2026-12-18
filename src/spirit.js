'use strict';

// Spirit.MD core: parse a .spirit.md file, compile it to a depth level,
// chain two spirits, and find spirits on disk. No dependencies beyond js-yaml.

const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

// Which numbered sections each depth loads. §6 (GAPS_LOG) is spirit-internal
// and only loads at L4 / FULL. §7 (toggles) only makes sense in a full paste.
const DEPTHS = {
  L0: [1],
  L1: [1, 2],
  L2: [1, 2, 3],
  L3: [1, 2, 3, 4],
  L4: [1, 2, 3, 4, 5, 6],
  FAST: [1, 2],
  FULL: [1, 2, 3, 4, 5, 6, 7],
};

function estimateTokens(text) {
  // Rough rule of thumb (about 4 characters per token). Good enough to compare levels.
  return Math.ceil(String(text).length / 4);
}

function parse(content) {
  if (typeof content !== 'string') throw new TypeError('spirit content must be a string');
  const text = content.replace(/^\uFEFF/, '');
  const m = text.match(FRONTMATTER_RE);

  let frontmatter = null;
  let frontmatterError = null;
  let body = text;
  if (m) {
    body = text.slice(m[0].length);
    try {
      frontmatter = yaml.load(m[1], { schema: yaml.CORE_SCHEMA });
      if (frontmatter === null || typeof frontmatter !== 'object' || Array.isArray(frontmatter)) {
        frontmatterError = 'frontmatter is not a YAML mapping';
        frontmatter = null;
      }
    } catch (err) {
      frontmatterError = `invalid YAML: ${err.reason || err.message}`;
    }
  }

  // Split the body into the title block and "## " sections.
  const lines = body.split(/\r?\n/);
  const sections = [];
  const titleLines = [];
  let current = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(.*)$/);
    if (h) {
      const heading = h[1].trim();
      const num = heading.match(/^§(\d+)/);
      current = {
        heading,
        number: num ? Number(num[1]) : null,
        isLog: /^LOG\s*$/.test(heading),
        lines: [line],
      };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      titleLines.push(line);
    }
  }

  for (const s of sections) {
    // Drop trailing blank lines and the "---" rule that sits before ## LOG.
    while (s.lines.length > 1 && /^\s*(---)?\s*$/.test(s.lines[s.lines.length - 1])) s.lines.pop();
    s.text = s.lines.join('\n');
    delete s.lines;
  }

  const title = titleLines.join('\n').trim();
  const logSection = sections.find((s) => s.isLog) || null;
  const logEntries = logSection
    ? logSection.text.split('\n').slice(1).filter((l) => /^\s*[-*]\s+/.test(l))
    : [];

  return {
    frontmatter,
    frontmatterError,
    hasFrontmatter: Boolean(m),
    body,
    title,
    sections,
    logEntries,
    format: sections.some((s) => s.number !== null) ? 'v2' : 'v0.1',
  };
}

function normalizeDepth(depth) {
  if (!depth) return 'L0';
  const d = String(depth).trim().toUpperCase().replace(/^\[|\]$/g, '');
  if (!DEPTHS[d]) {
    throw new Error(`Unknown depth "${depth}". Use one of: ${Object.keys(DEPTHS).join(', ')}`);
  }
  return d;
}

function header(spirit, depth, extra) {
  const fm = spirit.frontmatter || {};
  const alias = Array.isArray(fm.alias) ? fm.alias.join(' ') : '';
  const parts = [`spirit: ${fm.name || 'unnamed'}`];
  if (fm.version !== undefined) parts.push(`v${fm.version}`);
  parts.push(`depth ${depth}`);
  if (alias) parts.push(alias);
  if (extra) parts.push(extra);
  return `<!-- ${parts.join(' · ')} -->`;
}

// Compile a spirit to the text an LLM should actually receive at a given depth.
// Options: depth (L0-L4, FAST, FULL), log (number of most recent LOG entries, default 5).
function compile(spirit, options = {}) {
  const sp = typeof spirit === 'string' ? parse(spirit) : spirit;
  const depth = normalizeDepth(options.depth || (sp.frontmatter && sp.frontmatter.depth));
  const logCount = options.log === undefined ? 5 : Math.max(0, Number(options.log) || 0);
  const out = [header(sp, depth)];

  if (sp.title) out.push(sp.title);

  if (sp.format === 'v2') {
    const wanted = new Set(DEPTHS[depth]);
    const loaded = sp.sections.filter((s) => s.number !== null && wanted.has(s.number));
    for (const s of loaded) out.push(s.text);
    const deepest = Math.max(...DEPTHS[depth].filter((n) => n <= 5));
    if (deepest < 5) {
      out.push(`<!-- Loaded up to §${deepest}. Deeper sections were not sent; ask the user to re-invoke at a deeper level if you need them. -->`);
    }
  } else {
    // v0.1 spirits have no levels: send every section except the LOG.
    for (const s of sp.sections) if (!s.isLog) out.push(s.text);
  }

  if (logCount > 0 && sp.logEntries.length > 0) {
    const recent = sp.logEntries.slice(-logCount);
    out.push(['## LOG (recent)', ...recent].join('\n'));
  }

  return out.join('\n\n') + '\n';
}

// [CHAIN X]: keep the base spirit's §1-§3 and overlay the second spirit's §1-§3.
function chain(baseInput, overlayInput, options = {}) {
  const base = typeof baseInput === 'string' ? parse(baseInput) : baseInput;
  const over = typeof overlayInput === 'string' ? parse(overlayInput) : overlayInput;
  const nameOf = (s) => (s.frontmatter && s.frontmatter.name) || 'unnamed';
  const pick = (s) => s.sections.filter((x) => x.number !== null && x.number <= 3).map((x) => x.text);
  const logCount = options.log === undefined ? 3 : Math.max(0, Number(options.log) || 0);

  const out = [
    `<!-- spirit chain: ${nameOf(base)} → ${nameOf(over)} · §1-§3 each -->`,
    `# SPIRIT CHAIN: ${nameOf(base)} → ${nameOf(over)}`,
    `Base: ${nameOf(base)}. Overlay: ${nameOf(over)}. Keep the base identity and voice; ` +
      `apply the overlay's heuristics to this task. Where they conflict, the overlay wins for this task only.`,
    `# BASE · ${nameOf(base)}`,
    ...pick(base),
    `# OVERLAY · ${nameOf(over)}`,
    ...pick(over),
  ];
  if (logCount > 0 && base.logEntries.length > 0) {
    out.push(['## LOG (recent, base)', ...base.logEntries.slice(-logCount)].join('\n'));
  }
  return out.join('\n\n') + '\n';
}

// Where spirits live, in priority order: SPIRIT_PATH, ./spirits, ~/.spirits, bundled examples.
function searchDirs(options = {}) {
  const dirs = [];
  const env = options.env || process.env;
  if (env.SPIRIT_PATH) {
    for (const p of env.SPIRIT_PATH.split(path.delimiter)) if (p) dirs.push({ dir: path.resolve(p), label: 'path' });
  }
  dirs.push({ dir: path.resolve(options.cwd || process.cwd(), 'spirits'), label: 'local' });
  dirs.push({ dir: globalDir(options), label: 'global' });
  dirs.push({ dir: path.join(__dirname, '..', 'spirits'), label: 'bundled' });
  const seen = new Set();
  return dirs.filter((d) => {
    const key = d.dir.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function globalDir(options = {}) {
  return path.join(options.home || os.homedir(), '.spirits');
}

function listAll(options = {}) {
  const found = [];
  const names = new Set();
  for (const { dir, label } of searchDirs(options)) {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of entries.filter((f) => f.endsWith('.spirit.md')).sort()) {
      const filePath = path.join(dir, file);
      let sp;
      try {
        sp = parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        continue;
      }
      const name = (sp.frontmatter && sp.frontmatter.name) || file.replace(/\.spirit\.md$/, '');
      if (names.has(name)) continue; // an earlier directory shadows this one
      names.add(name);
      found.push({ name, file: filePath, source: label, spirit: sp });
    }
  }
  return found;
}

// Resolve "atenea", "@estratega" or a path to a spirit file.
function resolve(nameOrPath, options = {}) {
  if (/\.spirit\.md$/.test(nameOrPath) && fs.existsSync(nameOrPath)) {
    const sp = parse(fs.readFileSync(nameOrPath, 'utf8'));
    return { name: (sp.frontmatter && sp.frontmatter.name) || path.basename(nameOrPath), file: path.resolve(nameOrPath), source: 'file', spirit: sp };
  }
  const wanted = String(nameOrPath).trim().toLowerCase();
  const all = listAll(options);
  const byName = all.find((s) => s.name.toLowerCase() === wanted.replace(/^@/, ''));
  if (byName) return byName;
  const at = wanted.startsWith('@') ? wanted : `@${wanted}`;
  const byAlias = all.find((s) => {
    const alias = s.spirit.frontmatter && s.spirit.frontmatter.alias;
    return Array.isArray(alias) && alias.some((a) => String(a).toLowerCase() === at);
  });
  return byAlias || null;
}

// Insert a line at the end of a section (chronological order), before the next "## " heading
// or the "---" rule that separates §7 from the LOG.
function appendToSection(content, headingRe, line) {
  const lines = content.split(/\r?\n/);
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const start = lines.findIndex((l) => headingRe.test(l));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i]) || /^---\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === '') insertAt--;
  lines.splice(insertAt, 0, line);
  return lines.join(eol);
}

module.exports = {
  DEPTHS,
  appendToSection,
  chain,
  compile,
  estimateTokens,
  globalDir,
  listAll,
  normalizeDepth,
  parse,
  resolve,
  searchDirs,
};
