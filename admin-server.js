// Admin panel backend: authentication, content overrides, media uploads,
// backups and dynamic sitemaps. Mounted by server.js via mountAdmin().
//
// Edits are stored as JSON overrides in CONTENT_DIR (default: ./content),
// outside dist/, so they survive rebuilds/redeploys as long as that folder is
// kept. Every save is validated and then test-rendered (every page, every
// language) through the SSR bundle before it is accepted; a change that
// breaks any page is rolled back and reported instead of going live.
//
// Required env: ADMIN_PASSWORD (12+ chars). Optional: ADMIN_USER (default
// "admin"), ADMIN_SESSION_SECRET, CONTENT_DIR, ADMIN_GIT_PUSH=off (hides the
// "Push to repo" button). The button pushes overrides.json + uploads/ either
// through the GitHub API (when GITHUB_TOKEN + GITHUB_REPO are set, see below)
// or with the git CLI when the app folder is a git clone with credentials.

import express from "express";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import sanitizeHtml from "sanitize-html";
import { isDatabaseConfigured } from "./server/db.js";
import { authenticateStaff, hasPermission, permissionsForRole, listStaffUsers } from "./server/auth/staff.js";
import { recordAudit, listAuditEvents } from "./server/modules/audit.js";
import { listCustomers, getCustomer } from "./server/modules/admin-leads.js";
import { STATUSES, listLeads, getLead, createManualLead, updateLead, updateLeadStatus, addLeadNote, assignLead, softDeleteLeads } from "./server/modules/admin-leads.js";
import { listNotificationOutbox } from "./server/modules/admin-notifications.js";
import { listTourProducts } from "./server/modules/catalog.js";
import { createBooking, getBooking, listBookings, replaceBookingResources, updateBookingStatus } from "./server/modules/bookings.js";
import { listCalendarEvents } from "./server/modules/calendar.js";
import { getAdminDashboard } from "./server/modules/admin-dashboard.js";
import { searchAdminRecords } from "./server/modules/admin-search.js";
import { createCustomer, updateCustomer, listCustomerOptions, addFleetMaintenance, listFleetVehicles as listCrmFleetVehicles, updateFleetVehicle as updateCrmFleetVehicle } from "./server/modules/crm.js";
import { createProforma, addProformaLine, duplicateProformaLine, updateProformaLine, deleteProformaLine, listProformas, getProforma, updateProformaStatus, validateAndNumberProforma, markProformaPerformed } from "./server/modules/proformas.js";
import { listTaxRules, createTaxRule } from "./server/modules/tax-rules.js";
import { issuePublicQuoteLink, revokePublicQuoteLink } from "./server/modules/public-quotes.js";
import { listInvoices, getInvoice, createInvoiceFromProforma, listPayments, addPayment, updateInvoiceStatus, initializeInvoiceCounter, getInvoiceSequences } from "./server/modules/invoices.js";
import { deleteCustomer, deleteCustomers, deleteInvoice, deleteInvoices, deletePayment, deleteProforma, deleteProformas, validateDestructiveRequest } from "./server/modules/destructive-management.js";
import { OutreachValidationError, previewOutreach, simulateOutreach } from "./server/modules/outreach.js";

const SESSION_COOKIE = "yt_admin";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const MAX_BACKUPS = 30;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const RELOAD_THROTTLE_MS = 1500;
const UPLOAD_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|png|gif|webp|avif)$/;
const BACKUP_NAME_PATTERN = /^overrides-[A-Za-z0-9-]+\.json$/;
const UNSAFE_URL_PATTERN = /^\s*(?:javascript|vbscript)\s*:|^\s*data\s*:\s*text\/html/i;
const GIT_TIMEOUT_MS = 90 * 1000;
const COMMIT_MESSAGE_MAX = 200;

const execFileAsync = promisify(execFile);

// No shell: arguments are passed as-is, so user text can't inject commands.
async function git(args, cwd) {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

// Git output can echo remote URLs; never send embedded credentials to the browser.
function gitErrorMessage(error) {
  const text = String(error?.stderr || error?.message || error)
    .replace(/(\w+:\/\/)[^@/\s]+@/g, "$1***@")
    .trim();
  return text.split("\n").slice(-6).join("\n").slice(0, 800);
}

// Which overridden datasets make a statically generated sitemap stale.
const SITEMAP_DEPENDENCIES = {
  "sitemap-pages.xml": ["airports"],
  "sitemap-tours.xml": ["tours.en", "tours.fr"],
  "sitemap-destinations.xml": ["destinations.en", "destinations.fr"],
  "sitemap-blog.xml": ["blog.en", "blog.fr"],
};

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(String(a)), sha256(String(b)));
}

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // ignore malformed cookie values
    }
  }
  return cookies;
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

// JSON embedded in a JS file: escape characters that could terminate a
// surrounding <script> or are invalid in older JS string literals.
function toScriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function sanitizeBaseName(name) {
  const base = String(name || "")
    .replace(/\.[^.]*$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base || "image";
}

function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  const head6 = buffer.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") return "gif";
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return "avif";
  }
  return null;
}

function findUnsafeUrls(value, pathLabel = "", out = []) {
  if (out.length >= 5) return out;
  if (typeof value === "string") {
    if (UNSAFE_URL_PATTERN.test(value)) out.push(`${pathLabel || "value"} contains a disallowed script URL.`);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => findUnsafeUrls(item, `${pathLabel}[${index}]`, out));
  } else if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) findUnsafeUrls(item, pathLabel ? `${pathLabel}.${key}` : key, out);
  }
  return out;
}

// Custom HTML blocks (any field named "html") are rendered raw on the public
// site, so they are reduced to an allowlist: no scripts, event handlers,
// forms or script URLs; iframes only from well-known embed providers.
const HTML_EMBED_HOSTS = [
  "www.youtube.com",
  "youtube.com",
  "www.youtube-nocookie.com",
  "player.vimeo.com",
  "www.google.com",
  "maps.google.com",
  "www.tripadvisor.com",
  "www.tripadvisor.fr",
  "www.instagram.com",
  "www.facebook.com",
  "open.spotify.com",
];

const HTML_SANITIZE_OPTIONS = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    "img",
    "picture",
    "source",
    "video",
    "audio",
    "iframe",
    "details",
    "summary",
    "mark",
    "small",
    "sub",
    "sup",
    "u",
    "s",
  ],
  allowedAttributes: {
    "*": ["class", "style", "title", "dir", "lang"],
    a: ["href", "target", "rel"],
    img: ["src", "srcset", "sizes", "alt", "width", "height", "loading", "decoding"],
    source: ["src", "srcset", "sizes", "type", "media"],
    video: ["src", "poster", "controls", "width", "height", "preload", "muted", "loop", "playsinline"],
    audio: ["src", "controls", "preload"],
    iframe: ["src", "width", "height", "allow", "allowfullscreen", "loading", "referrerpolicy"],
    td: ["colspan", "rowspan"],
    th: ["colspan", "rowspan", "scope"],
    ol: ["start", "type"],
    details: ["open"],
  },
  allowedSchemes: ["https", "http", "mailto", "tel"],
  allowedSchemesAppliedToAttributes: ["href", "src", "srcset", "poster", "cite"],
  allowProtocolRelative: false,
  allowedIframeHostnames: HTML_EMBED_HOSTS,
  allowIframeRelativeUrls: false,
  // Drop iframes whose src was rejected instead of leaving an empty frame.
  exclusiveFilter: (frame) => frame.tag === "iframe" && !frame.attribs.src,
  transformTags: {
    a: (tagName, attribs) => {
      if (attribs.target !== "_blank") return { tagName, attribs };
      const rel = new Set(String(attribs.rel || "").split(/\s+/).filter(Boolean));
      rel.add("noopener");
      rel.add("noreferrer");
      return { tagName, attribs: { ...attribs, rel: [...rel].join(" ") } };
    },
    iframe: (tagName, attribs) => ({ tagName, attribs: { loading: "lazy", ...attribs } }),
  },
};

function cleanHtml(html) {
  return sanitizeHtml(html, HTML_SANITIZE_OPTIONS).trim();
}

// Returns a copy of `value` with every string field named "html" sanitized.
function sanitizeHtmlFields(value, state = { changed: false }) {
  if (Array.isArray(value)) return value.map((item) => sanitizeHtmlFields(item, state));
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "html" && typeof item === "string") {
      out[key] = cleanHtml(item);
      if (out[key] !== item.trim()) state.changed = true;
    } else {
      out[key] = sanitizeHtmlFields(item, state);
    }
  }
  return out;
}

export function mountAdmin(app, { ssr, distDir, rootDir }) {
  const ADMIN_USER = process.env.ADMIN_USER || "admin";
  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
  const enabled = ADMIN_PASSWORD.length >= 12;
  const sessionKey = crypto
    .createHmac("sha256", "yassinetravel-admin-session")
    .update(process.env.ADMIN_SESSION_SECRET || `${ADMIN_USER}:${ADMIN_PASSWORD}`)
    .digest();

  const contentDir = path.resolve(process.env.CONTENT_DIR || path.join(rootDir, "content"));
  const overridesFile = path.join(contentDir, "overrides.json");
  const backupsDir = path.join(contentDir, "backups");
  const uploadsDir = path.join(contentDir, "uploads");
  fs.mkdirSync(backupsDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  if (!enabled) {
    console.warn("[admin] ADMIN_PASSWORD is not set (or shorter than 12 characters) - the /admin panel is disabled.");
  }

  // ---------------------------------------------------------------------------
  // Override store
  // ---------------------------------------------------------------------------

  let store = { version: 1, updatedAt: {}, data: {} };
  let storeMtime = -1;
  let lastReloadCheck = 0;
  let contentScript = "window.__SITE_CONTENT__={};";
  let contentHash = "";

  const knownKeys = () => new Set(ssr.getContentKeys());

  function normalizeStore(raw) {
    const data = isPlainObject(raw?.data) ? sanitizeHtmlFields(raw.data) : {};
    const updatedAt = isPlainObject(raw?.updatedAt) ? raw.updatedAt : {};
    return { version: 1, updatedAt, data };
  }

  function rebuildContentScript() {
    const keys = knownKeys();
    const applicable = Object.fromEntries(Object.entries(store.data).filter(([key]) => keys.has(key)));
    contentScript = `window.__SITE_CONTENT__=${toScriptJson(applicable)};`;
    contentHash = Object.keys(applicable).length
      ? crypto.createHash("sha256").update(contentScript).digest("hex").slice(0, 16)
      : "";
  }

  function activate(nextStore) {
    store = nextStore;
    const keys = knownKeys();
    ssr.applyContentOverrides(Object.fromEntries(Object.entries(store.data).filter(([key]) => keys.has(key))));
    rebuildContentScript();
  }

  // Passenger may run several worker processes; each one notices a save made
  // by another through the file's mtime (checked at most every 1.5s).
  function reloadFromDisk({ force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastReloadCheck < RELOAD_THROTTLE_MS) return;
    lastReloadCheck = now;
    let stat;
    try {
      stat = fs.statSync(overridesFile);
    } catch (error) {
      if (error.code === "ENOENT") {
        if (storeMtime !== 0) {
          storeMtime = 0;
          activate({ version: 1, updatedAt: {}, data: {} });
        }
        return;
      }
      console.error("[admin] Cannot stat overrides file:", error);
      return;
    }
    if (stat.mtimeMs === storeMtime) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(overridesFile, "utf8"));
      storeMtime = stat.mtimeMs;
      activate(normalizeStore(parsed));
    } catch (error) {
      console.error("[admin] Ignoring unreadable overrides file (keeping current content):", error.message);
    }
  }

  async function writeBackupOfCurrent() {
    try {
      await fsp.access(overridesFile);
    } catch {
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `overrides-${stamp}-${crypto.randomBytes(2).toString("hex")}.json`;
    await fsp.copyFile(overridesFile, path.join(backupsDir, name));
    const backups = await listBackups();
    await Promise.all(backups.slice(MAX_BACKUPS).map((backup) => fsp.unlink(path.join(backupsDir, backup.name)).catch(() => {})));
  }

  async function persist(nextStore) {
    await writeBackupOfCurrent();
    const tempFile = `${overridesFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fsp.writeFile(tempFile, JSON.stringify(nextStore, null, 2), "utf8");
    await fsp.rename(tempFile, overridesFile);
    storeMtime = (await fsp.stat(overridesFile)).mtimeMs;
  }

  async function listBackups() {
    const names = (await fsp.readdir(backupsDir)).filter((name) => BACKUP_NAME_PATTERN.test(name));
    const backups = await Promise.all(
      names.map(async (name) => {
        const stat = await fsp.stat(path.join(backupsDir, name));
        return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
    );
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
  }

  // Saves are serialized so two concurrent requests can't interleave
  // apply -> render-check -> write.
  let queue = Promise.resolve();
  function serialized(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  function validateValue(key, value) {
    const errors = [...ssr.validateContentOverride(key, value), ...findUnsafeUrls(value)];
    const categoryLang = key.match(/^tourCategories\.(\w+)$/)?.[1];
    if (categoryLang && Array.isArray(value)) {
      const routes = ssr.getRoutePaths(categoryLang);
      value.forEach((item, index) => {
        if (item && item.routeKey && !has(routes, item.routeKey)) {
          errors.push(`tourCategories[${index}].routeKey "${item.routeKey}" is not a known page route.`);
        }
      });
    }
    return errors;
  }

  function renderCheck() {
    let pages = 0;
    for (const lang of ssr.SUPPORTED_LANGUAGES) {
      for (const routePath of ssr.getAllContentPaths(lang)) {
        const url = routePath === "/" ? `/${lang}` : `/${lang}${routePath}`;
        try {
          ssr.render(url, lang);
          pages += 1;
        } catch (error) {
          return { ok: false, url, error: error?.message || String(error) };
        }
      }
    }
    return { ok: true, pages };
  }

  // Applies a candidate store, test-renders the whole site, then persists it
  // or rolls back. Returns [status, body].
  async function commit(nextStore) {
    const previous = store;
    activate(nextStore);
    const check = renderCheck();
    if (!check.ok) {
      activate(previous);
      return [
        422,
        {
          error: `This change breaks the page ${check.url}: ${check.error}. Nothing was saved.`,
          url: check.url,
        },
      ];
    }
    try {
      await persist(nextStore);
    } catch (error) {
      activate(previous);
      console.error("[admin] Failed to write overrides:", error);
      return [500, { error: "Could not write the content file on the server." }];
    }
    return [200, { ok: true, checkedPages: check.pages }];
  }

  async function replaceAll(candidate) {
    if (!isPlainObject(candidate) || !isPlainObject(candidate.data)) {
      return [400, { error: 'Expected a JSON object with a "data" field.' }];
    }
    const keys = knownKeys();
    const errors = [];
    for (const [key, value] of Object.entries(candidate.data)) {
      if (!keys.has(key)) {
        errors.push(`Unknown content key "${key}".`);
        continue;
      }
      for (const message of validateValue(key, value)) errors.push(`${key}: ${message}`);
    }
    if (errors.length) return [422, { error: "Validation failed.", details: errors.slice(0, 50) }];
    const now = new Date().toISOString();
    const updatedAt = isPlainObject(candidate.updatedAt) ? candidate.updatedAt : {};
    return commit({
      version: 1,
      data: sanitizeHtmlFields(candidate.data),
      updatedAt: Object.fromEntries(Object.keys(candidate.data).map((key) => [key, typeof updatedAt[key] === "string" ? updatedAt[key] : now])),
    });
  }

  reloadFromDisk({ force: true });

  // ---------------------------------------------------------------------------
  // Git: commit the content folder and push the current branch
  // ---------------------------------------------------------------------------

  const gitPushEnabled = process.env.ADMIN_GIT_PUSH !== "off";

  function commitMessage(raw, user) {
    const cleaned = String(raw || "")
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim()
      .slice(0, COMMIT_MESSAGE_MAX);
    return cleaned || `Update website content from admin (${user})`;
  }

  // GitHub API mode (for hosts where the app folder is not a git clone, e.g.
  // Hostinger): GITHUB_TOKEN = fine-grained token with "Contents: Read and
  // write" on the repo, GITHUB_REPO = owner/name, GITHUB_BRANCH (default
  // main), GITHUB_CONTENT_PATH (folder in the repo, default "content").
  const SAFE_REF_PATTERN = /^(?!.*\.\.)[A-Za-z0-9._/-]+$/;
  const github = (() => {
    const token = process.env.GITHUB_TOKEN || "";
    const repo = process.env.GITHUB_REPO || "";
    const branch = process.env.GITHUB_BRANCH || "main";
    const dir = (process.env.GITHUB_CONTENT_PATH || "content").replace(/^\/+|\/+$/g, "");
    if (!token && !repo) return null;
    if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !SAFE_REF_PATTERN.test(branch) || !SAFE_REF_PATTERN.test(dir)) {
      return { invalid: true };
    }
    return { token, repo, branch, dir };
  })();

  async function githubApi(method, apiPath, body) {
    let response;
    try {
      response = await fetch(`https://api.github.com/repos/${github.repo}${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${github.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "yassinetravel-admin",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(GIT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`Cannot reach GitHub (${error.name === "TimeoutError" ? "timeout" : error.message}).`);
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const hints = {
        401: "the GITHUB_TOKEN is invalid or expired",
        403: `the token is not allowed to write to ${github.repo} (it needs "Contents: Read and write")`,
        404: `repository ${github.repo} or branch "${github.branch}" not found, or the token cannot access it`,
      };
      const error = new Error(`GitHub refused the request: ${hints[response.status] || data?.message || response.status}.`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function gitBlobSha(buffer) {
    return crypto.createHash("sha1").update(`blob ${buffer.length}\0`).update(buffer).digest("hex");
  }

  // Compares the local content files with the branch on GitHub and returns the
  // tree entries needed to make GitHub match (uploads removed locally are deleted).
  async function githubDiff() {
    const ref = await githubApi("GET", `/git/ref/heads/${github.branch}`);
    const head = await githubApi("GET", `/git/commits/${ref.object.sha}`);
    const tree = await githubApi("GET", `/git/trees/${head.tree.sha}?recursive=1`);
    const prefix = `${github.dir}/`;
    const remote = new Map(
      tree.tree
        .filter((entry) => entry.type === "blob" && (entry.path === `${prefix}overrides.json` || (entry.path.startsWith(`${prefix}uploads/`) && UPLOAD_NAME_PATTERN.test(entry.path.slice(prefix.length + 8)))))
        .map((entry) => [entry.path, entry.sha])
    );

    const local = new Map();
    if (fs.existsSync(overridesFile)) local.set(`${prefix}overrides.json`, overridesFile);
    for (const name of await fsp.readdir(uploadsDir)) {
      if (UPLOAD_NAME_PATTERN.test(name)) local.set(`${prefix}uploads/${name}`, path.join(uploadsDir, name));
    }

    const changes = [];
    for (const [repoPath, file] of local) {
      const buffer = await fsp.readFile(file);
      if (remote.get(repoPath) !== gitBlobSha(buffer)) changes.push({ path: repoPath, buffer });
    }
    for (const repoPath of remote.keys()) {
      if (!local.has(repoPath)) changes.push({ path: repoPath, buffer: null });
    }
    return { headSha: ref.object.sha, treeSha: head.tree.sha, changes };
  }

  async function githubPush(user, rawMessage) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { headSha, treeSha, changes } = await githubDiff();
      if (!changes.length) return [200, { ok: true, nothingToPush: true, branch: github.branch, remote: github.repo }];
      const entries = [];
      for (const change of changes) {
        let sha = null;
        if (change.buffer) {
          sha = (await githubApi("POST", "/git/blobs", { content: change.buffer.toString("base64"), encoding: "base64" })).sha;
        }
        entries.push({ path: change.path, mode: "100644", type: "blob", sha });
      }
      const tree = await githubApi("POST", "/git/trees", { base_tree: treeSha, tree: entries });
      const commit = await githubApi("POST", "/git/commits", { message: commitMessage(rawMessage, user), tree: tree.sha, parents: [headSha] });
      try {
        await githubApi("PATCH", `/git/refs/heads/${github.branch}`, { sha: commit.sha, force: false });
      } catch (error) {
        // 422 = the branch moved meanwhile (someone else pushed): rebuild on top of it once.
        if (error.status === 422 && attempt === 0) continue;
        throw error;
      }
      return [200, { ok: true, committed: true, commit: commit.sha.slice(0, 7), branch: github.branch, remote: github.repo }];
    }
    return [409, { error: "The branch changed on GitHub during the push. Try again." }];
  }

  async function gitInfo() {
    if (!gitPushEnabled) return { available: false, reason: "Pushing is disabled on this server (ADMIN_GIT_PUSH=off)." };
    if (github?.invalid) return { available: false, reason: "GITHUB_TOKEN / GITHUB_REPO / GITHUB_BRANCH are incomplete or invalid." };
    let repoRoot;
    try {
      repoRoot = path.resolve(await git(["rev-parse", "--show-toplevel"], contentDir));
    } catch {
      return { available: false, reason: "This server's folder is not a git clone. Set GITHUB_TOKEN and GITHUB_REPO to push through the GitHub API." };
    }
    const contentPath = path.relative(repoRoot, contentDir).split(path.sep).join("/");
    if (!contentPath || contentPath.startsWith("..") || path.isAbsolute(contentPath)) {
      return { available: false, reason: "The content folder must be a sub-folder of the git repository." };
    }
    const ignored = await git(["check-ignore", "-q", `${contentPath}/overrides.json`], repoRoot).then(
      () => true,
      () => false
    );
    if (ignored) return { available: false, reason: `${contentPath}/overrides.json is excluded by .gitignore.` };
    const branch = await git(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot).catch(() => "HEAD");
    if (branch === "HEAD") return { available: false, reason: "The repository is not on a branch." };
    const remotes = (await git(["remote"], repoRoot).catch(() => "")).split(/\s+/).filter(Boolean);
    const remote = remotes.includes("origin") ? "origin" : remotes[0];
    if (!remote) return { available: false, reason: "The repository has no remote to push to." };
    const upstream = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], repoRoot).catch(() => "");
    return { available: true, repoRoot, contentPath, branch, remote, upstream };
  }

  async function gitPending(info) {
    const changes = await git(["status", "--porcelain", "--untracked-files=all", "--", info.contentPath], info.repoRoot);
    const ahead = info.upstream ? Number(await git(["rev-list", "--count", "@{u}..HEAD"], info.repoRoot)) : null;
    return { changes: changes ? changes.split("\n").length : 0, ahead };
  }

  async function gitIdentityArgs(repoRoot, user) {
    const email = await git(["config", "user.email"], repoRoot).catch(() => "");
    return email ? [] : ["-c", `user.name=${user} (website admin)`, "-c", "user.email=admin@yassinetravel.com"];
  }

  async function pushContent(user, rawMessage) {
    if (gitPushEnabled && github && !github.invalid) {
      try {
        return await githubPush(user, rawMessage);
      } catch (error) {
        return [502, { error: error.message }];
      }
    }
    const info = await gitInfo();
    if (!info.available) return [409, { error: info.reason }];
    const { repoRoot, contentPath, branch, remote } = info;
    const pathspec = ["--", contentPath];

    let committed = false;
    try {
      await git(["add", "-A", ...pathspec], repoRoot);
      if (await git(["diff", "--cached", "--name-only", ...pathspec], repoRoot)) {
        const message = commitMessage(rawMessage, user);
        // Only the content folder is committed, whatever else is staged.
        await git([...(await gitIdentityArgs(repoRoot, user)), "commit", "-m", message, ...pathspec], repoRoot);
        committed = true;
      }
    } catch (error) {
      return [502, { error: `Git commit failed: ${gitErrorMessage(error)}` }];
    }

    const { ahead } = await gitPending(info).catch(() => ({ ahead: null }));
    if (!committed && ahead === 0) return [200, { ok: true, nothingToPush: true, branch, remote }];

    const commit = await git(["rev-parse", "--short", "HEAD"], repoRoot).catch(() => "");
    try {
      await git(["push", ...(info.upstream ? [] : ["-u"]), remote, "HEAD"], repoRoot);
    } catch (error) {
      const prefix = committed ? `Committed ${commit} locally, but the push failed` : "Push failed";
      return [502, { error: `${prefix}: ${gitErrorMessage(error)}` }];
    }
    return [200, { ok: true, committed, commit, branch, remote }];
  }

  // ---------------------------------------------------------------------------
  // Authentication (stateless signed cookie, works across worker processes)
  // ---------------------------------------------------------------------------

  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const mac = crypto.createHmac("sha256", sessionKey).update(body).digest("base64url");
    return `${body}.${mac}`;
  }

  function getSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const [body, mac] = token.split(".");
    if (!body || !mac) return null;
    const expected = crypto.createHmac("sha256", sessionKey).update(body).digest("base64url");
    if (!safeEqual(mac, expected)) return null;
    try {
      const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  function cookieHeader(req, value, maxAgeSeconds) {
    const parts = [`${SESSION_COOKIE}=${value}`, "Path=/api/admin", "HttpOnly", "SameSite=Strict", `Max-Age=${maxAgeSeconds}`];
    if (req.secure) parts.push("Secure");
    return parts.join("; ");
  }

  const loginFailures = new Map();
  function loginBlocked(ip) {
    const now = Date.now();
    for (const [key, entry] of loginFailures) if (entry.resetAt <= now) loginFailures.delete(key);
    const entry = loginFailures.get(ip);
    return Boolean(entry && entry.count >= LOGIN_MAX_FAILURES);
  }
  function recordLoginFailure(ip) {
    const entry = loginFailures.get(ip) || { count: 0, resetAt: Date.now() + LOGIN_WINDOW_MS };
    entry.count += 1;
    loginFailures.set(ip, entry);
  }

  function requirePermission(permission) {
    return (req, res, next) => {
      if (!hasPermission(req.adminRole, permission)) {
        res.status(403).json({ error: "You do not have permission for this action." });
        return;
      }
      next();
    };
  }

  function requireAnyPermission(permissions) {
    return (req, res, next) => {
      if (!permissions.some((permission) => hasPermission(req.adminRole, permission))) {
        res.status(403).json({ error: "You do not have permission for this action." });
        return;
      }
      next();
    };
  }

  async function audit(req, action, entityType, entityId, metadata) {
    if (!isDatabaseConfigured()) return;
    try {
      await recordAudit({ actor: { id: req.adminUserId, username: req.adminUser }, action, entityType, entityId, metadata });
    } catch (error) {
      console.error("[admin] audit event failed:", error.message);
    }
  }

  // ---------------------------------------------------------------------------
  // Public routes (content script, uploads, sitemaps, admin shell)
  // ---------------------------------------------------------------------------

  app.use((req, res, next) => {
    reloadFromDisk();
    next();
  });

  app.get("/__content.js", (req, res) => {
    res.type("application/javascript; charset=utf-8");
    if (contentHash && req.query.v === contentHash) {
      res.set("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      res.set("Cache-Control", "no-cache");
    }
    res.send(contentScript);
  });

  app.use(
    "/uploads",
    express.static(uploadsDir, { index: false, immutable: true, maxAge: "1y", dotfiles: "deny", fallthrough: false })
  );

  app.get(Object.keys(SITEMAP_DEPENDENCIES).map((file) => `/${file}`), (req, res, next) => {
    const file = req.path.slice(1);
    const dependencies = SITEMAP_DEPENDENCIES[file] || [];
    const overridden = dependencies.filter((key) => has(store.data, key));
    if (!overridden.length) return next();

    const fallbackLastmod = overridden
      .map((key) => store.updatedAt[key])
      .filter(Boolean)
      .sort()
      .at(-1)
      ?.slice(0, 10);
    const entries = ssr.getSitemapEntries()[file] || [];
    const languages = ssr.SUPPORTED_LANGUAGES;
    const defaultLang = ssr.DEFAULT_LANGUAGE;
    const seen = new Set();
    const blocks = [];
    for (const entry of entries) {
      const dedupeKey = entry.pathByLang[defaultLang];
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const lastmod = entry.lastmod || fallbackLastmod;
      for (const lang of languages) {
        const alternates = languages
          .map((alt) => `    <xhtml:link rel="alternate" hreflang="${alt}" href="${escapeXml(ssr.toAbsoluteUrl(entry.pathByLang[alt], alt))}" />`)
          .join("\n");
        const xDefault = `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(ssr.toAbsoluteUrl(entry.pathByLang[defaultLang], defaultLang))}" />`;
        const lastmodTag = lastmod ? `    <lastmod>${escapeXml(lastmod)}</lastmod>\n` : "";
        blocks.push(`  <url>\n    <loc>${escapeXml(ssr.toAbsoluteUrl(entry.pathByLang[lang], lang))}</loc>\n${lastmodTag}${alternates}\n${xDefault}\n  </url>`);
      }
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${blocks.join("\n")}\n</urlset>\n`;
    res.type("application/xml; charset=utf-8");
    res.set("Cache-Control", "no-cache");
    res.send(xml);
  });

  const adminHtmlPath = path.join(distDir, "admin.html");
  function sendAdminShell(req, res, next) {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    res.set({
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self'; font-src 'self' data:; frame-src https://www.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    });
    res.sendFile(adminHtmlPath, (error) => {
      if (error && !res.headersSent) res.status(404).type("text/plain").send("Admin UI not built. Run npm run build.");
    });
  }
  app.get("/admin.html", sendAdminShell);
  app.use("/admin", sendAdminShell);

  // ---------------------------------------------------------------------------
  // Admin API
  // ---------------------------------------------------------------------------

  const api = express.Router();

  api.use((req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
    if (!enabled) {
      res.status(503).json({ error: "The admin panel is disabled. Set the ADMIN_PASSWORD environment variable (12+ characters) on the server and restart." });
      return;
    }
    // CSRF: browsers can't send a custom header cross-site without a CORS
    // preflight (which this API never approves); SameSite=Strict covers the rest.
    if (req.method !== "GET" && req.method !== "HEAD" && req.get("x-admin-request") !== "1") {
      res.status(403).json({ error: "Missing X-Admin-Request header." });
      return;
    }
    next();
  });

  api.get("/session", (req, res) => {
    const session = getSession(req);
    res.json({ authenticated: Boolean(session), user: session?.u || null, role: session?.role || null, permissions: permissionsForRole(session?.role) });
  });

  api.post("/login", express.json({ limit: "10kb" }), async (req, res) => {
    const ip = req.ip || "unknown";
    if (loginBlocked(ip)) {
      res.status(429).json({ error: "Too many failed attempts. Try again in 15 minutes." });
      return;
    }
    const { username, password } = req.body || {};
    let principal = null;
    try {
      principal = await authenticateStaff({ username, password, fallbackUsername: ADMIN_USER, fallbackPassword: ADMIN_PASSWORD, fallbackRole: process.env.ADMIN_ROLE || 'owner' });
    } catch (error) {
      console.error("[admin] database authentication failed:", error.message);
    }
    if (!principal) {
      recordLoginFailure(ip);
      res.status(401).json({ error: "Invalid username or password." });
      return;
    }
    loginFailures.delete(ip);
    const token = sign({ u: principal.username, role: principal.role, userId: principal.id, source: principal.source, exp: Date.now() + SESSION_TTL_MS });
    res.set("Set-Cookie", cookieHeader(req, token, Math.floor(SESSION_TTL_MS / 1000)));
    await audit({ adminUser: principal.username, adminUserId: principal.id }, "login", "session", principal.username);
    res.json({ authenticated: true, user: principal.username, role: principal.role, permissions: permissionsForRole(principal.role) });
  });

  api.post("/logout", (req, res) => {
    res.set("Set-Cookie", cookieHeader(req, "", 0));
    res.json({ authenticated: false });
  });

  api.use((req, res, next) => {
    const session = getSession(req);
    if (!session) {
      res.status(401).json({ error: "Not signed in." });
      return;
    }
    req.adminUser = session.u;
    req.adminRole = session.role || process.env.ADMIN_ROLE || 'owner';
    req.adminUserId = session.userId || null;
    next();
  });

  function staticTourById(staticTourId) {
    const id = typeof staticTourId === "string" ? staticTourId.trim() : "";
    if (!id || typeof ssr.getTours !== "function") return null;
    for (const lang of ssr.SUPPORTED_LANGUAGES || [ssr.DEFAULT_LANGUAGE || "en"]) {
      const tour = ssr.getTours(lang).find((item) => String(item?.id || "") === id);
      if (tour) return tour;
    }
    return null;
  }

  function bookingActor(req) {
    return { id: req.adminUserId || null, username: req.adminUser || null };
  }

  function overrideReasonFrom(body) {
    return typeof body?.overrideReason === "string" ? body.overrideReason.trim() : "";
  }

  function requireBookingOverride(req, res, body) {
    if (overrideReasonFrom(body) && !hasPermission(req.adminRole, 'bookings.override')) {
      res.status(403).json({ error: "You do not have permission to override booking conflicts." });
      return false;
    }
    return true;
  }

  function sendBookingException(res, error, fallbackMessage) {
    if (error?.code === 'CONFLICT') {
      return res.status(409).json({
        error: error.message,
        code: 'BOOKING_CONFLICT',
        conflicts: Array.isArray(error.conflicts) ? error.conflicts : [],
      });
    }
    if (error?.code === 'IDEMPOTENCY_CONFLICT') {
      return res.status(409).json({ error: error.message, code: 'IDEMPOTENCY_CONFLICT' });
    }
    if (error?.code === 'VALIDATION') {
      return res.status(422).json({ error: error.message, details: error.details || [] });
    }
    console.error(`[admin] ${fallbackMessage}:`, error?.message || error);
    return res.status(503).json({ error: fallbackMessage });
  }

  api.get("/catalog/tours", requirePermission('catalog.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Tour catalog is unavailable until DATABASE_URL is configured." });
    try {
      res.json({ products: await listTourProducts(ssr.getTours(ssr.DEFAULT_LANGUAGE || 'en')) });
    } catch (error) {
      console.error("[admin] operational catalog list failed:", error.message);
      res.status(503).json({ error: "The operational tour catalog is temporarily unavailable." });
    }
  });

  const outreachBody = express.json({ limit: "220kb" });
  api.post("/outreach/preview", requirePermission('outreach.read'), outreachBody, (req, res) => {
    try {
      res.json(previewOutreach(req.body));
    } catch (error) {
      if (error instanceof OutreachValidationError || error?.code === 'VALIDATION') {
        return res.status(422).json({ error: error.message, details: error.details || [] });
      }
      console.error("[admin] outreach preview failed:", error?.message || error);
      return res.status(500).json({ error: "La prévisualisation Outreach est temporairement indisponible." });
    }
  });

  api.post("/outreach/simulate", requirePermission('outreach.simulate'), outreachBody, async (req, res) => {
    try {
      const result = simulateOutreach(req.body, {
        suppressedEmails: Array.isArray(req.body?.suppressedEmails) ? req.body.suppressedEmails : [],
      });
      await audit(req, 'outreach.simulated', 'outreach_simulation', result.simulationId, {
        totalRows: result.summary.totalRows,
        validCount: result.summary.validCount,
        invalidCount: result.summary.invalidCount,
        duplicateCount: result.summary.duplicateCount,
        suppressedCount: result.summary.suppressedCount,
      });
      return res.json(result);
    } catch (error) {
      if (error instanceof OutreachValidationError || error?.code === 'VALIDATION') {
        return res.status(422).json({ error: error.message, details: error.details || [] });
      }
      console.error("[admin] outreach simulation failed:", error?.message || error);
      return res.status(500).json({ error: "La simulation Outreach est temporairement indisponible." });
    }
  });

  api.get("/dashboard", requireAnyPermission(['leads.read', 'bookings.read', 'calendar.read', 'customers.read', 'finance.read', 'fleet.read', 'reports.read']), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Le tableau de bord est indisponible jusqu’à la configuration de DATABASE_URL." });
    try {
      const permissions = permissionsForRole(req.adminRole);
      res.json(await getAdminDashboard({ permissions }));
    } catch (error) {
      console.error("[admin] dashboard failed:", error.message);
      res.status(503).json({ error: "Le tableau de bord est temporairement indisponible." });
    }
  });

  api.get("/search", requireAnyPermission(['leads.read', 'bookings.read', 'customers.read', 'finance.read', 'reports.read']), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "La recherche est indisponible jusqu’à la configuration de DATABASE_URL." });
    try {
      res.json(await searchAdminRecords({ ...req.query, permissions: permissionsForRole(req.adminRole) }));
    } catch (error) {
      console.error("[admin] global search failed:", error.message);
      res.status(503).json({ error: "La recherche est temporairement indisponible." });
    }
  });

  api.get("/fleet", requirePermission('fleet.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "La flotte est indisponible jusqu’à la configuration de la base de données." });
    try { res.json(await listCrmFleetVehicles()); }
    catch (error) { console.error("[admin] fleet list failed:", error.message); res.status(503).json({ error: "La flotte est temporairement indisponible. Vérifiez que la migration 008 a été appliquée." }); }
  });

  api.patch("/fleet/:publicId", requirePermission('fleet.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "La flotte est indisponible jusqu’à la configuration de la base de données." });
    try {
      const vehicle = await updateCrmFleetVehicle(req.params.publicId, req.body);
      if (!vehicle) return res.status(404).json({ error: "Véhicule introuvable." });
      await audit(req, 'fleet.vehicle_updated', 'fleet_vehicle', vehicle.publicId, { fields: Object.keys(req.body || {}) });
      res.json(vehicle);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] fleet update failed:", error.message); res.status(503).json({ error: "La fiche véhicule n’a pas pu être mise à jour." });
    }
  });

  api.post("/fleet/:publicId/maintenance", requirePermission('fleet.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "La flotte est indisponible." });
    try {
      const entry = await addFleetMaintenance(req.params.publicId, req.body, req.adminUserId);
      if (!entry) return res.status(404).json({ error: "Véhicule introuvable." });
      await audit(req, 'fleet.maintenance_added', 'fleet_maintenance', entry.publicId, { vehiclePublicId: entry.vehiclePublicId, category: entry.category });
      res.status(201).json(entry);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] maintenance create failed:", error.message); res.status(503).json({ error: "Le journal de maintenance est temporairement indisponible." });
    }
  });

  api.get("/customers", requirePermission('customers.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable until DATABASE_URL is configured." });
    try { res.json(await listCustomers(req.query)); }
    catch (error) { console.error("[admin] customer list failed:", error.message); res.status(503).json({ error: "Customer management is temporarily unavailable." }); }
  });

  api.get("/customers/options", requirePermission('quotes.read'), async (_req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer options are unavailable." });
    try { res.json({ customers: await listCustomerOptions() }); }
    catch (error) { console.error("[admin] customer options failed:", error.message); res.status(503).json({ error: "Customer options are temporarily unavailable." }); }
  });

  api.post("/customers", requirePermission('customers.write'), express.json({ limit: "20kb" }), async (req, res) => {
    try {
      if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable." });
      const customer = await createCustomer(req.body);
      await audit(req, 'customer.created', 'customer', customer.publicId, { fields: Object.keys(req.body || {}) });
      res.status(201).json(customer);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] customer create failed:", error.message); res.status(503).json({ error: "Customer could not be created." });
    }
  });

  api.patch("/customers/:publicId", requirePermission('customers.write'), express.json({ limit: "20kb" }), async (req, res) => {
    try {
      if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable." });
      const customer = await updateCustomer(req.params.publicId, req.body);
      if (!customer) return res.status(404).json({ error: "Customer not found." });
      await audit(req, 'customer.updated', 'customer', customer.publicId, { fields: Object.keys(req.body || {}) });
      res.json(customer);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] customer update failed:", error.message); res.status(503).json({ error: "Customer could not be updated." });
    }
  });

  api.delete("/customers", requirePermission('finance.delete'), express.json({ limit: "30kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteCustomers(req.body.publicIds);
      await audit(req, 'customer.bulk_deleted', 'customer', null, { ...confirmation, count: result.deleted.length, deleted: result.deleted, deletedProformas: result.deletedProformas, deletedInvoices: result.deletedInvoices });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] customer bulk delete failed:", error.message); res.status(503).json({ error: "Customers could not be deleted." });
    }
  });

  api.delete("/customers/:publicId", requirePermission('finance.delete'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteCustomer(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Customer not found." });
      await audit(req, 'customer.deleted', 'customer', result.publicId, { ...confirmation, deletedProformas: result.deletedProformas, deletedInvoices: result.deletedInvoices });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] customer delete failed:", error.message); res.status(503).json({ error: "Customer could not be deleted." });
    }
  });

  api.get("/customers/:publicId", requirePermission('customers.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Customer management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await getCustomer(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Customer not found." });
      res.json(result);
    } catch (error) { console.error("[admin] customer detail failed:", error.message); res.status(503).json({ error: "Customer management is temporarily unavailable." }); }
  });

  api.get("/proformas", requirePermission('quotes.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try { res.json(await listProformas(req.query)); }
    catch (error) { console.error("[admin] proforma list failed:", error.message); res.status(503).json({ error: "Proformas are temporarily unavailable." }); }
  });
  api.get("/proformas/:publicId", requirePermission('quotes.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try { const proforma = await getProforma(req.params.publicId); if (!proforma) return res.status(404).json({ error: "Proforma not found." }); res.json(proforma); }
    catch (error) { console.error("[admin] proforma detail failed:", error.message); res.status(503).json({ error: "Proforma is temporarily unavailable." }); }
  });
  api.post("/proformas/:publicId/public-link", requirePermission('quotes.write'), express.json({ limit: "2kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proforma sharing is unavailable." });
    try {
      const link = await issuePublicQuoteLink(req.params.publicId, { expiryDays: req.body?.expiryDays, actorId: req.adminUserId });
      if (!link) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'quote.public_link_issued', 'proforma', link.proformaPublicId, { expiresAt: link.expiresAt });
      res.status(201).json(link);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] public quote link issue failed:", error.message);
      res.status(503).json({ error: "A public quote link could not be created." });
    }
  });
  api.delete("/proformas/:publicId/public-link", requirePermission('quotes.write'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proforma sharing is unavailable." });
    try {
      const result = await revokePublicQuoteLink(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'quote.public_link_revoked', 'proforma', req.params.publicId, { revoked: result.revoked });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] public quote link revoke failed:", error.message);
      res.status(503).json({ error: "The public quote link could not be revoked." });
    }
  });
  api.delete("/proformas", requirePermission('finance.delete'), express.json({ limit: "30kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteProformas(req.body.publicIds);
      await audit(req, 'proforma.bulk_deleted', 'proforma', null, { ...confirmation, count: result.deleted.length, deleted: result.deleted, deletedInvoices: result.deletedInvoices });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] proforma bulk delete failed:", error.message); res.status(503).json({ error: "Proformas could not be deleted." });
    }
  });
  api.delete("/proformas/:publicId", requirePermission('finance.delete'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteProforma(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'proforma.deleted', 'proforma', result.publicId, { ...confirmation, deletedInvoices: result.invoicePublicIds });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] proforma delete failed:", error.message); res.status(503).json({ error: "Proforma could not be deleted." });
    }
  });
  api.post("/proformas", requirePermission('quotes.write'), express.json({ limit: "50kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try { const proforma = await createProforma(req.body, req.adminUserId); await audit(req, 'proforma.created', 'proforma', proforma.publicId, { proformaNumber: proforma.proformaNumber }); res.status(201).json(proforma); }
    catch (error) { if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] }); console.error("[admin] proforma create failed:", error.message); res.status(503).json({ error: "Proforma could not be created." }); }
  });
  api.post("/proformas/:publicId/lines", requirePermission('quotes.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await addProformaLine(req.params.publicId, req.body, req.adminUserId);
      if (!proforma) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'proforma.prestation_added', 'proforma', proforma.publicId, { lineCount: proforma.lines.length });
      res.status(201).json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] proforma prestation failed:", error.message);
      res.status(503).json({ error: "Prestation could not be added." });
    }
  });
  api.patch("/proformas/:publicId/lines/:linePublicId", requirePermission('quotes.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await updateProformaLine(req.params.publicId, req.params.linePublicId, req.body, req.adminUserId);
      if (proforma === null) return res.status(404).json({ error: "Proforma not found." });
      if (proforma === undefined) return res.status(404).json({ error: "Prestation not found." });
      await audit(req, 'proforma.prestation_updated', 'proforma', proforma.publicId, { lineCount: proforma.lines.length, linePublicId: req.params.linePublicId });
      res.json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] prestation update failed:", error.message);
      res.status(503).json({ error: "Prestation could not be updated." });
    }
  });
  api.delete("/proformas/:publicId/lines/:linePublicId", requirePermission('quotes.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await deleteProformaLine(req.params.publicId, req.params.linePublicId, req.adminUserId);
      if (proforma === null) return res.status(404).json({ error: "Proforma not found." });
      if (proforma === undefined) return res.status(404).json({ error: "Prestation not found." });
      await audit(req, 'proforma.prestation_deleted', 'proforma', proforma.publicId, { lineCount: proforma.lines.length, linePublicId: req.params.linePublicId });
      res.json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] prestation delete failed:", error.message);
      res.status(503).json({ error: "Prestation could not be deleted." });
    }
  });
  api.post("/proformas/:publicId/lines/:linePublicId/duplicate", requirePermission('quotes.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await duplicateProformaLine(req.params.publicId, req.params.linePublicId, req.adminUserId);
      if (proforma === null) return res.status(404).json({ error: "Proforma not found." });
      if (proforma === undefined) return res.status(404).json({ error: "Prestation not found." });
      await audit(req, 'proforma.prestation_duplicated', 'proforma', proforma.publicId, { lineCount: proforma.lines.length, duplicatedLinePublicId: req.params.linePublicId });
      res.status(201).json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] prestation duplication failed:", error.message);
      res.status(503).json({ error: "Prestation could not be duplicated." });
    }
  });
  api.patch("/proformas/:publicId/performed", requirePermission('quotes.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await markProformaPerformed(req.params.publicId, req.adminUserId);
      if (!proforma) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'proforma.performed', 'proforma', proforma.publicId, { lineCount: proforma.lines.length });
      res.json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] proforma performed failed:", error.message);
      res.status(503).json({ error: "Performance status could not be updated." });
    }
  });
  api.patch("/proformas/:publicId/validate", requirePermission('quotes.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try {
      const proforma = await validateAndNumberProforma(req.params.publicId, req.adminUserId);
      if (!proforma) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'proforma.validated', 'proforma', proforma.publicId, { proformaNumber: proforma.proformaNumber });
      res.json(proforma);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] proforma validation failed:", error.message);
      res.status(503).json({ error: "Proforma could not be validated." });
    }
  });

  api.patch("/proformas/:publicId/status", requirePermission('quotes.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Proformas are unavailable." });
    try { const proforma = await updateProformaStatus(req.params.publicId, req.body?.status, req.adminUserId); if (!proforma) return res.status(404).json({ error: "Proforma not found." }); await audit(req, 'proforma.status_updated', 'proforma', proforma.publicId, { status: proforma.status }); res.json(proforma); }
    catch (error) { if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] }); console.error("[admin] proforma status failed:", error.message); res.status(503).json({ error: "Proforma status could not be updated." }); }
  });

  api.get("/tax-rules", requirePermission('finance.read'), async (_req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Tax rules are unavailable." });
    try { res.json(await listTaxRules()); }
    catch (error) { console.error("[admin] tax rule list failed:", error.message); res.status(503).json({ error: "Tax rules are temporarily unavailable." }); }
  });
  api.post("/tax-rules", requirePermission('finance.write'), express.json({ limit: "30kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Tax rules are unavailable." });
    try {
      const rule = await createTaxRule(req.body, req.adminUserId);
      await audit(req, 'tax_rule.created', 'tax_rule_version', rule.publicId, { versionLabel: rule.versionLabel, effectiveOn: rule.effectiveOn });
      res.status(201).json(rule);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] tax rule create failed:", error.message); res.status(503).json({ error: "Tax rule could not be saved." });
    }
  });
  api.get("/invoice-sequences", requirePermission('finance.read'), async (_req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoice sequences are unavailable." });
    try { res.json({ sequences: await getInvoiceSequences() }); }
    catch (error) { console.error("[admin] invoice sequence list failed:", error.message); res.status(503).json({ error: "Invoice sequences are temporarily unavailable." }); }
  });
  api.post("/invoice-sequences", requirePermission('finance.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoice sequences are unavailable." });
    try {
      const sequence = await initializeInvoiceCounter(req.body?.year, req.body?.lastNumber);
      await audit(req, 'invoice_sequence.initialized', 'invoice_sequence', String(sequence.year), { lastNumber: sequence.lastNumber });
      res.status(201).json(sequence);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] invoice sequence initialize failed:", error.message); res.status(503).json({ error: "Invoice sequence could not be initialized." });
    }
  });
  api.get("/invoices", requirePermission('finance.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try { res.json(await listInvoices(req.query)); }
    catch (error) { console.error("[admin] invoice list failed:", error.message); res.status(503).json({ error: "Invoices are temporarily unavailable." }); }
  });
  api.get("/invoices/:publicId", requirePermission('finance.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try { const invoice = await getInvoice(req.params.publicId); if (!invoice) return res.status(404).json({ error: "Invoice not found." }); res.json(invoice); }
    catch (error) { if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] }); console.error("[admin] invoice detail failed:", error.message); res.status(503).json({ error: "Invoice is temporarily unavailable." }); }
  });
  api.patch("/invoices/:publicId/status", requirePermission('finance.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try {
      const invoice = await updateInvoiceStatus(req.params.publicId, req.body?.status);
      if (!invoice) return res.status(404).json({ error: "Invoice not found." });
      await audit(req, 'invoice.status_changed', 'invoice', invoice.publicId, { status: invoice.status });
      res.json(invoice);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] invoice status update failed:", error.message); res.status(503).json({ error: "Invoice status could not be changed." });
    }
  });
  api.delete("/invoices", requirePermission('finance.delete'), express.json({ limit: "30kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteInvoices(req.body.publicIds);
      await audit(req, 'invoice.bulk_deleted', 'invoice', null, { ...confirmation, count: result.deleted.length, deleted: result.deleted });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] invoice bulk delete failed:", error.message); res.status(503).json({ error: "Invoices could not be deleted." });
    }
  });
  api.delete("/invoices/:publicId", requirePermission('finance.delete'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deleteInvoice(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Invoice not found." });
      await audit(req, 'invoice.deleted', 'invoice', result.publicId, confirmation);
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] invoice delete failed:", error.message); res.status(503).json({ error: "Invoice could not be deleted." });
    }
  });
  api.post("/proformas/:publicId/invoice", requirePermission('finance.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Invoices are unavailable." });
    try {
      const invoice = await createInvoiceFromProforma(req.params.publicId, req.adminUserId);
      if (!invoice) return res.status(404).json({ error: "Proforma not found." });
      await audit(req, 'invoice.created', 'invoice', invoice.publicId, { invoiceReference: invoice.invoiceReference, proformaPublicId: invoice.proformaPublicId });
      res.status(201).json(invoice);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] invoice conversion failed:", error.message); res.status(503).json({ error: "Invoice could not be created." });
    }
  });
  api.get("/invoices/:publicId/payments", requirePermission('finance.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Payments are unavailable." });
    try { res.json(await listPayments(req.params.publicId)); }
    catch (error) { if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] }); console.error("[admin] payment list failed:", error.message); res.status(503).json({ error: "Payments are temporarily unavailable." }); }
  });
  api.post("/invoices/:publicId/payments", requirePermission('finance.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Payments are unavailable." });
    try {
      const payment = await addPayment(req.params.publicId, req.body, req.adminUserId);
      if (!payment) return res.status(404).json({ error: "Invoice not found." });
      await audit(req, `invoice.${payment.entryType}_recorded`, 'invoice', req.params.publicId, { paymentPublicId: payment.publicId, amountMad: payment.amountMad });
      res.status(201).json(payment);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] payment create failed:", error.message); res.status(503).json({ error: "Payment could not be recorded." });
    }
  });
  api.delete("/invoices/:publicId/payments/:paymentPublicId", requirePermission('finance.delete'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Payments are unavailable." });
    try {
      const confirmation = validateDestructiveRequest(req.body);
      const result = await deletePayment(req.params.publicId, req.params.paymentPublicId);
      if (!result) return res.status(404).json({ error: "Payment not found." });
      await audit(req, 'payment.deleted', 'payment', result.paymentPublicId, { ...confirmation, invoicePublicId: result.invoicePublicId });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] payment delete failed:", error.message); res.status(503).json({ error: "Payment could not be deleted." });
    }
  });

  api.get("/bookings", requirePermission('bookings.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Bookings are unavailable until DATABASE_URL is configured." });
    try {
      res.json(await listBookings(req.query));
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] booking list failed:", error.message);
      res.status(503).json({ error: "Bookings are temporarily unavailable." });
    }
  });

  api.get("/bookings/:publicId", requirePermission('bookings.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Bookings are unavailable until DATABASE_URL is configured." });
    try {
      const result = await getBooking(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Booking not found." });
      res.json(result);
    } catch (error) {
      console.error("[admin] booking detail failed:", error.message);
      res.status(503).json({ error: "The booking is temporarily unavailable." });
    }
  });

  api.post("/bookings", requirePermission('bookings.write'), express.json({ limit: "50kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Bookings are unavailable until DATABASE_URL is configured." });
    if (!requireBookingOverride(req, res, req.body)) return;
    const staticTourId = req.body?.staticTourId || req.body?.tourId;
    const staticTour = staticTourById(staticTourId);
    if (!staticTour) return res.status(422).json({ error: "The selected tour product is not available.", details: ["Choose a tour from the known public catalog."] });
    try {
      const result = await createBooking(req.body, { staticTour, actor: bookingActor(req), overrideReason: overrideReasonFrom(req.body) });
      if (result?.error) return res.status(422).json(result);
      res.status(result?.duplicate ? 200 : 201).json(result);
    } catch (error) {
      return sendBookingException(res, error, "The booking could not be created.");
    }
  });

  api.patch("/bookings/:publicId/status", requirePermission('bookings.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Bookings are unavailable until DATABASE_URL is configured." });
    if (!requireBookingOverride(req, res, req.body)) return;
    try {
      const result = await updateBookingStatus(req.params.publicId, req.body?.status, {
        actor: bookingActor(req),
        reason: req.body?.reason,
        overrideReason: overrideReasonFrom(req.body),
      });
      if (!result) return res.status(404).json({ error: "Booking not found." });
      if (result.error) return res.status(422).json(result);
      res.json(result);
    } catch (error) {
      return sendBookingException(res, error, "The booking status could not be updated.");
    }
  });

  api.put("/bookings/:publicId/resources", requirePermission('bookings.write'), express.json({ limit: "50kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Bookings are unavailable until DATABASE_URL is configured." });
    if (!requireBookingOverride(req, res, req.body)) return;
    try {
      const result = await replaceBookingResources(req.params.publicId, req.body?.resources, {
        actor: bookingActor(req),
        overrideReason: overrideReasonFrom(req.body),
      });
      if (!result) return res.status(404).json({ error: "Booking not found." });
      if (result.error) return res.status(422).json(result);
      res.json(result);
    } catch (error) {
      return sendBookingException(res, error, "The booking resources could not be saved.");
    }
  });

  api.get("/calendar", requirePermission('calendar.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "The operations calendar is unavailable until DATABASE_URL is configured." });
    try {
      res.json(await listCalendarEvents(req.query));
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] calendar list failed:", error.message);
      res.status(503).json({ error: "The operations calendar is temporarily unavailable." });
    }
  });

  api.get("/notifications/outbox", requirePermission('notifications.read'), async (req, res) => {
    if (!isDatabaseConfigured()) {
      return res.status(503).json({ error: "Notification delivery status is unavailable until DATABASE_URL is configured." });
    }
    try {
      res.json(await listNotificationOutbox(req.query));
    } catch (error) {
      console.error("[admin] notification outbox list failed:", error.message);
      res.status(503).json({ error: "Notification delivery status is temporarily unavailable." });
    }
  });

  api.get("/audit", requirePermission('reports.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Audit history is unavailable until DATABASE_URL is configured." });
    try {
      res.json(await listAuditEvents(req.query));
    } catch (error) {
      console.error("[admin] audit list failed:", error.message);
      res.status(503).json({ error: "Audit history is temporarily unavailable." });
    }
  });

  api.get("/staff", requirePermission('staff.read'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Staff directory is unavailable until DATABASE_URL is configured." });
    try {
      res.json({ staff: await listStaffUsers() });
    } catch (error) {
      console.error("[admin] staff list failed:", error.message);
      res.status(503).json({ error: "Staff directory is temporarily unavailable." });
    }
  });
  api.get("/leads", requirePermission('leads.read'), async (req, res) => {
    if (!isDatabaseConfigured()) {
      res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
      return;
    }
    try {
      res.json(await listLeads(req.query));
    } catch (error) {
      console.error("[admin] lead list failed:", error.message);
      res.status(503).json({ error: "The lead inbox is temporarily unavailable." });
    }
  });

  api.post("/leads", requirePermission('leads.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await createManualLead(req.body, req.adminUser);
      await audit(req, 'lead.created_manually', 'lead', result.publicId, { source: 'manual' });
      res.status(201).json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] manual lead creation failed:", error.message);
      res.status(503).json({ error: "The lead could not be created." });
    }
  });

  api.get("/leads/statuses", requirePermission('leads.read'), (req, res) => res.json({ statuses: STATUSES }));

  api.get("/leads/:publicId", requirePermission('leads.read'), async (req, res) => {
    if (!isDatabaseConfigured()) {
      res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
      return;
    }
    try {
      const result = await getLead(req.params.publicId);
      if (!result) return res.status(404).json({ error: "Lead not found." });
      res.json(result);
    } catch (error) {
      console.error("[admin] lead detail failed:", error.message);
      res.status(503).json({ error: "The lead is temporarily unavailable." });
    }
  });

  api.patch("/leads/:publicId", requirePermission('leads.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await updateLead(req.params.publicId, req.body, req.adminUser);
      if (!result) return res.status(404).json({ error: "Lead not found." });
      await audit(req, 'lead.updated', 'lead', req.params.publicId, { fields: Object.keys(req.body || {}) });
      res.json(result);
    } catch (error) {
      if (error?.code === 'VALIDATION') return res.status(422).json({ error: error.message, details: error.details || [] });
      console.error("[admin] lead edit failed:", error.message);
      res.status(503).json({ error: "The lead could not be updated." });
    }
  });

  api.patch("/leads/:publicId/status", requirePermission('leads.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await updateLeadStatus(req.params.publicId, req.body?.status, req.adminUser, req.adminUserId);
      if (result?.error) return res.status(422).json(result);
      if (!result) return res.status(404).json({ error: "Lead not found." });
      await audit(req, 'lead.status_changed', 'lead', req.params.publicId, { status: result.status, changed: result.changed });
      res.json(result);
    } catch (error) {
      console.error("[admin] lead status update failed:", error.message);
      res.status(503).json({ error: "The lead could not be updated." });
    }
  });

  api.post("/leads/:publicId/notes", requirePermission('leads.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await addLeadNote(req.params.publicId, req.body?.note, req.adminUser);
      if (result?.error) return res.status(422).json(result);
      if (!result) return res.status(404).json({ error: "Lead not found." });
      await audit(req, 'lead.note_added', 'lead', req.params.publicId);
      res.status(201).json(result);
    } catch (error) {
      console.error("[admin] lead note failed:", error.message);
      res.status(503).json({ error: "The note could not be saved." });
    }
  });

  api.patch("/leads/:publicId/assignment", requirePermission('leads.write'), express.json({ limit: "10kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await assignLead(req.params.publicId, req.body?.staffUserId, req.adminUser);
      if (result?.error) return res.status(422).json(result);
      if (!result) return res.status(404).json({ error: "Lead not found." });
      await audit(req, 'lead.assignment_changed', 'lead', req.params.publicId, { assignedTo: result.assignedTo });
      res.json(result);
    } catch (error) {
      console.error("[admin] lead assignment failed:", error.message);
      res.status(503).json({ error: "The lead assignment could not be saved." });
    }
  });

  api.post("/leads/archive", requirePermission('leads.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await softDeleteLeads(req.body?.publicIds, req.adminUser);
      for (const publicId of result.deleted) await audit(req, 'lead.archived', 'lead', publicId);
      res.json(result);
    } catch (error) {
      console.error("[admin] lead archive failed:", error.message);
      res.status(503).json({ error: "The selected leads could not be archived." });
    }
  });

  api.delete("/leads", requirePermission('leads.write'), express.json({ limit: "20kb" }), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await softDeleteLeads(req.body?.publicIds, req.adminUser);
      for (const publicId of result.deleted) await audit(req, 'lead.archived', 'lead', publicId);
      res.json(result);
    } catch (error) {
      console.error("[admin] lead archive failed:", error.message);
      res.status(503).json({ error: "The selected leads could not be archived." });
    }
  });

  api.delete("/leads/:publicId", requirePermission('leads.write'), async (req, res) => {
    if (!isDatabaseConfigured()) return res.status(503).json({ error: "Lead management is unavailable until DATABASE_URL is configured." });
    try {
      const result = await softDeleteLeads([req.params.publicId], req.adminUser);
      if (!result.deleted.length) return res.status(404).json({ error: "Lead not found." });
      await audit(req, 'lead.archived', 'lead', req.params.publicId);
      res.json(result);
    } catch (error) {
      console.error("[admin] lead archive failed:", error.message);
      res.status(503).json({ error: "The lead could not be archived." });
    }
  });

  const ownerOrAdmin = requirePermission('admin.tools');

  api.get("/content", ownerOrAdmin, (req, res) => {
    reloadFromDisk({ force: true });
    res.json({
      keys: ssr.getContentKeys().map((key) => ({
        key,
        overridden: has(store.data, key),
        updatedAt: store.updatedAt[key] || null,
      })),
      images: ssr.getImageLibrary(),
      languages: ssr.SUPPORTED_LANGUAGES,
      routes: Object.fromEntries(ssr.SUPPORTED_LANGUAGES.map((lang) => [lang, ssr.getRoutePaths(lang)])),
    });
  });

  api.get("/content/:key", ownerOrAdmin, (req, res) => {
    reloadFromDisk({ force: true });
    const { key } = req.params;
    if (!knownKeys().has(key)) {
      res.status(404).json({ error: `Unknown content key "${key}".` });
      return;
    }
    const overridden = has(store.data, key);
    res.json({
      key,
      overridden,
      updatedAt: store.updatedAt[key] || null,
      value: overridden ? store.data[key] : ssr.getContentDefaults(key),
    });
  });

  api.put("/content/:key", ownerOrAdmin, express.json({ limit: "15mb" }), async (req, res) => {
    const { key } = req.params;
    if (!knownKeys().has(key)) {
      res.status(404).json({ error: `Unknown content key "${key}".` });
      return;
    }
    if (!req.body || !has(req.body, "value")) {
      res.status(400).json({ error: 'Expected a JSON body with a "value" field.' });
      return;
    }
    const sanitized = { changed: false };
    const value = sanitizeHtmlFields(req.body.value, sanitized);
    const errors = validateValue(key, value);
    if (errors.length) {
      res.status(422).json({ error: "Validation failed.", details: errors.slice(0, 50) });
      return;
    }
    const [status, body] = await serialized(async () => {
      reloadFromDisk({ force: true });
      const now = new Date().toISOString();
      return commit({
        version: 1,
        data: { ...store.data, [key]: value },
        updatedAt: { ...store.updatedAt, [key]: now },
      });
    });
    res
      .status(status)
      .json(status === 200 ? { ...body, updatedAt: store.updatedAt[key], ...(sanitized.changed ? { sanitized: true, value } : {}) } : body);
  });

  api.delete("/content/:key", ownerOrAdmin, async (req, res) => {
    const { key } = req.params;
    const [status, body] = await serialized(async () => {
      reloadFromDisk({ force: true });
      if (!has(store.data, key)) return [200, { ok: true, checkedPages: 0 }];
      const data = { ...store.data };
      const updatedAt = { ...store.updatedAt };
      delete data[key];
      delete updatedAt[key];
      return commit({ version: 1, data, updatedAt });
    });
    res.status(status).json(body);
  });

  api.get("/media", ownerOrAdmin, async (req, res) => {
    const names = (await fsp.readdir(uploadsDir)).filter((name) => UPLOAD_NAME_PATTERN.test(name));
    const files = await Promise.all(
      names.map(async (name) => {
        const stat = await fsp.stat(path.join(uploadsDir, name));
        return { name, url: `/uploads/${name}`, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
    );
    files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ files });
  });

  api.post("/media", ownerOrAdmin, express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), async (req, res) => {
    const buffer = req.body;
    const type = Buffer.isBuffer(buffer) ? detectImageType(buffer) : null;
    if (!type) {
      res.status(415).json({ error: "Only JPEG, PNG, GIF, WebP and AVIF images can be uploaded." });
      return;
    }
    const name = `${sanitizeBaseName(req.query.name)}-${crypto.randomBytes(3).toString("hex")}.${type}`;
    await fsp.writeFile(path.join(uploadsDir, name), buffer, { flag: "wx" });
    res.status(201).json({ name, url: `/uploads/${name}`, size: buffer.length });
  });

  api.delete("/media/:name", ownerOrAdmin, async (req, res) => {
    const { name } = req.params;
    if (!UPLOAD_NAME_PATTERN.test(name)) {
      res.status(400).json({ error: "Invalid file name." });
      return;
    }
    reloadFromDisk({ force: true });
    if (JSON.stringify(store.data).includes(`/uploads/${name}`)) {
      res.status(409).json({ error: "This image is still used by the website content. Remove it from the content first." });
      return;
    }
    try {
      await fsp.unlink(path.join(uploadsDir, name));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    res.json({ ok: true });
  });

  api.get("/backups", ownerOrAdmin, async (req, res) => {
    res.json({ backups: await listBackups() });
  });

  api.post("/backups/:name/restore", ownerOrAdmin, async (req, res) => {
    const { name } = req.params;
    if (!BACKUP_NAME_PATTERN.test(name)) {
      res.status(400).json({ error: "Invalid backup name." });
      return;
    }
    let candidate;
    try {
      candidate = JSON.parse(await fsp.readFile(path.join(backupsDir, name), "utf8"));
    } catch {
      res.status(404).json({ error: "Backup not found or unreadable." });
      return;
    }
    const [status, body] = await serialized(() => replaceAll(candidate));
    res.status(status).json(body);
  });

  api.get("/export", ownerOrAdmin, (req, res) => {
    reloadFromDisk({ force: true });
    const date = new Date().toISOString().slice(0, 10);
    res.set("Content-Disposition", `attachment; filename="yassinetravel-content-${date}.json"`);
    res.type("application/json").send(JSON.stringify(store, null, 2));
  });

  api.post("/import", ownerOrAdmin, express.json({ limit: "30mb" }), async (req, res) => {
    const [status, body] = await serialized(() => replaceAll(req.body));
    res.status(status).json(body);
  });

  api.get("/git/status", ownerOrAdmin, async (req, res) => {
    if (gitPushEnabled && github && !github.invalid) {
      try {
        const { changes } = await githubDiff();
        res.json({ available: true, branch: github.branch, remote: github.repo, changes: changes.length, ahead: 0 });
      } catch (error) {
        res.json({ available: false, reason: error.message });
      }
      return;
    }
    const info = await gitInfo();
    if (!info.available) {
      res.json({ available: false, reason: info.reason });
      return;
    }
    const pending = await gitPending(info).catch(() => ({ changes: 0, ahead: null }));
    res.json({ available: true, branch: info.branch, remote: info.remote, ...pending });
  });

  api.post("/git/push", ownerOrAdmin, express.json({ limit: "10kb" }), async (req, res) => {
    // Serialized with saves so a half-written overrides file is never committed.
    const [status, body] = await serialized(() => pushContent(req.adminUser, req.body?.message));
    res.status(status).json(body);
  });

  api.use((req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // eslint-disable-next-line no-unused-vars
  api.use((error, req, res, next) => {
    const status = error.status || error.statusCode || 500;
    if (status >= 500) console.error("[admin] API error:", error);
    res.status(status).json({ error: status === 413 ? "Request is too large." : status >= 500 ? "Server error." : error.message });
  });

  app.use("/api/admin", api);

  return {
    contentScriptTag() {
      return contentHash ? `<script src="/__content.js?v=${contentHash}"></script>` : "";
    },
  };
}
