#!/usr/bin/env node
// sensitive-check:ignore-file  (this file defines the very patterns it searches for)
/*
 * sensitive-check: a lint-style scan for client names, secrets, personal data,
 * local paths and leaky metadata before files leave the machine
 * (git push, deploy, publish, share).
 *
 * Zero dependencies. Node >= 18. Run with --help for usage.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VERSION = '1.0.0';
const SELF = fileURLToPath(import.meta.url);
const RANK = { error: 3, warn: 2, info: 1 };
const LOCAL_CONFIG = 'sensitive-check.local.json';
const SHARED_CONFIG = 'sensitive-check.json';
const VENDOR_PATH = '.claude/tools/sensitive-check.mjs';
const ALWAYS_SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.cache',
  '.turbo', '.parcel-cache', '.idea', '.vs', '.gradle', '.pnpm-store', '.yarn',
]);

const HELP = `sensitive-check ${VERSION}: lint for client names, secrets, personal data and leaky metadata

Usage
  node sensitive-check.mjs [path ...] [options]     scan (default: current folder)
  node sensitive-check.mjs init [path] [--npm] [--hook]

Scope (what gets scanned)
  default        inside a git repo: every file git would publish (tracked + untracked, not ignored)
                 outside a repo:   every file under the path
  --all          every file under the path, ignoring .gitignore (use for build output, e.g. dist/)
  --staged       only what is staged for the next commit (pre-commit use)
  --history      also scan all git history: commit messages, authors, added lines

Output
  --report[=FILE]  write a markdown report (default .claude/reports/sensitive-check-<time>.md)
  --json           machine-readable output on stdout
  --reveal         show matched private terms unmasked (secrets are always masked)
  -q, --quiet      hide info-level findings
  --strict         warnings also fail (exit 1)
  --config FILE    load an extra config file

init
  creates .claude/${LOCAL_CONFIG} (your private term list) and gitignores it with the reports
  --npm   also vendors this script to ${VENDOR_PATH} and adds "check:sensitive" (and "check" if free) to package.json
  --hook  also installs a git pre-push hook that runs the scan

Config (merged in this order; arrays are combined)
  ~/.claude/${SHARED_CONFIG}, ~/.claude/${LOCAL_CONFIG}        terms for every project
  <each parent folder>/.claude/${SHARED_CONFIG} | ${LOCAL_CONFIG}
  --config FILE, env SENSITIVE_CHECK_TERMS (comma or newline separated)

Suppress
  a line containing  sensitive-check:ignore       skips that line
  sensitive-check:ignore-file in the first 10 lines skips the file (both are counted in the summary)

Exit codes: 0 pass, 1 findings at error level (or warn with --strict), 2 usage/config error`;

// ---------------------------------------------------------------- utils
function die(msg) { process.stderr.write(`sensitive-check: ${msg}\n`); process.exit(2); }

function git(args, cwd, { buffer = false } = {}) {
  try {
    return execFileSync('git', args, {
      cwd, encoding: buffer ? undefined : 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30,
    });
  } catch { return null; }
}

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;
const SEPARATORS = /[\s\-_.・·\/\\'’"“”()（）［］\[\]]+/g;
const norm = (s) => s.normalize('NFKC').replace(ZERO_WIDTH, '').toLowerCase();
const compact = (s) => norm(s).replace(SEPARATORS, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const toPosix = (p) => p.split(path.sep).join('/');

function globToRegex(glob) {
  let g = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  const anchored = g.includes('/') && !g.startsWith('**/') && !g.endsWith('/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += escapeRe(c);
  }
  if (g.endsWith('/')) re += '.*';
  return new RegExp((anchored ? '^' : '(^|/)') + re + '$', 'i');
}

const maskTerm = (s) => [...s].map((ch, i) => (i === 0 || /[\s\-_.]/.test(ch) ? ch : '•')).join('');
const maskSecret = (s) => `${s.slice(0, 4)}…[${s.length} chars]`;

function window(line, start, len, replacement) {
  const s = Math.max(0, start - 40);
  const e = Math.min(line.length, start + len + 60);
  const mid = replacement ?? line.slice(start, start + len);
  const text = (line.slice(s, start) + mid + line.slice(start + len, e)).replace(/\s+/g, ' ').trim();
  return (s > 0 ? '…' : '') + text + (e < line.length ? '…' : '');
}

// ---------------------------------------------------------------- rules
const FILE_EXT_TLD = /^(png|jpe?g|gif|svg|webp|avif|ico|m?js|cjs|tsx?|jsx|css|scss|json|glb|gltf|bin|html?|md|txt|py|map|wasm|woff2?|ttf|otf|mp4|webm|mov|lock|ya?ml|toml|xml|pdf|vue|svelte)$/i;
const PLACEHOLDER = /^(x{3,}|\*{3,}|\.{3,}|<[^>]*>|\$\{.*\}|\{\{.*\}\}|%[A-Z_]+%|your[-_ ]?.*|changeme|change[-_]me|example.*|dummy.*|sample.*|test.*|placeholder.*|redacted|null|undefined|none|true|false|(process\.env|import\.meta\.env|os\.environ)\b.*)$/i;
const JP_SAMA_NOT_CLIENT = '仕同模多異一有両今上王神紋文外';

const RULES = [
  // secrets: always error, always masked
  { id: 'secret-private-key', sev: 'error', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g, msg: 'Private key block' },
  { id: 'secret-aws-key', sev: 'error', secret: true, re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, msg: 'AWS access key id' },
  { id: 'secret-github-token', sev: 'error', secret: true, re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g, msg: 'GitHub token' },
  { id: 'secret-gitlab-token', sev: 'error', secret: true, re: /\bglpat-[A-Za-z0-9_\-]{20,}\b/g, msg: 'GitLab token' },
  { id: 'secret-slack', sev: 'error', secret: true, re: /\bxox[abposr]-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9\/]{20,}/g, msg: 'Slack token or webhook' },
  { id: 'secret-google-api-key', sev: 'error', secret: true, re: /\bAIza[0-9A-Za-z_\-]{35}\b/g, msg: 'Google API key' },
  { id: 'secret-stripe-key', sev: 'error', secret: true, re: /\b[rs]k_live_[0-9A-Za-z]{20,}\b/g, msg: 'Stripe live key' },
  { id: 'secret-anthropic-key', sev: 'error', secret: true, re: /\bsk-ant-[A-Za-z0-9_\-]{20,}/g, msg: 'Anthropic API key' },
  { id: 'secret-openai-key', sev: 'error', secret: true, re: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_\-]{32,}/g, msg: 'OpenAI-style API key' },
  { id: 'secret-npm-token', sev: 'error', secret: true, re: /\bnpm_[A-Za-z0-9]{36}\b|_authToken\s*=\s*[^\s$]{8,}/g, msg: 'npm auth token' },
  { id: 'secret-vercel-token', sev: 'error', secret: true, re: /\bvercel_[A-Za-z0-9_\-]{20,}|\bVERCEL_TOKEN\s*[:=]\s*["']?[A-Za-z0-9]{20,}/g, msg: 'Vercel token' },
  { id: 'secret-jwt', sev: 'error', secret: true, re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, msg: 'JSON Web Token' },
  {
    id: 'secret-url-credentials', sev: 'error', secret: true,
    re: /\b[a-z][a-z0-9+.\-]*:\/\/[^\s:@\/"'<>]+:[^\s@\/"'<>]+@[^\s"'<>]+/gi, msg: 'Credentials embedded in a URL',
    filter: (m) => !/:\/\/[^:\s]+:(\*+|x+|pass(word)?|<[^>]*>|\$\{[^}]*\}|\$[A-Z_]+)@/i.test(m[0]),
  },
  {
    id: 'secret-assignment', sev: 'warn', secret: true,
    re: /\b(?:api[_-]?key|apikey|secret(?:[_-]?key)?|client[_-]?secret|access[_-]?token|auth[_-]?token|refresh[_-]?token|token|passw(?:or)?d|pwd)\b["']?\s*[:=]\s*["']([^"'\s]{8,})["']/gi,
    msg: 'Hard-coded credential-like value',
    filter: (m) => !PLACEHOLDER.test(m[1]) && !/^[a-z]+([._-][a-z]+)+$/i.test(m[1]),
  },
  // personal data
  {
    id: 'pii-email', sev: 'warn', re: /[A-Za-z0-9._%+\-]+@((?:[A-Za-z0-9\-]+\.)+)([A-Za-z]{2,})\b/g, msg: 'Email address',
    filter: (m) => !FILE_EXT_TLD.test(m[2]),
  },
  {
    id: 'pii-phone', sev: 'warn',
    re: /(?<![\w+\-.\/:])(?:\+\d{1,3}[ \-]?\(?\d{1,4}\)?|\(0\d{1,4}\)|0\d{1,4})[ \-]\d{1,4}[ \-]\d{3,4}(?![\w\-.\/:])/g,
    msg: 'Phone number',
  },
  // local machine layout
  {
    id: 'path-user-home', sev: 'warn',
    re: /\b[A-Za-z]:[\\\/]+(?:Users|Documents and Settings)[\\\/]+[^\\\/\s"'<>|:]+|(?<![\w.~])\/(?:Users|home)\/(?!runner\b|user\b|node\b|ubuntu\b|vscode\b|codespace\b|circleci\b|travis\b)[A-Za-z0-9._\-]+/g,
    msg: 'Absolute home path (reveals a user name)',
  },
  {
    id: 'path-absolute-windows', sev: 'warn',
    re: /(?<![A-Za-z0-9])[A-Za-z]:\\{1,2}(?!(?:Users|Documents and Settings|Windows|Program Files(?: \(x86\))?|ProgramData)\\)[^\s"'<>|*?\\]+(?:\\{1,2}[^\s"'<>|*?\\]+)*/g,
    msg: 'Absolute Windows path (reveals local folder layout)',
  },
  // network
  {
    id: 'net-private-ip', sev: 'info',
    re: /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d.])/g,
    msg: 'Private IP address (internal network layout)',
  },
  {
    id: 'net-internal-host', sev: 'info', re: /\b[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.(?:internal|intranet|corp|lan)\b/gi,
    msg: 'Internal hostname',
  },
  // organisations (may be a client)
  {
    id: 'company-jp', sev: 'warn', re: /株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|㈱|㈲|\(株\)|（株）/g,
    msg: 'Japanese company designation: confirm it is not a client name',
  },
  {
    id: 'honorific-jp', sev: 'warn',
    re: new RegExp(`[\\p{sc=Han}\\p{sc=Katakana}ーA-Za-z]{2,}(?<![${JP_SAMA_NOT_CLIENT}])(?:様|御中)(?![式子相々])`, 'gu'),
    msg: 'Japanese honorific (〜様 / 御中) usually follows a client or person name',
  },
  {
    id: 'company-generic', sev: 'info',
    re: /\b(?:Co\.,?\s?Ltd\.?|Ltd\.|Inc\.|LLC|GmbH|Pty\.? Ltd|K\.K\.|JSC|Corp\.)(?=\W|$)|C[ôÔ]NG\s+TY|Công\s+ty/g,
    msg: 'Company designation: confirm it is not a client name',
  },
];

const FILE_RULES = [
  {
    id: 'file-env', sev: 'error', msg: 'Environment file: usually holds secrets',
    test: (b) => /^\.env(\..+)?$/i.test(b) && !/\.(example|sample|template|dist|defaults?)$/i.test(b),
  },
  {
    id: 'file-private-key', sev: 'error', msg: 'Key or certificate store',
    test: (b) => /\.(pem|key|p12|pfx|jks|keystore|ppk)$/i.test(b) || /^id_(rsa|dsa|ecdsa|ed25519)$/i.test(b),
  },
  {
    id: 'file-credentials', sev: 'error', msg: 'Credentials file',
    test: (b) => /^(credentials|secrets?|service[-_]?account.*|client_secret.*)\.(json|ya?ml|txt|ini|toml)$/i.test(b)
      || /^\.(netrc|pgpass|htpasswd|git-credentials)$/i.test(b) || /\.kdbx$/i.test(b),
  },
  { id: 'file-registry-config', sev: 'warn', msg: 'Package registry config: make sure it holds no auth token', test: (b) => /^\.(npmrc|pypirc|yarnrc\.yml)$/i.test(b) },
  {
    id: 'file-deploy-ids', sev: 'warn', msg: 'Deployment project/org ids (Vercel, Netlify, Firebase)',
    test: (b, rel) => /(^|\/)\.vercel\//.test(rel) || /(^|\/)\.netlify\//.test(rel) || b === '.firebaserc',
  },
  {
    id: 'file-document', sev: 'info', msg: 'Office/PDF/mail document in scope: review its content and metadata (author, company)',
    test: (b) => /\.(pdf|docx?|xlsx?|pptx?|numbers|pages|odt|ods|odp|rtf|eml|msg)$/i.test(b),
  },
  {
    id: 'file-raw-survey-data', sev: 'info', msg: 'Raw survey/CAD/BIM data in scope: may carry site coordinates and project metadata',
    test: (b) => /\.(laz|las|e57|pts|ptx|ply|pcd|rcp|rcs|fls|dwg|dxf|rvt|ifc|nwd|skp|3dm)$/i.test(b),
  },
];

// ---------------------------------------------------------------- config
function readJson(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; die(`cannot read ${file}: ${e.message}`); }
  try { return JSON.parse(raw.replace(/^﻿/, '')); } catch (e) { die(`invalid JSON in ${file}: ${e.message}`); }
}

function loadConfig(root, extra) {
  const home = os.homedir();
  const candidates = [path.join(home, '.claude', SHARED_CONFIG), path.join(home, '.claude', LOCAL_CONFIG)];
  const chain = [];
  for (let d = root; ; ) { chain.unshift(d); const p = path.dirname(d); if (p === d) break; d = p; }
  for (const d of chain) candidates.push(path.join(d, '.claude', SHARED_CONFIG), path.join(d, '.claude', LOCAL_CONFIG));
  for (const f of extra) candidates.push(path.resolve(f));

  const cfg = { terms: [], patterns: [], allow: [], ignorePaths: [], disableRules: [], maxFileMB: 50 };
  const sources = [];
  const seen = new Set();
  for (const f of candidates) {
    const key = path.resolve(f);
    if (seen.has(key)) continue;
    seen.add(key);
    const j = readJson(f);
    if (!j) continue;
    sources.push({ file: f, terms: Array.isArray(j.terms) ? j.terms.length : 0 });
    for (const k of ['terms', 'patterns', 'allow', 'ignorePaths', 'disableRules']) if (Array.isArray(j[k])) cfg[k].push(...j[k]);
    if (typeof j.maxFileMB === 'number' && j.maxFileMB > 0) cfg.maxFileMB = j.maxFileMB;
  }
  const env = process.env.SENSITIVE_CHECK_TERMS;
  if (env) {
    const list = env.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean);
    cfg.terms.push(...list);
    sources.push({ file: '$SENSITIVE_CHECK_TERMS', terms: list.length });
  }
  return { cfg, sources };
}

function compileTerms(list) {
  const byKey = new Map();
  for (const t of list) {
    const o = typeof t === 'string' ? { value: t } : t;
    if (!o || typeof o.value !== 'string' || !o.value.trim()) continue;
    const value = o.value.trim();
    const c = compact(value);
    if (c.length < 2 || byKey.has(c)) continue;
    const short = /^[a-z0-9]+$/.test(c) && c.length <= 3;
    byKey.set(c, {
      value, c, n: norm(value), lower: value.toLowerCase(), short,
      label: o.label || 'Private term', severity: RANK[o.severity] ? o.severity : 'error',
      wordRe: short ? new RegExp(`(?<![a-z0-9])${escapeRe(norm(value))}(?![a-z0-9])`) : null,
      // finds the term in original text with any separators between its characters (e.g. foo-bar, FOO BAR, FOOBAR)
      flexRe: new RegExp([...c].map(escapeRe).join('[\\s\\-_.・·]*'), 'giu'),
    });
  }
  return [...byKey.values()].sort((a, b) => b.c.length - a.c.length);
}

function compilePatterns(list) {
  return list.map((p, i) => {
    if (!p || typeof p.regex !== 'string') die(`patterns[${i}] needs a "regex" string`);
    let re;
    try { re = new RegExp(p.regex, [...new Set(((p.flags || '') + 'gu').split(''))].join('')); } catch (e) { die(`patterns[${i}] (${p.id || p.regex}): ${e.message}`); }
    return { id: p.id || `custom-${i + 1}`, sev: RANK[p.severity] ? p.severity : 'error', re, msg: p.message || 'Custom pattern', secret: !!p.secret };
  });
}

// ---------------------------------------------------------------- scan context
class Ctx {
  constructor(opts, cfg) {
    this.o = opts;
    this.cfg = cfg;
    this.terms = compileTerms(cfg.terms);
    const disabled = new Set(cfg.disableRules);
    this.rules = [...RULES, ...compilePatterns(cfg.patterns)].filter((r) => !disabled.has(r.id));
    this.fileRules = FILE_RULES.filter((r) => !disabled.has(r.id));
    this.allow = cfg.allow.filter((a) => typeof a === 'string' && a.trim()).map(norm);
    this.ignore = cfg.ignorePaths.filter((g) => typeof g === 'string' && g).map(globToRegex);
    this.maxBytes = cfg.maxFileMB * 1024 * 1024;
    this.findings = [];
    this.keys = new Set();
    this.skipped = [];
    this.ignoredFiles = [];
    this.notes = [];
    this.suppressedLines = 0;
    this.filesScanned = 0;
  }

  add(f) {
    const key = `${f.file}|${f.line}|${f.col}|${f.rule}|${f.message}`;
    if (this.keys.has(key)) return;
    this.keys.add(key);
    if (f.excerpt && !this.o.reveal) f.excerpt = this.maskTerms(f.excerpt);
    if (!this.o.reveal) f.message = this.maskTerms(f.message);
    this.findings.push(f);
  }

  maskTerms(text) {
    for (const t of this.terms) { t.flexRe.lastIndex = 0; text = text.replace(t.flexRe, (m) => maskTerm(m)); }
    return text;
  }

  show(value) { return this.o.reveal ? value : maskTerm(value); }

  allowed(match, line) {
    if (!this.allow.length) return false;
    const nm = norm(match);
    const nl = norm(line);
    return this.allow.some((a) => nm.includes(a) || (a.includes(nm) && nl.includes(a)));
  }

  termsIn(file, ln, line) {
    if (!this.terms.length) return;
    const nl = norm(line);
    let cl = null;
    const taken = []; // ranges already reported on this line (longer terms first)
    for (const t of this.terms) {
      let hit = -1;
      let exact = true;
      if (t.short) { const m = t.wordRe.exec(nl); if (m) hit = m.index; }
      else {
        hit = nl.indexOf(t.n);
        if (hit < 0) { cl ??= compact(line); if (cl.includes(t.c)) { hit = 0; exact = false; } }
      }
      if (hit < 0 || this.allowed(t.n, line)) continue;
      t.flexRe.lastIndex = 0;
      const m = t.short ? null : t.flexRe.exec(line);
      const located = !!m || exact;
      const start = m ? m.index : hit;
      const len = m ? m[0].length : t.value.length;
      if (taken.some(([a, b]) => start >= a && start + len <= b)) continue;
      taken.push([start, start + len]);
      this.add({
        file, line: ln, col: start + 1, severity: t.severity, rule: 'term',
        message: `${t.label}: "${this.show(t.value)}"${m && m[0] !== t.value ? ' (variant spelling)' : exact ? '' : ' (variant spelling)'}`,
        excerpt: located || this.o.reveal ? window(line, start, len, this.o.reveal ? undefined : maskTerm(line.slice(start, start + len))) : '(variant spelling: run with --reveal to see the line)',
      });
    }
  }

  rulesIn(file, ln, line, rules = this.rules) {
    for (const r of rules) {
      r.re.lastIndex = 0;
      let m;
      let n = 0;
      while ((m = r.re.exec(line))) {
        if (!m[0].length) { r.re.lastIndex++; continue; }
        if (r.filter && !r.filter(m, line)) continue;
        if (this.allowed(m[0], line)) continue;
        this.add({
          file, line: ln, col: m.index + 1, severity: r.sev, rule: r.id, message: r.msg,
          excerpt: window(line, m.index, m[0].length, r.secret ? (m[1] ? m[0].replace(m[1], maskSecret(m[1])) : maskSecret(m[0])) : undefined),
        });
        if (++n >= 20) break;
      }
    }
  }

  scanText(file, text) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      if (/sensitive-check:\s?ignore(?!-file)/.test(line)) { this.suppressedLines++; continue; }
      this.termsIn(file, i + 1, line);
      this.rulesIn(file, i + 1, line);
    }
  }
}

// ---------------------------------------------------------------- binary content
function exifCheck(ctx, rel, buf) {
  const head = buf.subarray(0, Math.min(buf.length, 1 << 17));
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const i = head.indexOf('Exif\0\0', 0, 'latin1');
  if (isJpeg && i >= 2) {
    const segLen = buf.readUInt16BE(i - 2);
    const tiff = buf.subarray(i + 6, Math.min(buf.length, i - 2 + segLen));
    const tag = tiff[0] === 0x49 ? Buffer.from([0x25, 0x88]) : Buffer.from([0x88, 0x25]);
    const gps = tiff.indexOf(tag) >= 0;
    ctx.add({
      file: rel, line: 0, col: 0, severity: gps ? 'warn' : 'info', rule: gps ? 'image-gps' : 'image-exif',
      message: gps ? 'JPEG EXIF appears to contain GPS location: strip metadata before publishing'
        : 'JPEG has EXIF metadata (camera, dates, possibly owner): consider stripping it',
    });
  } else if ((head.indexOf('eXIf', 0, 'latin1') >= 0 && head.toString('latin1', 1, 4) === 'PNG')
    || (head.toString('latin1', 0, 4) === 'RIFF' && head.indexOf('EXIF', 0, 'latin1') >= 0)) {
    ctx.add({ file: rel, line: 0, col: 0, severity: 'info', rule: 'image-exif', message: 'Image has an EXIF chunk: consider stripping metadata' });
  }
}

function scanZip(ctx, rel, buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) { ctx.notes.push(`${rel}: zip archive without a readable directory, not inspected`); return; }
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let inspected = 0;
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const loff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    ctx.termsIn(`${rel}!`, 0, name);
    if (!/\.(xml|rels|txt|json|csv|md|html?|svg)$/i.test(name) || usize > 20 * 2 ** 20 || loff + 30 > buf.length) continue;
    const start = loff + 30 + buf.readUInt16LE(loff + 26) + buf.readUInt16LE(loff + 28);
    const data = buf.subarray(start, start + csize);
    let out = null;
    try { out = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : null; } catch { out = null; }
    if (!out) continue;
    inspected++;
    const xml = out.toString('utf8');
    if (/^docProps\/(core|app)\.xml$/.test(name)) {
      const re = /<(dc:creator|cp:lastModifiedBy|Company|Manager)>([^<]+)</g;
      let m;
      while ((m = re.exec(xml))) {
        ctx.add({ file: `${rel}!${name}`, line: 0, col: 0, severity: 'warn', rule: 'doc-metadata', message: `Document metadata ${m[1]} = "${m[2].trim()}"` });
      }
    }
    ctx.scanText(`${rel}!${name}`, xml.replace(/<[^>]+>/g, ' '));
  }
  if (!inspected) ctx.notes.push(`${rel}: archive has no text parts that could be inspected`);
}

function scanBinary(ctx, rel, buf) {
  if (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) { scanZip(ctx, rel, buf); return; }
  exifCheck(ctx, rel, buf);
  const views = [
    ['latin1', 1, () => buf.toString('latin1')],
    ['utf8', 1, () => buf.toString('utf8')],
    ['utf16le', 2, () => buf.toString('utf16le')],
    ['utf16le', 2, () => buf.subarray(1).toString('utf16le')],
    ['utf16be', 2, () => Buffer.from(buf.subarray(0, buf.length & ~1)).swap16().toString('utf16le')],
  ];
  const found = new Set();
  const secretRules = ctx.rules.filter((r) => r.sev === 'error' && r.id.startsWith('secret-'));
  for (const [enc, width, make] of views) {
    if (found.size === ctx.terms.length && enc !== 'latin1') break;
    let s = make();
    if (enc === 'latin1') {
      for (const r of secretRules) {
        r.re.lastIndex = 0;
        const m = r.re.exec(s);
        if (m && !ctx.allowed(m[0], m[0])) {
          ctx.add({ file: rel, line: 0, col: 0, severity: r.sev, rule: r.id, message: `${r.msg} inside binary (byte ~${m.index})`, excerpt: maskSecret(m[0]) });
        }
      }
    }
    if (ctx.terms.length) {
      s = s.toLowerCase();
      for (const t of ctx.terms) {
        if (found.has(t.c)) continue;
        const k = s.indexOf(t.lower);
        if (k < 0 || ctx.allowed(t.n, t.n)) continue;
        found.add(t.c);
        ctx.add({
          file: rel, line: 0, col: 0, severity: t.severity, rule: 'term-in-binary',
          message: `${t.label}: "${ctx.show(t.value)}" inside binary data (${enc}, byte ~${k * width})`,
        });
      }
    }
    s = null;
  }
}

// ---------------------------------------------------------------- files
const IS_LOCAL_CONFIG = /(^|\/)\.claude\/sensitive-check\.local\.json$/i;
const IS_SHARED_CONFIG = /(^|\/)\.claude\/sensitive-check\.json$/i;
const IS_REPORT = /(^|\/)\.claude\/reports\//i;

function scanFile(ctx, entry, scope) {
  const { abs, rel } = entry;
  const base = rel.split('/').pop();
  const published = scope !== 'all';

  if (IS_LOCAL_CONFIG.test(rel) || IS_REPORT.test(rel)) {
    if (published) {
      ctx.add({
        file: rel, line: 0, col: 0, severity: 'error', rule: 'private-file-published',
        message: 'Private term list or scan report would be published: add it to .gitignore (run init)',
      });
    }
    return;
  }
  if (IS_SHARED_CONFIG.test(rel)) {
    const j = readJson(abs);
    if (published && j && Array.isArray(j.terms) && j.terms.length) {
      ctx.add({
        file: rel, line: 0, col: 0, severity: 'error', rule: 'private-file-published',
        message: `Shared config lists ${j.terms.length} private term(s): move them to .claude/${LOCAL_CONFIG}`,
      });
    }
    return;
  }

  for (const r of ctx.fileRules) {
    if (r.test(base, rel)) ctx.add({ file: rel, line: 0, col: 0, severity: r.sev, rule: r.id, message: r.msg });
  }
  ctx.termsIn(rel, 0, rel);

  let size;
  try { size = entry.buf ? entry.buf.length : fs.statSync(abs).size; } catch { return; }
  if (size > ctx.maxBytes) { ctx.skipped.push({ file: rel, reason: `larger than ${ctx.cfg.maxFileMB} MB` }); return; }
  let buf;
  try { buf = entry.buf ?? fs.readFileSync(abs); } catch (e) { ctx.skipped.push({ file: rel, reason: e.code || 'unreadable' }); return; }
  ctx.filesScanned++;
  if (buf.subarray(0, 8000).includes(0)) { scanBinary(ctx, rel, buf); return; }
  const text = buf.toString('utf8');
  if (/sensitive-check:\s?ignore-file/.test(text.split(/\r?\n/, 10).join('\n'))) { ctx.ignoredFiles.push(rel); return; }
  ctx.scanText(rel, text);
}

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) { if (!ALWAYS_SKIP_DIRS.has(e.name)) walk(abs, out); }
    else if (e.isFile()) out.push(abs);
  }
}

function collect(o) {
  const targets = (o.paths.length ? o.paths : ['.']).map((p) => path.resolve(p));
  for (const t of targets) if (!fs.existsSync(t)) die(`no such file or folder: ${t}`);
  const firstDir = fs.statSync(targets[0]).isDirectory() ? targets[0] : path.dirname(targets[0]);
  const top = git(['rev-parse', '--show-toplevel'], firstDir);
  const gitRoot = top ? path.resolve(top.trim()) : null;
  const files = [];
  let scope;
  let root;

  if (o.staged) {
    if (!gitRoot) die('--staged needs a git repository');
    root = gitRoot;
    scope = 'staged';
    const out = git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], gitRoot) || '';
    for (const r of out.split('\0').filter(Boolean)) {
      const buf = git(['show', `:${r}`], gitRoot, { buffer: true });
      if (buf) files.push({ abs: path.join(gitRoot, r), rel: r, buf });
    }
  } else if (gitRoot && !o.all) {
    root = gitRoot;
    scope = 'git';
    for (const t of targets) {
      const out = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', toPosix(path.relative(gitRoot, t)) || '.'], gitRoot) || '';
      for (const r of out.split('\0').filter(Boolean)) {
        const abs = path.join(gitRoot, r);
        try { if (fs.statSync(abs).isFile()) files.push({ abs, rel: r }); } catch { /* deleted in working tree */ }
      }
    }
    if (!files.length) {
      scope = 'all';
      root = firstDir;
      process.stderr.write('sensitive-check: git lists no files here (ignored folder?), scanning every file instead\n');
    }
  } else {
    scope = 'all';
    root = targets.length === 1 ? firstDir : (gitRoot || process.cwd());
  }

  if (scope === 'all') {
    const list = [];
    for (const t of targets) { if (fs.statSync(t).isDirectory()) walk(t, list); else list.push(t); }
    for (const abs of list) files.push({ abs, rel: toPosix(path.relative(root, abs)) || path.basename(abs) });
  }

  const seen = new Set();
  return { root, gitRoot, scope, files: files.filter((f) => !seen.has(f.abs) && seen.add(f.abs)) };
}

// ---------------------------------------------------------------- git history
async function scanHistory(ctx, gitRoot) {
  const log = git(['log', '--all', '--format=%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e'], gitRoot);
  if (log == null) { ctx.notes.push('history: git log failed'); return; }
  const secretRules = ctx.rules.filter((r) => r.id.startsWith('secret-'));
  for (const rec of log.split('\x1e')) {
    const [hash, author, committer, body] = rec.replace(/^\s+/, '').split('\x1f');
    if (!hash) continue;
    const where = `git:${hash.slice(0, 8)}`;
    ctx.termsIn(`${where} (author)`, 0, author || '');
    ctx.termsIn(`${where} (committer)`, 0, committer || '');
    (body || '').split('\n').forEach((l, i) => { if (l) { ctx.termsIn(`${where} (message)`, i + 1, l); ctx.rulesIn(`${where} (message)`, i + 1, l, secretRules); } });
  }

  await new Promise((resolve) => {
    const p = spawn('git', ['log', '--all', '-p', '--no-color', '--no-ext-diff', '--unified=0', '--format=%x00%H'], { cwd: gitRoot });
    const rl = readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
    let commit = '';
    let file = '';
    const firstSeen = new Set();
    const skipFiles = new Set(ctx.ignoredFiles);
    rl.on('line', (line) => {
      if (line.startsWith('\0')) { commit = line.slice(1, 9); return; }
      if (line.startsWith('+++ ')) { file = line.slice(4).replace(/^b\//, ''); return; }
      if (line[0] !== '+' || IS_LOCAL_CONFIG.test(file) || IS_REPORT.test(file) || skipFiles.has(file)) return;
      const body = line.slice(1);
      if (/sensitive-check:\s?ignore/.test(body)) return;
      const before = ctx.findings.length;
      const where = `git:${commit}:${file}`;
      ctx.termsIn(where, 0, body);
      ctx.rulesIn(where, 0, body, secretRules);
      // keep one finding per (rule, file) across history to stay readable
      for (let i = ctx.findings.length - 1; i >= before; i--) {
        const f = ctx.findings[i];
        const k = `${f.rule}|${file}|${f.message}`;
        if (firstSeen.has(k)) ctx.findings.splice(i, 1); else firstSeen.add(k);
      }
    });
    p.on('error', () => { ctx.notes.push('history: could not run git'); resolve(); });
    p.on('close', resolve);
  });
}

// ---------------------------------------------------------------- output
function counts(findings) {
  const c = { error: 0, warn: 0, info: 0 };
  for (const f of findings) c[f.severity]++;
  return c;
}

function sorted(findings) {
  return [...findings].sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col);
}

function printHuman(ctx, meta) {
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const label = { error: c('31', 'error'), warn: c('33', 'warn '), info: c('36', 'info ') };
  const shown = ctx.findings.filter((f) => !(ctx.o.quiet && f.severity === 'info'));
  const byFile = new Map();
  for (const f of [...shown].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col)) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  const out = [];
  let printed = 0;
  for (const [file, list] of byFile) {
    if (printed >= 300) break;
    out.push('', c('4', file));
    for (const f of list) {
      if (printed++ >= 300) break;
      const loc = f.line ? `${f.line}:${f.col}` : '-';
      out.push(`  ${loc.padEnd(9)} ${label[f.severity]}  ${f.rule.padEnd(24)} ${f.message}`);
      if (f.excerpt) out.push(`  ${' '.repeat(9)}        ${c('2', f.excerpt)}`);
    }
  }
  if (shown.length > 300) out.push('', `… ${shown.length - 300} more (use --report or --json for the full list)`);
  const n = counts(ctx.findings);
  out.push('');
  if (!ctx.terms.length) out.push(c('33', '! No private terms configured: client names will NOT be detected. Run `init` and fill in .claude/sensitive-check.local.json'));
  for (const s of ctx.skipped) out.push(c('2', `skipped ${s.file}: ${s.reason}`));
  for (const s of ctx.notes) out.push(c('2', `note: ${s}`));
  if (ctx.ignoredFiles.length) out.push(c('2', `files skipped by sensitive-check:ignore-file: ${ctx.ignoredFiles.join(', ')}`));
  if (ctx.suppressedLines) out.push(c('2', `lines suppressed by sensitive-check:ignore: ${ctx.suppressedLines}`));
  const fail = meta.failed;
  const head = fail ? c('31', '✖ FAIL') : c('32', '✔ PASS');
  out.push(`${head}  ${n.error} error(s), ${n.warn} warning(s), ${n.info} info: ${ctx.filesScanned} file(s) scanned, scope ${meta.scope}${ctx.o.history ? ' + git history' : ''}, ${ctx.terms.length} private term(s)`);
  out.push(c('2', `root: ${meta.root}`));
  if (meta.reportPath) out.push(`report: ${meta.reportPath}`);
  process.stdout.write(out.join('\n') + '\n');
}

const MANUAL_CHECKLIST = `## Not covered by the scanner: review by hand

- [ ] Proper nouns that are not in the term list yet: client or partner companies, people, plant/site names, addresses, project codenames, the client's product or service names
- [ ] Text inside images and screenshots (open them and look)
- [ ] PDF text and metadata (compressed streams are not decoded): Author, Title, Producer
- [ ] Data-file metadata: glTF/GLB \`asset.generator\` / \`extras\`, LAS/E57 headers (system id, software, GUID), video metadata
- [ ] Values baked into build output from env vars (\`VITE_*\`, \`NEXT_PUBLIC_*\`, \`REACT_APP_*\`): scan \`dist/\` with \`--all\`
- [ ] Names outside the files: repo name and description, branch and tag names, commit authors, deployment project names and URLs (Vercel, Netlify), artifact or page titles, \`package.json\` name/author/repository, HTML \`<title>\` and Open Graph tags
- [ ] Earlier commits that still contain removed names (run with \`--history\`)
- [ ] Licence and attribution of third-party data are correct
`;

function writeReport(ctx, meta, file) {
  const n = counts(ctx.findings);
  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const byRule = new Map();
  for (const f of ctx.findings) byRule.set(f.rule, (byRule.get(f.rule) || 0) + 1);
  const lines = [
    '# Sensitive check report', '',
    `- Date: ${new Date().toISOString()}`,
    `- Root: \`${meta.root}\``,
    `- Scope: ${meta.scope}${ctx.o.history ? ' + git history' : ''}`,
    `- Files scanned: ${ctx.filesScanned}`,
    `- Private terms: ${ctx.terms.length} (from ${meta.sources.filter((s) => s.terms).length} config source(s))`,
    `- Result: **${meta.failed ? 'FAIL' : 'PASS'}**: ${n.error} error(s), ${n.warn} warning(s), ${n.info} info`,
    '',
  ];
  if (!ctx.terms.length) lines.push('> No private terms were configured, so client names were not checked.', '');
  if (byRule.size) {
    lines.push('## By rule', '', '| Rule | Count |', '|---|---|');
    for (const [r, k] of [...byRule].sort((a, b) => b[1] - a[1])) lines.push(`| ${r} | ${k} |`);
    lines.push('');
  }
  lines.push('## Findings', '');
  if (!ctx.findings.length) lines.push('None.', '');
  else {
    lines.push('| # | Severity | Rule | Location | Message | Excerpt |', '|---|---|---|---|---|---|');
    sorted(ctx.findings).forEach((f, i) => {
      const loc = f.line ? `${f.file}:${f.line}:${f.col}` : f.file;
      lines.push(`| ${i + 1} | ${f.severity} | ${f.rule} | \`${esc(loc)}\` | ${esc(f.message)} | ${f.excerpt ? `\`${esc(f.excerpt).replace(/`/g, "'")}\`` : ''} |`);
    });
    lines.push('');
  }
  if (ctx.skipped.length || ctx.notes.length || ctx.ignoredFiles.length || ctx.suppressedLines) {
    lines.push('## Skipped and suppressed', '');
    for (const s of ctx.skipped) lines.push(`- skipped \`${s.file}\`: ${s.reason}`);
    for (const s of ctx.notes) lines.push(`- ${s}`);
    for (const s of ctx.ignoredFiles) lines.push(`- \`${s}\` skipped by \`sensitive-check:ignore-file\``);
    if (ctx.suppressedLines) lines.push(`- ${ctx.suppressedLines} line(s) suppressed by \`sensitive-check:ignore\``);
    lines.push('');
  }
  lines.push(MANUAL_CHECKLIST);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

// ---------------------------------------------------------------- init
function ensureGitignore(dir, entries) {
  const file = path.join(dir, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const missing = entries.filter((e) => !have.has(e));
  if (!missing.length) return false;
  const prefix = current && !current.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(file, `${current}${prefix}\n# sensitive-check: private term list and reports\n${missing.join('\n')}\n`, 'utf8');
  return true;
}

function init(o) {
  const target = path.resolve(o.paths[0] || '.');
  const top = git(['rev-parse', '--show-toplevel'], target);
  const root = top ? path.resolve(top.trim()) : target;
  const say = (s) => process.stdout.write(`${s}\n`);
  const cfgFile = path.join(root, '.claude', LOCAL_CONFIG);
  fs.mkdirSync(path.dirname(cfgFile), { recursive: true });
  if (fs.existsSync(cfgFile)) say(`kept      ${cfgFile}`);
  else {
    const template = {
      $comment: 'Private list for sensitive-check. Never commit this file. Terms are matched case-insensitively, also with spaces/hyphens/full-width variants removed.',
      terms: [],
      patterns: [],
      allow: [],
      ignorePaths: [],
      disableRules: [],
    };
    fs.writeFileSync(cfgFile, JSON.stringify(template, null, 2) + '\n', 'utf8');
    say(`created   ${cfgFile}`);
  }
  if (top || fs.existsSync(path.join(root, '.gitignore'))) {
    const changed = ensureGitignore(root, [`.claude/${LOCAL_CONFIG}`, '.claude/reports/']);
    say(`${changed ? 'updated' : 'kept   '}   ${path.join(root, '.gitignore')}`);
  }
  if (o.npm || o.hook) {
    const dest = path.join(root, VENDOR_PATH);
    if (path.resolve(dest) !== path.resolve(SELF)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(SELF, dest);
      say(`vendored  ${dest}`);
    }
  }
  if (o.npm) {
    const pkgFile = path.join(root, 'package.json');
    if (!fs.existsSync(pkgFile)) say('skipped   package.json not found (no npm scripts added)');
    else {
      const raw = fs.readFileSync(pkgFile, 'utf8');
      const pkg = JSON.parse(raw);
      const indent = (raw.match(/^[ \t]+(?=")/m) || ['  '])[0];
      pkg.scripts ||= {};
      pkg.scripts['check:sensitive'] ||= `node ${VENDOR_PATH}`;
      if (!pkg.scripts.check) pkg.scripts.check = `node ${VENDOR_PATH}`;
      fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, indent) + (raw.endsWith('\n') ? '\n' : ''), 'utf8');
      say(`updated   ${pkgFile}  (npm run check, or npm run check:sensitive -- --report)`);
    }
  }
  if (o.hook) {
    if (!top) say('skipped   git hook: not a git repository');
    else {
      const hooksDir = git(['rev-parse', '--git-path', 'hooks'], root)?.trim() || '.git/hooks';
      const hook = path.resolve(root, hooksDir, 'pre-push');
      if (fs.existsSync(hook)) say(`skipped   ${hook} already exists: add this line to it:  node "${VENDOR_PATH}" || exit 1`);
      else {
        fs.mkdirSync(path.dirname(hook), { recursive: true });
        fs.writeFileSync(hook, `#!/bin/sh\n# installed by sensitive-check\ncd "$(git rev-parse --show-toplevel)" || exit 1\nnode "${VENDOR_PATH}" --quiet || {\n  echo "sensitive-check: push blocked. Fix the findings (or push with --no-verify if you are sure)." >&2\n  exit 1\n}\n`, { mode: 0o755 });
        say(`installed ${hook}`);
      }
    }
  }
  say(`\nNext: put client names, codenames and people's names in ${cfgFile}, e.g.\n  "terms": ["Acme Corp", {"value": "Project Falcon", "label": "codename"}]\nTerms shared by every project can go in ${path.join(os.homedir(), '.claude', LOCAL_CONFIG)}.`);
}

// ---------------------------------------------------------------- main
function parseArgs(argv) {
  const o = { paths: [], cmd: 'scan', all: false, staged: false, history: false, strict: false, json: false, report: null, reveal: false, quiet: false, configs: [], npm: false, hook: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'init' && o.cmd === 'scan' && !o.paths.length) o.cmd = 'init';
    else if (a === '-h' || a === '--help') o.cmd = 'help';
    else if (a === '-v' || a === '--version') o.cmd = 'version';
    else if (a === '--all') o.all = true;
    else if (a === '--staged') o.staged = true;
    else if (a === '--history') o.history = true;
    else if (a === '--strict') o.strict = true;
    else if (a === '--json') o.json = true;
    else if (a === '--reveal') o.reveal = true;
    else if (a === '-q' || a === '--quiet') o.quiet = true;
    else if (a === '--npm') o.npm = true;
    else if (a === '--hook') o.hook = true;
    else if (a === '--report') o.report = '';
    else if (a.startsWith('--report=')) o.report = a.slice(9);
    else if (a === '--config') { if (!argv[i + 1]) die('--config needs a file'); o.configs.push(argv[++i]); }
    else if (a.startsWith('--config=')) o.configs.push(a.slice(9));
    else if (a.startsWith('-')) die(`unknown option ${a} (see --help)`);
    else o.paths.push(a);
  }
  if (o.staged && o.all) die('--staged and --all cannot be combined');
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.cmd === 'help') { process.stdout.write(HELP + '\n'); return; }
  if (o.cmd === 'version') { process.stdout.write(VERSION + '\n'); return; }
  if (o.cmd === 'init') { init(o); return; }

  const { root, gitRoot, scope, files } = collect(o);
  const { cfg, sources } = loadConfig(root, o.configs);
  const ctx = new Ctx(o, cfg);

  for (const f of files) {
    if (ctx.ignore.some((re) => re.test(f.rel))) continue;
    scanFile(ctx, f, scope);
  }
  if (o.history) {
    if (gitRoot) await scanHistory(ctx, gitRoot);
    else ctx.notes.push('history: not a git repository');
  }
  if (!ctx.terms.length) {
    ctx.findings.push({ file: '(config)', line: 0, col: 0, severity: 'warn', rule: 'no-terms', message: 'No private terms configured: client names were not checked' });
  }

  const n = counts(ctx.findings);
  const failed = n.error > 0 || (o.strict && n.warn > 0);
  const meta = { root, scope, sources, failed, reportPath: null };

  if (o.report !== null) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const file = o.report ? path.resolve(o.report) : path.join(root, '.claude', 'reports', `sensitive-check-${stamp}.md`);
    writeReport(ctx, meta, file);
    meta.reportPath = file;
    if (gitRoot && git(['check-ignore', '-q', file], gitRoot) === null && file.startsWith(gitRoot)) {
      process.stderr.write('sensitive-check: warning: the report is not gitignored; run `init` so it is never committed\n');
    }
  }

  if (o.json) {
    process.stdout.write(JSON.stringify({
      version: VERSION, root, scope, history: o.history, filesScanned: ctx.filesScanned, terms: ctx.terms.length,
      configSources: sources.map((s) => s.file), result: failed ? 'fail' : 'pass', counts: n,
      findings: sorted(ctx.findings), skipped: ctx.skipped, notes: ctx.notes, ignoredFiles: ctx.ignoredFiles,
      suppressedLines: ctx.suppressedLines, report: meta.reportPath,
    }, null, 2) + '\n');
  } else printHuman(ctx, meta);

  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => die(e.stack || String(e)));
