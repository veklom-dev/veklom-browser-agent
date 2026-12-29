// Filesystem confinement: allow-listed roots, symlink/junction-safe resolution, secret denylist.
import fs from 'node:fs/promises';
import path from 'node:path';
import { E } from './util.mjs';

const WIN = process.platform === 'win32';
const fold = (p) => (WIN ? p.toLowerCase() : p);

const DENY_SEGMENTS = new Set([
  '.ssh', '.aws', '.gnupg', '.azure', '.kube', '.docker', '.git-credentials',
  '.netrc', '.npmrc', '.pypirc', 'user data', '$recycle.bin', 'system volume information',
]);
const DENY_NAME_PATTERNS = [
  /^\.env(\..*)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|pfx|p12|kdbx|ppk|jks|keystore)$/i,
  /^(secrets?|credentials?)(\.[a-z0-9]+)?$/i,
  /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i,
];

export function isInside(root, candidate) {
  const r = fold(root).replace(/[\\/]+$/, '');
  const c = fold(candidate);
  return c === r || c.startsWith(r + path.sep);
}

async function realpathSafe(p) {
  return fs.realpath(p).then(
    (r) => r,
    () => null
  );
}

export class PathPolicy {
  /** @param {string[]} roots  @param {string[]} protectedDirs absolute dirs that are never accessible (bridge home) */
  constructor(roots, protectedDirs = []) {
    this.rootsInput = roots;
    this.protectedInput = protectedDirs;
    this.roots = [];
    this.protectedDirs = [];
  }

  async init() {
    this.roots = [];
    for (const r of this.rootsInput) {
      const rp = await realpathSafe(path.resolve(r));
      if (rp) this.roots.push(rp);
    }
    this.protectedDirs = [];
    for (const d of this.protectedInput) {
      const rp = (await realpathSafe(path.resolve(d))) || path.resolve(d);
      this.protectedDirs.push(rp);
    }
  }

  /**
   * Resolve `input` to a real absolute path inside an allowed root.
   * mustExist=false permits a not-yet-created leaf (parent must exist and be inside a root).
   */
  async resolve(input, { mustExist = true } = {}) {
    if (typeof input !== 'string' || input.length === 0 || input.length > 1024) throw E.invalid('path must be a non-empty string (max 1024 chars).');
    if (input.includes('\u0000')) throw E.invalid('path contains NUL.');
    if (WIN) {
      if (input.startsWith('\\\\') || input.startsWith('//')) throw E.policy('UNC and device paths are not allowed.');
      if (/^[a-zA-Z]:(?![\\/])/.test(input)) throw E.policy('Drive-relative paths are not allowed; use an absolute path.');
      if (input.slice(2).includes(':')) throw E.policy('Alternate data streams are not allowed.');
    }
    if (!path.isAbsolute(input)) throw E.policy('Only absolute paths are allowed.');
    if (this.roots.length === 0) throw E.policy('No allowed roots are configured. Add one with: vbridge config roots add <dir>');

    const abs = path.resolve(input);
    let real = await realpathSafe(abs);
    if (!real) {
      // Containment is judged BEFORE existence is reported, so paths outside the roots never reveal whether they exist.
      let anc = abs;
      let rest = [];
      let ancReal = null;
      for (;;) {
        ancReal = await realpathSafe(anc);
        if (ancReal) break;
        const up = path.dirname(anc);
        if (up === anc) break;
        rest.unshift(path.basename(anc));
        anc = up;
      }
      const projected = ancReal ? path.join(ancReal, ...rest) : abs;
      if (!this.roots.some((r) => isInside(r, projected))) {
        throw E.policy('Path is outside the allowed roots.', { allowedRoots: this.roots });
      }
      if (mustExist) throw E.invalid(`Path does not exist: ${abs}`, { path: abs });
      if (rest.length > 1) throw E.invalid(`Parent directory does not exist: ${path.dirname(abs)}`);
      real = projected;
    }

    const root = this.roots.find((r) => isInside(r, real));
    if (!root) throw E.policy(`Path is outside the allowed roots: ${real}`, { allowedRoots: this.roots });
    for (const pd of this.protectedDirs) {
      if (isInside(pd, real)) throw E.policy('That location is protected by the bridge.');
    }

    const rel = path.relative(root, real);
    for (const seg of rel.split(path.sep).filter(Boolean)) {
      if (DENY_SEGMENTS.has(seg.toLowerCase())) throw E.policy(`Access to "${seg}" is blocked (credential / profile location).`);
      if (DENY_NAME_PATTERNS.some((re) => re.test(seg))) throw E.policy(`Access to "${seg}" is blocked (secret or reserved name).`);
    }
    return real;
  }

  /** True when a directory entry name must be hidden from listings. */
  isDeniedName(name) {
    return DENY_SEGMENTS.has(name.toLowerCase()) || DENY_NAME_PATTERNS.some((re) => re.test(name));
  }
}
