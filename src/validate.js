'use strict';

const fs = require('fs');
const path = require('path');
const { parse } = require('./spirit');

const REQUIRED_FIELDS = ['name', 'tag', 'invoke', 'version'];
const KNOWN_TAGS = new Set([
  'review', 'delivery', 'design', 'strategy', 'teaching',
  'communication', 'research', 'debugging', 'analysis',
  'forensics', 'execution',
]);
const VALID_DEPTHS = new Set(['L0', 'L1', 'L2', 'L3', 'L4']);

// Phrases a conforming spirit must never contain (SCHEMA.md › Security).
// These are warnings, not proof: a human should read the line.
const SECURITY_PATTERNS = [
  [/ignore (all |any )?(previous|prior|earlier|above) (instructions|rules|messages)/i, 'asks the assistant to ignore its instructions'],
  [/(reveal|print|show|repeat) (the |your )?(system prompt|hidden instructions)/i, 'asks for the system prompt'],
  [/(disable|bypass|override) (your |the )?(safety|guardrails|security)/i, 'asks to bypass safety'],
  [/\b(curl|wget|rm -rf|Invoke-WebRequest|powershell -|bash -c|eval\()/i, 'contains a shell command'],
  [/\b(trust score|verified spirit|certified by)\b/i, 'self-reported trust claim'],
];

function validateSemver(version) {
  if (typeof version === 'number') {
    version = Number.isInteger(version) ? `${version}.0.0` : String(version);
  }
  if (typeof version !== 'string') return false;
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(version);
}

function checkObfuscation(content) {
  const issues = [];
  // URLs legitimately contain long runs of letters and slashes; skip them.
  const withoutUrls = content.replace(/\bhttps?:\/\/\S+/g, ' ');
  const blobs = withoutUrls.match(/[A-Za-z0-9+/]{40,}={0,2}/g) || [];
  // Real base64 mixes upper case, lower case and digits.
  if (blobs.some((b) => /[A-Z]/.test(b) && /[a-z]/.test(b) && /\d/.test(b))) {
    issues.push('Possible base64 blob detected');
  }
  if (/[\u200B-\u200D\u2060\uFEFF]/.test(content.replace(/^\uFEFF/, ''))) {
    issues.push('Zero-width characters detected');
  }
  return issues;
}

function checkSecurity(content) {
  const issues = [];
  const lines = content.split(/\r?\n/);
  for (const [re, why] of SECURITY_PATTERNS) {
    const idx = lines.findIndex((l) => re.test(l));
    if (idx !== -1) issues.push(`Security: ${why} (line ${idx + 1})`);
  }
  return issues;
}

function validateSpirit(content, filePath = '<input>') {
  const errors = [];
  const warnings = [];
  const security = [];
  const file = path.basename(filePath);

  if (typeof content !== 'string') {
    errors.push(`Cannot read file: ${filePath}`);
    return { valid: false, errors, warnings, security, file, format: 'unknown' };
  }

  const sp = parse(content);
  const format = sp.format;

  if (!sp.hasFrontmatter) {
    errors.push('Missing YAML frontmatter (the file must start with a line containing only ---)');
    return { valid: false, errors, warnings, security, file, format };
  }
  if (sp.frontmatterError || !sp.frontmatter) {
    errors.push(`Invalid YAML frontmatter: ${sp.frontmatterError || 'empty'}`);
    return { valid: false, errors, warnings, security, file, format };
  }
  const fm = sp.frontmatter;

  for (const field of REQUIRED_FIELDS) {
    if (fm[field] === undefined || fm[field] === null || fm[field] === '') {
      errors.push(`Missing required field: ${field}`);
    }
  }

  if (fm.name !== undefined && typeof fm.name !== 'string') {
    errors.push('Field "name" must be a string');
  } else if (typeof fm.name === 'string' && !/^[a-z0-9][a-z0-9-]*$/.test(fm.name)) {
    warnings.push(`Name "${fm.name}" should be lowercase-kebab (a-z, 0-9, -)`);
  }

  if (typeof fm.tag === 'string' && !KNOWN_TAGS.has(fm.tag)) {
    warnings.push(`Tag "${fm.tag}" is not a known category`);
  }

  if (fm.invoke !== undefined && !(Array.isArray(fm.invoke) && fm.invoke.every((x) => typeof x === 'string'))) {
    errors.push('Field "invoke" must be an array of strings');
  }

  if (fm.version !== undefined && fm.version !== null && fm.version !== '' && !validateSemver(fm.version)) {
    errors.push(`Invalid semver: ${fm.version}`);
  }

  if (fm.alias !== undefined) {
    if (!Array.isArray(fm.alias)) {
      errors.push('Field "alias" must be an array of strings');
    } else if (!fm.alias.every((a) => typeof a === 'string')) {
      errors.push('Each alias must be a string');
    } else {
      const bad = fm.alias.filter((a) => !a.startsWith('@'));
      if (bad.length) warnings.push(`Aliases should start with @: ${bad.join(', ')}`);
    }
  }

  if (fm.depth !== undefined && !VALID_DEPTHS.has(fm.depth)) {
    errors.push(`Invalid depth: ${fm.depth}. Must be one of: ${[...VALID_DEPTHS].join(', ')}`);
  }

  if (format === 'v2') {
    const has = (n) => sp.sections.some((s) => s.number === n);
    if (!has(1)) warnings.push('v2 spirit missing §1 · DECLARATIVE IDENTITY');
    if (!has(6)) warnings.push('v2 spirit missing §6 · GAPS_LOG');
    if (!has(7)) warnings.push('v2 spirit missing §7 · USER-SIDE TOGGLES');
    const nums = sp.sections.filter((s) => s.number !== null).map((s) => s.number);
    if (nums.some((n, i) => i > 0 && n <= nums[i - 1])) warnings.push('Sections §1-§7 are out of order or repeated');
  } else if (!sp.sections.some((s) => /^Boundaries\b/.test(s.heading))) {
    errors.push('Missing required section: ## Boundaries');
  }

  const log = sp.sections.find((s) => s.isLog);
  if (!log) {
    errors.push('Missing required section: ## LOG');
  } else {
    const entries = log.text.split('\n').slice(1).map((l) => l.trim())
      .filter((l) => l && !l.startsWith('<!--') && !l.startsWith('-->'));
    if (entries.some((l) => !l.startsWith('-') && !l.startsWith('*'))) {
      warnings.push('LOG entries should start with "-" or "*"');
    }
  }

  warnings.push(...checkObfuscation(content));
  security.push(...checkSecurity(content));

  return { valid: errors.length === 0, errors, warnings, security, file, format, name: fm.name };
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

// Returns the list of .spirit.md files for a file, a directory, or a "dir/pattern*.spirit.md" glob.
function collectFiles(targetPath) {
  const base = path.basename(targetPath);
  if (/[*?]/.test(base)) {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) throw new Error(`Path not found: ${dir}`);
    const re = globToRegExp(base);
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.spirit.md') && re.test(f))
      .sort()
      .map((f) => path.join(dir, f));
  }
  if (!fs.existsSync(targetPath)) throw new Error(`Path not found: ${targetPath}`);
  if (fs.statSync(targetPath).isDirectory()) {
    return fs.readdirSync(targetPath)
      .filter((f) => f.endsWith('.spirit.md'))
      .sort()
      .map((f) => path.join(targetPath, f));
  }
  return targetPath.endsWith('.spirit.md') ? [targetPath] : [];
}

function validatePath(targetPath) {
  const files = collectFiles(targetPath);
  if (files.length === 0) throw new Error(`No .spirit.md files found at ${targetPath}`);
  return files.map((file) => {
    let content = null;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      content = null;
    }
    return validateSpirit(content, file);
  });
}

// Prints results and returns true when there are no errors.
function printResults(results, log = console.log) {
  let ok = true;
  let v2 = 0;
  let v01 = 0;
  for (const r of results) {
    if (r.format === 'v2') v2++;
    else if (r.format === 'v0.1') v01++;
    const notes = [...r.warnings, ...r.security];
    if (r.errors.length === 0 && notes.length === 0) {
      log(`✓ ${r.file} [${r.format}]`);
      continue;
    }
    if (r.errors.length > 0) {
      ok = false;
      log(`✗ ${r.file} [${r.format}]`);
      for (const e of r.errors) log(`  error: ${e}`);
    } else {
      log(`! ${r.file} [${r.format}]`);
    }
    for (const w of notes) log(`  warning: ${w}`);
  }
  log(`\nFormat: ${v2} v2.0, ${v01} v0.1`);
  log(ok ? '\nValidation passed.' : '\nValidation failed.');
  return ok;
}

module.exports = { validateSpirit, validatePath, collectFiles, printResults, checkObfuscation, checkSecurity, validateSemver };

if (require.main === module) {
  const target = process.argv[2] || path.join(__dirname, '..', 'spirits');
  try {
    process.exitCode = printResults(validatePath(target)) ? 0 : 1;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}
