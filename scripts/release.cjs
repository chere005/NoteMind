#!/usr/bin/env node
// NoteMind's release lane (`npm run release`): the dtp for this repository. From a clean, pushed-or-pushable main it
//   1. checks the version, the tree and the tag are releasable (never a downgrade, never an existing tag or release), that the
//      signing identity is named in full in NOTEMIND_CODESIGN_IDENTITY (never discovered) and is the installed app's team, and that
//      no save, copy or conversion loses any of a note (test/keep-everything.test.cjs),
//   2. builds the signed app under the shared heavy-build lock and notarizes, staples and packages it (package-update.cjs),
//   3. tags, scans the public tree, pushes main and the tag (the tag push starts the Windows and Linux workflows),
//   4. creates a DRAFT release with both Mac builds and checksums,
//   5. waits for the Windows installer, its blockmap and latest.yml (windows-release.yml uploads them) and for both Linux
//      AppImages with latest-linux.yml and latest-linux-arm64.yml (linux-release.yml uploads them),
//   6. downloads every file of the DRAFT and verifies it as a user or the updater would see it, and only then publishes,
//   7. confirms GitHub's latest-release feed offers the new zip, and
//   8. installs the verified app into /Applications.
// `--mac-only` publishes without waiting for the Windows and Linux files (the release then has no Windows or Linux update feed).
// `--skip-linux` publishes with the Windows files but without the Linux ones (when linux-release.yml failed; no Linux update feed).
// Either flag removes any Linux file that did reach the draft (one CPU's pair) before publishing, since nothing verified it.
// `--resume` continues a run that stopped after the tag was made, using the notarized files in dist: it pushes whatever is not on
// origin, creates the draft or uploads the files it lacks, waits for Windows and Linux, verifies and publishes. A release that is already
// published is verified and installed without being published again.
// `--skip-windows=<branch>[,<branch>]` releases without the named origin/windows/* branch (exact name, e.g. windows/sidebar-fix; repeatable). Without it the
// lane refuses while any origin/windows/* branch has commits that are not in HEAD (they are the Mac's to fold in first). `--resume` never runs that check.
// `--allow-team-change` accepts a signing team other than the installed app's (installed copies then cannot update).
// `--no-install` stops after the feed check. Nothing here runs in a test: every external command goes through `sh`.
'use strict';
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { names, targets } = require('./mac-release.cjs');
const { macTarget } = require('./mac-target.cjs');
const macFiles = version => targets.flatMap(target => {
  const { zip, dmg } = names(version, target);
  return [zip, dmg];
});
const { requireReleaseIdentity, teamOfApp } = require('./mac-signing.cjs');
const { pickUpdate, compareVersions, parseVersion } = require('../src/main/updater.cjs');
const { linuxNames, appImageProblem, feedProblem, readHeader } = require('./package-linux.cjs');

const REPO = 'chere005/NoteMind';
const WINDOWS_WORKFLOW = 'windows-release.yml';
const winNames = version => ({ installer: `NoteMind-${version}-win-x64-setup.exe`, blockmap: `NoteMind-${version}-win-x64-setup.exe.blockmap`, feed: 'latest.yml' });
const LINUX_WORKFLOW = 'linux-release.yml';
const LINUX_ARCHS = ['x64', 'arm64'];
/** Both AppImages and both update feeds, in the order the lane lists them. */
const linuxFiles = version => LINUX_ARCHS.flatMap(arch => { const { appImage, feed } = linuxNames(version, arch); return [appImage, feed]; });
/** The release for a tag, drafts included (gh release view cannot see a draft by tag): { draft, assets: [names] } or null. */
function findRelease({ sh, root, repo, tag }) {
  const listed = sh('gh', ['api', `repos/${repo}/releases?per_page=100`, '--paginate', '--jq', `.[] | select(.tag_name == "${tag}") | {draft, assets: [.assets[].name]}`], { cwd: root }).stdout;
  const found = listed.split('\n').filter(Boolean).map(line => JSON.parse(line));
  return found.length ? found[0] : null;
}

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

class ReleaseError extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

function defaultSh(command, args, { cwd, allowFail = false, input } = {}) {
  const result = cp.spawnSync(command, args, { windowsHide: true, cwd, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFail) throw new ReleaseError(`${path.basename(command)} ${args.slice(0, 3).join(' ')} failed (${result.status}): ${String(result.stderr || result.stdout).trim().slice(0, 2000)}`);
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

const releaseNotes = (version, tag, subject, { windows = true, linux = true } = {}) => `${subject || `NoteMind ${version}`}

## Installing

- **macOS** Open \`NoteMind-${version}-mac-arm64.dmg\` on Apple Silicon or \`NoteMind-${version}-mac-x86_64.dmg\` on Intel and drag NoteMind to Applications. The app is signed with a Developer ID and notarized by Apple. Installed copies update themselves.
${windows ? `- **Windows** (x64) Run \`NoteMind-${version}-win-x64-setup.exe\`. The installer is unsigned. If SmartScreen says "Windows protected your PC", choose More info, then Run anyway. Installed copies update themselves.
` : ''}${linux ? `- **Linux** (x86_64, arm64) Download \`NoteMind-${version}-linux-x86_64.AppImage\` (or \`NoteMind-${version}-linux-arm64.AppImage\` on ARM), make it executable with \`chmod +x NoteMind-${version}-linux-*.AppImage\` and run it. The AppImage is unsigned and updates itself. If it does not start, install FUSE 2 (\`libfuse2t64\`, or \`libfuse2\` before Ubuntu 24.04).
` : ''}
\`NoteMind-${version}-mac-SHA256SUMS.txt\` lists the checksum of each Mac file.
`;

/** The classes of a public-scan RESULT line as counts; a clean scan has none. */
function parseScan(output) {
  const counts = {};
  const line = /RESULT: hits in \d+ class\(es\): (.*)$/m.exec(output);
  if (line) for (const part of line[1].split(', ')) { const [name, count] = part.split('='); counts[name] = Number(count); }
  return counts;
}

/**
 * Why a scan should stop the push. The repository's history carries hits that were accepted when it was published (the owner's
 * name, the owner/by literals), so the tree classes are compared with docs/public-scan-baseline.json instead of with zero.
 * Exit 2 means the scan could not run, which is never a pass.
 */
const SCAN_BASELINE_CLASSES = ['tree', 'literals', 'personal'];
function scanProblems({ status, output, baseline }) {
  if (status === 2 || status === null) return ['the public scan could not run (exit ' + status + ')'];
  const counts = parseScan(output);
  if (status !== 0 && !/RESULT:/.test(output)) return [`the public scan failed without a result (exit ${status})`];
  if (status === 0) return [];
  if (!baseline) return ['docs/public-scan-baseline.json is missing; record the accepted tree, literals and personal counts after reviewing a scan'];
  // License attributions identify their copyright holders. Accept reviewed scanner
  // rules only for the exact published blobs instead of raising the personal-data limit.
  for (const [, blob, rule] of output.matchAll(/^[ \t]+FAIL blob ([0-9a-f]{12}):\d+ - ([^\r\n]+)$/gm)) {
    if (baseline.reviewedPersonalBlobs?.[blob]?.includes(rule) && counts.personal > 0) counts.personal--;
  }
  return SCAN_BASELINE_CLASSES.filter(name => (counts[name] || 0) > (baseline[name] ?? 0)).map(name => `${name}: ${counts[name]} hits, baseline ${baseline[name] ?? 0}`);
}

/** The shared heavy-build lock script, found in the shared tooling checkout (the lock itself is one fixed path per user). */
function heavyLockScript(root, exists = fs.existsSync, env = process.env) {
  const base = path.resolve(root, '..');
  if (env.NOTEMIND_HEAVY_LOCK_SCRIPT) return exists(env.NOTEMIND_HEAVY_LOCK_SCRIPT) ? env.NOTEMIND_HEAVY_LOCK_SCRIPT : null;
  return [
    path.join(base, 'MindSuite/CalMind/tools/heavy-lock.sh'),
    path.join(base, 'DisplayMind/tools/heavy-lock.sh'),
    path.join(os.homedir(), 'GIT/MindSuite/CalMind/tools/heavy-lock.sh'),
    path.join(os.homedir(), 'GIT/DisplayMind/tools/heavy-lock.sh'),
  ].find(file => file && exists(file)) || null;
}

function release({ root, sh = defaultSh, log = console.log, options = {}, env = process.env, fileSystem = fs, packageRelease = require('./mac-release.cjs').packageRelease, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now, spawn = cp.spawnSync, platform = process.platform, arch = process.arch } = {}) {
  /** A tool from the shared tooling checkout: the environment's path when given (and only that), else the sibling or home checkout. */
  const tool = (variable, relative) => {
    if (env[variable]) return fileSystem.existsSync(env[variable]) ? env[variable] : null;
    return [path.resolve(root, '../MindSuite', relative), path.join(os.homedir(), 'GIT/MindSuite', relative)].find(candidate => fileSystem.existsSync(candidate)) || null;
  };
  const installDestination = options.installDestination || '/Applications/NoteMind.app';
  const step = message => log(`==> ${message}`);
  const gh = (...args) => sh('gh', args, { cwd: root });
  const git = (...args) => sh('git', args, { cwd: root });
  const readPackage = () => JSON.parse(fileSystem.readFileSync(path.join(root, 'package.json'), 'utf8'));
  let team = null;

  /**
   * The release identity is the one the owner names in full (never discovered), and its team must be the team of the copy it
   * replaces: an installed NoteMind only accepts an update signed by its own team, so a release under another team would be
   * published and then refused by every installed copy without a word.
   */
  const pinIdentity = () => {
    ({ team } = requireReleaseIdentity(env));
    const installed = fileSystem.existsSync(installDestination) ? teamOfApp(installDestination, { spawn }) : null;
    if (installed && installed !== team && !options.allowTeamChange) {
      throw new ReleaseError(`The installed NoteMind is signed by team ${installed} but NOTEMIND_CODESIGN_IDENTITY is team ${team}. Installed copies would refuse this update. Use the same team, or pass --allow-team-change if every user will reinstall by hand.`);
    }
  };

  /**
   * Stop while a Windows-PC branch is waiting. The Windows PC pushes windows/<topic> branches and lists them in
   * dev-notes/handoffs/windows-convergence.md; the Mac folds them in and releases. A branch counts as folded when every one of its
   * commits is in HEAD or patch-equivalent to one (git cherry shows only '-' lines), so a rebase or cherry-pick also passes.
   * This runs in run() only, never in --resume: a resumed run already has its tag, and refusing to finish a tagged release over a
   * branch that appeared afterwards would strand a half-published release (the branch is not in that tag whatever we do).
   */
  const checkWindowsBranches = () => {
    git('fetch', '--prune', 'origin', '+refs/heads/windows/*:refs/remotes/origin/windows/*');
    const prefix = 'refs/remotes/origin/';
    const branches = git('for-each-ref', '--format=%(refname)', `${prefix}windows/`).stdout.split('\n').map(line => line.trim()).filter(Boolean).map(ref => ref.slice(prefix.length));
    const skip = options.skipWindows || [];
    const unknown = skip.filter(name => !branches.includes(name));
    if (unknown.length) throw new ReleaseError(`--skip-windows names no branch on origin: ${unknown.join(', ')}. Windows branches on origin: ${branches.join(', ') || '(none)'}.`);
    const waiting = [];
    for (const branch of branches) {
      const unfolded = git('cherry', 'HEAD', `${prefix}${branch}`).stdout.split('\n').filter(line => line.startsWith('+')).length;
      if (!unfolded) continue;
      if (skip.includes(branch)) { log(`skipping ${branch} (${unfolded} commit(s) not in this release): --skip-windows`); continue; }
      waiting.push(`  ${branch}: ${unfolded} commit(s) not in main, newest \`${git('log', '-1', '--format=%s', `${prefix}${branch}`).stdout.trim()}\``);
    }
    if (waiting.length) throw new ReleaseError(`Windows branches are waiting for the Mac and are not in this release:\n${waiting.join('\n')}\nThey are listed in dev-notes/handoffs/windows-convergence.md under "Waiting for the Mac". Fold them in first (review, fix, merge to main), or to release without one on purpose pass --skip-windows=<branch>[,<branch>] (exact branch names, e.g. --skip-windows=windows/sidebar-top-reorder).`);
  };

  const run = async () => {
    const pkg = readPackage();
    const version = pkg.version;
    const tag = `v${version}`;
    if (platform !== 'darwin' || arch !== 'arm64') throw new ReleaseError('The release lane runs on an Apple Silicon Mac.');
    if (!parseVersion(version)) throw new ReleaseError(`${version} is not a release version.`);

    step('Checking that this can be released');
    pinIdentity();
    const lock = JSON.parse(fileSystem.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    if (lock.version !== version || lock.packages?.['']?.version !== version) throw new ReleaseError(`package.json says ${version} but package-lock.json says ${lock.version}.`);
    if (git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim() !== 'main') throw new ReleaseError('Release from main.');
    if (git('status', '--porcelain', '--untracked-files=no').stdout.trim()) throw new ReleaseError('The working tree has uncommitted changes to tracked files.');
    git('fetch', 'origin', 'main', '--tags');
    if (sh('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], { cwd: root, allowFail: true }).status !== 0) throw new ReleaseError('main is behind or has diverged from origin/main; bring it up to date first.');
    if (sh('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: root, allowFail: true }).status === 0) throw new ReleaseError(`${tag} already exists as a tag; a released version is never rebuilt. If an earlier run stopped after tagging, continue it with: npm run release -- --resume`);
    if (findRelease({ sh, root, repo: REPO, tag })) throw new ReleaseError(`${tag} already has a release.`);
    checkWindowsBranches();
    gh('auth', 'status');
    const latest = sh('gh', ['release', 'view', '--repo', REPO, '--json', 'tagName', '--jq', '.tagName'], { cwd: root, allowFail: true });
    const previous = latest.status === 0 ? latest.stdout.trim() : '';
    if (previous) {
      const order = compareVersions(version, previous);
      if (order === null || order <= 0) throw new ReleaseError(`${version} is not newer than the latest release ${previous}; the updater would never offer it.`);
    }

    const lockScript = heavyLockScript(root, fileSystem.existsSync, env);
    if (!lockScript) throw new ReleaseError('The shared heavy-build lock script is missing.');
    step('Checking that no save, copy or conversion loses any of a note');
    // The app may not run from the drive a release is built on (a disk image): NOTEMIND_CHECK_ROOT is another checkout of the very same commit.
    const checkRoot = env.NOTEMIND_CHECK_ROOT?.trim() || root;
    if (checkRoot !== root) {
      const head = cwd => sh('git', ['rev-parse', 'HEAD'], { cwd }).stdout.trim();
      if (head(checkRoot) !== head(root) || sh('git', ['status', '--porcelain'], { cwd: checkRoot }).stdout.trim()) throw new ReleaseError('NOTEMIND_CHECK_ROOT is not a clean checkout of the commit to release.');
    }
    const kept = sh('bash', ['-c', '. "$1" && heavy_lock "NoteMind release check" && node --test test/keep-everything.test.cjs', 'lane', lockScript], { cwd: checkRoot, allowFail: true });
    if (kept.status !== 0) throw new ReleaseError('test/keep-everything.test.cjs failed: something a note holds would be lost. Nothing was built.\n' + String(kept.stdout || kept.stderr).slice(-3000));

    step('Building the signed app');
    const build = sh('bash', ['-c', '. "$1" && heavy_lock "NoteMind release build" && NOTEMIND_MAC_ARCH=arm64 npm run build && NOTEMIND_MAC_ARCH=x64 npm run build', 'lane', lockScript], { cwd: root });
    if (build.status !== 0) throw new ReleaseError('npm run build failed.');

    step('Notarizing, stapling and packaging');
    const made = packageRelease({ root, version, env, log });

    step(`Tagging ${tag} and scanning the public tree`);
    const subject = git('log', '-1', '--format=%s').stdout.trim();
    git('tag', '-a', tag, '-m', subject || `NoteMind ${version}`);
    const scan = tool('NOTEMIND_PUBLIC_SCAN', 'tools/publish/public-scan.sh');
    if (!scan) { git('tag', '-d', tag); throw new ReleaseError('The shared tooling checkout\'s tools/publish/public-scan.sh was not found; nothing is pushed without the public scan.'); }
    const identity = git('log', '-1', '--format=%an <%ae>').stdout.trim();
    const scanned = sh('sh', [scan, '--list', '--from', root, '--expect-ref', 'refs/heads/main', '--expect-ref', 'refs/tags/*', '--allow-identity', `^${identity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`], { cwd: root, allowFail: true });
    const baselineFile = path.join(root, 'docs', 'public-scan-baseline.json');
    const problems = scanProblems({ status: scanned.status, output: `${scanned.stdout}\n${scanned.stderr}`, baseline: fileSystem.existsSync(baselineFile) ? JSON.parse(fileSystem.readFileSync(baselineFile, 'utf8')) : null });
    if (problems.length) { git('tag', '-d', tag); throw new ReleaseError(`The public scan blocks the push (nothing pushed, tag removed):\n  ${problems.join('\n  ')}`.slice(0, 4000)); }

    // From here the notarized files in dist and the local tag are kept whatever fails: --resume picks up at any of these steps.
    await ship({ made, tag, version, subject });
    return await finish({ made });
  };

  /**
   * Put the tag and main on origin, and make sure the draft release exists with both Mac builds and checksums. Every part is idempotent,
   * so it is also what --resume runs: a failed push or a failed draft upload is repaired by running the lane again with --resume.
   */
  const ship = async ({ made, tag, version, subject }) => {
    const again = 'Nothing is lost: the notarized files are in dist and the tag is kept. Fix the cause, then run: npm run release -- --resume';
    try {
      const onRemote = sh('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { cwd: root }).stdout.trim() !== '';
      if (!onRemote) {
        const head = git('rev-parse', 'HEAD').stdout.trim();
        const tagged = git('rev-parse', `${tag}^{commit}`).stdout.trim();
        if (head !== tagged) throw Object.assign(new ReleaseError(`main has moved on from ${tag} (${head.slice(0, 9)} against ${tagged.slice(0, 9)}); main is pushed only at the tagged commit.`), { plain: true });
        step('Pushing main and the tag');
        git('push', 'origin', 'main');
        git('push', 'origin', tag);
      }
      const found = findRelease({ sh, root, repo: REPO, tag });
      const files = [...macFiles(version).map(name => path.join(root, 'dist', name)), made.sums];
      if (!found) {
        step('Creating the draft release');
        const directory = fileSystem.mkdtempSync(path.join(os.tmpdir(), 'notemind-notes-'));
        try {
          const notes = path.join(directory, 'notes.md');
          fileSystem.writeFileSync(notes, releaseNotes(version, tag, subject, { windows: !options.macOnly, linux: !options.macOnly && !options.skipLinux }));
          gh('release', 'create', tag, '--repo', REPO, '--draft', '--verify-tag', '--title', `NoteMind ${version}`, '--notes-file', notes, ...files);
        } finally {
          fileSystem.rmSync(directory, { recursive: true, force: true });
        }
      } else {
        const missing = files.filter(file => !found.assets.includes(path.basename(file)));
        if (missing.length) {
          step(`Uploading the missing files to the draft: ${missing.map(file => path.basename(file)).join(', ')}`);
          gh('release', 'upload', tag, '--repo', REPO, '--clobber', ...missing);
        }
      }
    } catch (error) {
      if (error.plain) throw error;
      throw new ReleaseError(`${error.message}\n${again}`, error.code || 5);
    }
  };

  /**
   * Everything after the draft exists: wait for Windows, check every file on the DRAFT, publish, confirm GitHub's latest-release
   * feed, install. A release that is already published (a lane that stopped after publishing) skips the wait and the
   * publish and goes straight to the checks, so --resume can finish it.
   */
  const finish = async ({ made }) => {
    const version = readPackage().version, tag = `v${version}`, win = winNames(version);
    const found = findRelease({ sh, root, repo: REPO, tag });
    const published = !!found && !found.draft;
    const assetNames = () => (findRelease({ sh, root, repo: REPO, tag })?.assets || []);
    const latest = sh('gh', ['release', 'view', '--repo', REPO, '--json', 'tagName', '--jq', '.tagName'], { cwd: root, allowFail: true });
    const previous = latest.status === 0 && latest.stdout.trim() !== tag ? latest.stdout.trim() : '';
    // A published release is verified as it stands: a platform it was published without (--mac-only, --skip-linux) is not
    // looked for, so --resume finishes it without the flag that published it.
    const present = found?.assets || [];
    const withWindows = !options.macOnly && (!published || present.includes(win.installer));
    const withLinux = !options.macOnly && !options.skipLinux && (!published || linuxFiles(version).some(name => present.includes(name)));
    if (!published && !options.macOnly) {
      // Each workflow uploads its own files; one that GitHub never started (a lost tag push) is dispatched once after 3 minutes.
      const workflows = [{ name: 'Windows', file: WINDOWS_WORKFLOW, needed: [win.installer, win.blockmap, win.feed] }, ...(withLinux ? [{ name: 'Linux', file: LINUX_WORKFLOW, needed: linuxFiles(version) }] : [])];
      step(`Waiting for the ${workflows.map(item => item.name).join(' and ')} files`);
      if (!withLinux) log('--skip-linux: publishing without the Linux AppImages');
      const deadline = now() + (options.waitMinutes ?? 45) * 60 * 1000;
      const dispatched = new Set();
      const started = now();
      for (;;) {
        const have = assetNames();
        const waiting = workflows.filter(item => !item.needed.every(name => have.includes(name)));
        if (!waiting.length) break;
        if (now() - started > 3 * 60 * 1000) {
          for (const item of waiting) {
            if (dispatched.has(item.file)) continue;
            const runs = sh('gh', ['run', 'list', '--repo', REPO, '--workflow', item.file, '--limit', '10', '--json', 'headBranch'], { cwd: root, allowFail: true });
            const known = runs.status === 0 && JSON.parse(runs.stdout || '[]').some(run => run.headBranch === tag);
            if (!known) sh('gh', ['workflow', 'run', item.file, '--repo', REPO, '--ref', tag, '-f', `tag=${tag}`], { cwd: root });
            dispatched.add(item.file);
          }
        }
        if (now() > deadline) {
          const missing = waiting.flatMap(item => item.needed.filter(name => !have.includes(name)));
          const retry = waiting.map(item => `gh workflow run ${item.file} --repo ${REPO} --ref ${tag} -f tag=${tag}`).join(' and ');
          const without = waiting.some(item => item.name === 'Windows') ? '--resume --mac-only to publish without Windows and Linux' : '--resume --skip-linux to publish without Linux';
          throw new ReleaseError(`The ${waiting.map(item => item.name).join(' and ')} files (${missing.join(', ')}) are not on the draft ${tag}. The draft stays unpublished. Retry the build with: ${retry}; then run this lane again with --resume (or ${without}).`, 2);
        }
        await sleep(30 * 1000);
      }
    } else if (!published) log('--mac-only: publishing without the Windows installer and the Linux AppImages');

    // Everything is judged on the draft, before a user or an updater can fetch any of it.
    step(published ? `Downloading the published files and verifying them (${tag} is already published)` : 'Downloading the draft\'s files and verifying them before publishing');
    const scratch = fileSystem.mkdtempSync(path.join(os.tmpdir(), 'notemind-verify-'));
    try {
      const downloaded = verifyAssets({ sh, root, repo: REPO, tag, version, scratch, localHashes: made.hashes, macOnly: !withWindows, linux: withLinux, draft: !published, spawn, fileSystem });
      log(`verified ${downloaded.checked.join(', ')}`);

      const skipFlag = options.macOnly ? ' --mac-only' : options.skipLinux ? ' --skip-linux' : '';
      const afterPublish = `The release is published. Finish it (check the feed, install) with: npm run release -- --resume${skipFlag}`;
      // Linux files that were not verified never go public: a CPU's pair that did arrive (the other CPU's build failed) is
      // removed from the draft before it is published, and once more after, in case an upload raced the publish (the workflow
      // uploads only into a draft, so nothing arrives later).
      const dropUnverifiedLinux = () => {
        if (withLinux) return;
        const have = assetNames();
        for (const name of linuxFiles(version).filter(item => have.includes(item))) {
          gh('release', 'delete-asset', tag, name, '--repo', REPO, '-y');
          log(`removed the unverified ${name} from ${tag}`);
        }
      };
      if (!published) {
        dropUnverifiedLinux();
        step('Publishing');
        // A draft made before --mac-only or --skip-linux was chosen (a --resume) still lists the skipped platforms: rewrite its notes.
        const skipping = options.macOnly || options.skipLinux;
        const notes = skipping ? path.join(scratch, 'notes.md') : null;
        if (notes) fileSystem.writeFileSync(notes, releaseNotes(version, tag, sh('git', ['tag', '-l', '--format=%(contents:subject)', tag], { cwd: root }).stdout.trim(), { windows: !options.macOnly, linux: withLinux }));
        gh('release', 'edit', tag, '--repo', REPO, '--draft=false', '--latest', ...(notes ? ['--notes-file', notes] : []));
      }
      try {
        if (!published) dropUnverifiedLinux();
        step('Checking GitHub\'s latest-release feed');
        await verifyLatestFeed({ sh, root, repo: REPO, tag, version, previous, sleep, attempts: options.feedAttempts ?? 8 });
        downloaded.checked.push('updater feed');

        if (!options.noInstall) {
          step('Installing into /Applications');
          installApp({ sh, app: downloaded.app, version, spawn, fileSystem, log, team, destination: installDestination, extraCopies: targets.map(target => path.join(root, macTarget(target).bundle)) });
        }
      } catch (error) {
        if (published) throw error;
        throw new ReleaseError(`${error.message}\n${afterPublish}`, error.code || 3);
      }
      return { tag, version, assets: downloaded.checked };
    } finally {
      fileSystem.rmSync(scratch, { recursive: true, force: true });
    }
  };

  /**
   * --resume: the tag exists locally and the files in dist must still match the checksums written when they were notarized.
   * It pushes what is not on origin yet, creates or completes the draft, and carries on; a release that is already published
   * is checked and installed.
   */
  const resume = async () => {
    const version = readPackage().version, tag = `v${version}`, file = names(version);
    log(`==> Resuming ${tag}`);
    if (platform !== 'darwin' || arch !== 'arm64') throw new ReleaseError('The release lane runs on an Apple Silicon Mac.');
    if (sh('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: root, allowFail: true }).status !== 0) throw new ReleaseError(`${tag} does not exist; nothing to resume.`);
    pinIdentity();
    const dist = name => path.join(root, 'dist', name);
    const hashes = {};
    for (const name of macFiles(version)) {
      const line = fileSystem.existsSync(dist(file.sums)) ? fileSystem.readFileSync(dist(file.sums), 'utf8').split('\n').find(entry => entry.endsWith(`  ${name}`)) : null;
      hashes[name] = line?.slice(0, 64);
      if (!hashes[name] || !fileSystem.existsSync(dist(name)) || sha256(dist(name)) !== hashes[name]) throw new ReleaseError(`dist/${name} no longer matches ${file.sums}; build and notarize again.`);
    }
    const made = { sums: dist(file.sums), hashes };
    const found = findRelease({ sh, root, repo: REPO, tag });
    if (!found || found.draft) {
      const subject = sh('git', ['tag', '-l', '--format=%(contents:subject)', tag], { cwd: root }).stdout.trim();
      await ship({ made, tag, version, subject });
    }
    return finish({ made });
  };
  return options.resume ? resume() : run();
}

/**
 * Fetch every asset of the release (a draft's included: gh finds a draft by its tag) and check it the way a user, the updater
 * or Gatekeeper would. Nothing here depends on the release being public.
 */
function verifyAssets({ sh, root, repo, tag, version, scratch, localHashes, macOnly, linux = !macOnly, draft = true, spawn, fileSystem = fs }) {
  const file = names(version), win = winNames(version);
  const dir = path.join(scratch, 'download');
  fileSystem.mkdirSync(dir);
  sh('gh', ['release', 'download', tag, '--repo', repo, '--dir', dir, '--clobber'], { cwd: root });
  const checked = [];
  const need = name => { const p = path.join(dir, name); if (!fileSystem.existsSync(p)) throw new ReleaseError(`The release has no ${name}.`); return p; };
  const verdict = (target, kind) => {
    const args = kind === 'dmg' ? ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-vv', target] : ['--assess', '--type', 'execute', '-vv', target];
    const result = spawn('/usr/sbin/spctl', args, { windowsHide: true, encoding: 'utf8' });
    const said = `${result.stdout || ''}${result.stderr || ''}`;
    if (result.status !== 0 || !/source=Notarized Developer ID/.test(said)) throw new ReleaseError(`Gatekeeper does not accept the release's ${path.basename(target)}: ${said.trim()}`);
  };

  const sums = fileSystem.readFileSync(need(file.sums), 'utf8');
  for (const name of macFiles(version)) {
    const downloadedHash = sha256(need(name));
    if (downloadedHash !== localHashes[name]) throw new ReleaseError(`${name} on the release differs from the file that was notarized.`);
    if (!sums.split('\n').some(line => line === `${downloadedHash}  ${name}`)) throw new ReleaseError(`${file.sums} does not list ${name} with the release's hash.`);
    checked.push(name);
  }

  let nativeApp;
  for (const target of targets) {
    const file = names(version, target);
    // The zip: unpack it exactly as Squirrel would and judge the app.
    const unpacked = path.join(scratch, 'unpacked-' + target);
    fileSystem.mkdirSync(unpacked);
    sh('/usr/bin/ditto', ['-x', '-k', need(file.zip), unpacked]);
    const app = path.join(unpacked, 'NoteMind.app');
    sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    sh('/usr/bin/xcrun', ['stapler', 'validate', app]);
    verdict(app, 'app');
    const shown = String(sh('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents/Info.plist')]).stdout).trim();
    if (shown !== version) throw new ReleaseError(`The release's app is ${shown}, not ${version}.`);
    if (sh('/usr/bin/lipo', ['-archs', path.join(app, 'Contents/MacOS/NoteMind')]).stdout.trim() !== macTarget(target).cpu) throw new ReleaseError(`Wrong architecture in ${file.zip}.`);

    // The dmg: stapled, accepted by Gatekeeper, and intact.
    sh('/usr/bin/xcrun', ['stapler', 'validate', need(file.dmg)]);
    verdict(need(file.dmg), 'dmg');
    sh('/usr/bin/hdiutil', ['verify', need(file.dmg)]);
    if (target === 'arm64') nativeApp = app;
  }

  if (!macOnly) {
    const installer = need(win.installer);
    const header = Buffer.alloc(2);
    const fd = fileSystem.openSync(installer, 'r');
    fileSystem.readSync(fd, header, 0, 2, 0);
    fileSystem.closeSync(fd);
    if (header.toString('latin1') !== 'MZ') throw new ReleaseError('The Windows installer on the release is not a Windows executable.');
    need(win.blockmap);
    const feed = fileSystem.readFileSync(need(win.feed), 'utf8');
    const expected = /sha512: (\S+)/.exec(feed)?.[1];
    const actual = crypto.createHash('sha512').update(fileSystem.readFileSync(installer)).digest('base64');
    if (!feed.includes(`version: ${version}`) || !feed.includes(win.installer) || expected !== actual) throw new ReleaseError('latest.yml does not describe the Windows installer on the release.');
    checked.push(win.installer, win.feed);
  }

  // Each AppImage: an ELF type-2 AppImage for its CPU, and its feed names it with the downloaded file's sha512, which is
  // what electron-updater will check before it replaces an installed AppImage.
  if (linux) {
    for (const arch of LINUX_ARCHS) {
      const names = linuxNames(version, arch);
      // The workflow never replaces a pair that is on the draft, so a rejected pair has to be removed before it is built again.
      const redo = draft ? ` Remove this CPU's pair from the draft with: gh release delete-asset ${tag} ${names.appImage} --repo ${repo} -y && gh release delete-asset ${tag} ${names.feed} --repo ${repo} -y; build it again with: gh workflow run ${LINUX_WORKFLOW} --repo ${repo} --ref ${tag} -f tag=${tag}; then run: npm run release -- --resume (or --resume --skip-linux to publish without Linux).` : '';
      const appImage = need(names.appImage);
      const problem = appImageProblem(readHeader(appImage, fileSystem), arch);
      if (problem) throw new ReleaseError(`${names.appImage} on the release ${problem}.${redo}`);
      const digest = crypto.createHash('sha512').update(fileSystem.readFileSync(appImage)).digest('base64');
      const wrong = feedProblem(fileSystem.readFileSync(need(names.feed), 'utf8'), { version, name: names.appImage, digest });
      if (wrong) throw new ReleaseError(`${names.feed} on the release ${wrong}.${redo}`);
      checked.push(names.appImage, names.feed);
    }
  }
  return { checked, app: nativeApp };
}

/**
 * What the in-app updater will see once the release is public: GitHub's own "latest release" document must be this tag and offer
 * its zip to the previous version. The document can lag a publish by a few seconds, so it is asked again before it counts.
 */
async function verifyLatestFeed({ sh, root, repo, tag, version, previous, sleep, attempts = 8, delayMs = 10 * 1000 }) {
  let last = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const doc = JSON.parse(sh('gh', ['api', `repos/${repo}/releases/latest`], { cwd: root }).stdout);
    if (doc.tag_name === tag) {
      const probe = previous ? previous.replace(/^v/, '') : '0.0.0';
      for (const arch of targets) {
        const offer = pickUpdate(doc, probe, { arch });
        if (!offer || offer.version !== version) throw new ReleaseError(`The updater would not offer ${version} to ${probe} on ${arch}.`);
        if (!offer.sumsUrl) throw new ReleaseError('The updater would see no checksum file for the update.');
      }
      return;
    }
    last = `GitHub's latest release is ${doc.tag_name}, not ${tag}.`;
    if (attempt < attempts) await sleep(delayMs);
  }
  throw new ReleaseError(last);
}

/** Replace /Applications/NoteMind.app with the verified app: quit the running copy, stage beside, swap, verify, relaunch. */
function installApp({ sh, app, version, spawn, team, fileSystem = fs, log = console.log, destination = '/Applications/NoteMind.app', extraCopies = [], sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }) {
  const running = () => sh('/usr/bin/pgrep', ['-f', `${destination}/Contents/MacOS/NoteMind`], { allowFail: true }).status === 0;
  const wasRunning = running();
  if (wasRunning) {
    // Each project window is its own process and a quit Apple Event reaches only one of them: ask again while any is left.
    const quit = () => sh('/usr/bin/osascript', ['-e', 'tell application id "com.seancheren.notemind" to quit'], { allowFail: true });
    quit();
    for (let i = 0; i < 60 && running(); i++) { sleep(1000); if (i % 10 === 9 && running()) quit(); }
    if (running()) throw new ReleaseError('NoteMind did not quit; the new version is published but not installed.', 4);
  }
  const staging = `${destination}.installing`, previous = `${destination}.previous`;
  fileSystem.rmSync(staging, { recursive: true, force: true });
  fileSystem.rmSync(previous, { recursive: true, force: true });
  sh('/usr/bin/ditto', [app, staging]);
  sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', staging]);
  if (fileSystem.existsSync(destination)) fileSystem.renameSync(destination, previous);
  try {
    fileSystem.renameSync(staging, destination);
  } catch (error) {
    if (fileSystem.existsSync(previous)) fileSystem.renameSync(previous, destination);
    throw error;
  }
  const result = spawn('/usr/sbin/spctl', ['--assess', '--type', 'execute', '-vv', destination], { windowsHide: true, encoding: 'utf8' });
  const said = `${result.stdout || ''}${result.stderr || ''}`;
  const details = `${spawn('/usr/bin/codesign', ['-dvv', destination], { windowsHide: true, encoding: 'utf8' }).stderr || ''}`;
  const problems = [];
  if (result.status !== 0 || !/source=Notarized Developer ID/.test(said)) problems.push(`Gatekeeper: ${said.trim()}`);
  if (!/^Authority=Developer ID Application:/m.test(details) || !new RegExp(`^TeamIdentifier=${team}$`, 'm').test(details) || !/flags=0x[0-9a-f]+\([^)]*runtime/.test(details)) problems.push('the installed signature is not the hardened Developer ID');
  if (sh('/usr/bin/xcrun', ['stapler', 'validate', destination], { allowFail: true }).status !== 0) problems.push('no stapled ticket');
  if (String(sh('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(destination, 'Contents/Info.plist')]).stdout).trim() !== version) problems.push('wrong version');
  if (problems.length) {
    // Put the previous app back rather than leave a broken one.
    fileSystem.rmSync(destination, { recursive: true, force: true });
    if (fileSystem.existsSync(previous)) fileSystem.renameSync(previous, destination);
    throw new ReleaseError(`The installed app failed verification and was rolled back: ${problems.join('; ')}`, 4);
  }
  fileSystem.rmSync(previous, { recursive: true, force: true });
  // Only the installed copy stays known to Launch Services: a build or download copy it remembers can open .nm files as an old NoteMind.
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  for (const stale of [app, staging, previous, ...(extraCopies || [])]) sh(lsregister, ['-u', stale], { allowFail: true });
  sh(lsregister, ['-f', destination], { allowFail: true });
  if (wasRunning) sh('/usr/bin/open', [destination], { allowFail: true });
  log(`installed ${destination} ${version}`);
}

async function main() {
  const flags = process.argv.slice(2);
  const options = { macOnly: flags.includes('--mac-only'), skipLinux: flags.includes('--skip-linux'), noInstall: flags.includes('--no-install'), resume: flags.includes('--resume'), allowTeamChange: flags.includes('--allow-team-change'), skipWindows: flags.filter(flag => flag.startsWith('--skip-windows=')).flatMap(flag => flag.slice(15).split(',')).map(name => name.trim()) };
  try {
    await release({ root: path.resolve(__dirname, '..'), options });
  } catch (error) {
    console.error(`release: ${error.message}`);
    process.exit(error.code || 1);
  }
}

if (require.main === module) main();

module.exports = { parseScan, scanProblems, findRelease, release, verifyAssets, verifyLatestFeed, installApp, heavyLockScript, releaseNotes, ReleaseError, winNames, linuxFiles };
