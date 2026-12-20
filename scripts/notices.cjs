'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const packageRoot = require('./package-root.cjs');

const root = path.resolve(__dirname, '..');
const noticesFile = path.join(root, 'THIRD-PARTY-NOTICES.txt');
const copiedPackages = ['docx', 'mammoth', 'markdown-it', 'turndown', 'turndown-plugin-gfm',
  'image-size', 'highlight.js', 'utif', 'stream-json', 'pdf-lib', 'koffi'];
const onnxVersion = '1.30.0';
const licenseFile = /^(licen[sc]e|copying|notice)([._-]|$)/i;
const tidy = text => text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

function read(file) {
  return tidy(fs.readFileSync(path.join(root, file), 'utf8'));
}

function packageNotices(folder) {
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter(file => file.isFile() && licenseFile.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map(file => tidy(fs.readFileSync(path.join(folder, file.name), 'utf8')));
}

function generateNotices() {
  const parts = [
    'NoteMind license and third-party notices',
    'NoteMind (BSD-3-Clause)',
    read('LICENSE'),
  ];
  const seen = new Set();

  function add(name, from = root, { dependencies = true, note } = {}) {
    if (name.startsWith('@types/') || isBuiltin(name)) return;
    const { root: folder, pkg } = packageRoot(name, from);
    const id = pkg.name + '@' + pkg.version;
    if (seen.has(id)) return;
    seen.add(id);

    let texts = packageNotices(folder);
    if (!texts.length && id === 'isarray@1.0.0') {
      texts = [read('scripts/licenses/isarray-1.0.0-LICENSE.txt')];
      note = 'License from the upstream README for isarray 1.0.0.';
    }
    if (!texts.length && id === 'lazy-val@1.0.5') {
      texts = [read('scripts/licenses/lazy-val-1.0.5-LICENSE.txt')];
      note = 'MIT license text using the author and license declared by the published package.';
    }
    if (!texts.length) throw new Error('Missing license text for ' + id);
    parts.push(pkg.name + ' ' + pkg.version + ' (' + (pkg.license ?? 'see license text') + ')');
    if (note) parts.push(note);
    parts.push(...texts);

    if (dependencies) {
      for (const child of Object.keys(pkg.dependencies ?? {})) add(child, folder);
    }
  }

  parts.push(
    'Chromium and its components',
    'The complete Chromium notices are in LICENSES.chromium.html, accessible from Help > Chromium Licenses. '
      + 'The file is in Contents/Resources on macOS and next to the application executable on Windows and Linux.',
  );
  add('electron', root, { dependencies: false });
  for (const name of ['react', 'react-dom', ...copiedPackages]) add(name);
  const { root: koffi } = packageRoot('koffi', root);
  for (const [name, file] of [
    ['node-addon-api (included in Koffi, MIT)', 'vendor/node-addon-api/LICENSE.md'],
    ['node-api-headers (included in Koffi, MIT)', 'vendor/node-api-headers/LICENSE'],
  ]) {
    parts.push(name, tidy(fs.readFileSync(path.join(koffi, file), 'utf8')));
  }
  add('electron-updater', root, { note: 'Used for automatic updates on Windows and Linux.' });
  parts.push(
    'NSIS (Windows installer)',
    'Source: https://nsis.sourceforge.io/License',
    read('scripts/licenses/nsis-3.0.4.1-COPYING.txt'),
  );
  // What electron-builder's appimage-12.0.1 toolset puts into the Linux AppImage besides NoteMind itself.
  parts.push(
    'AppImage runtime (Linux AppImage, MIT)',
    'The AppImageKit type-2 runtime from electron-builder\'s appimage-12.0.1 toolset starts the AppImage. It includes squashfuse '
      + '0.1.100 (BSD-2-Clause), zlib (zlib license) and liblzma from XZ Utils (public domain), and loads the system\'s libfuse 2 '
      + 'at run time (libfuse is not included).',
    'Source: https://github.com/AppImage/AppImageKit',
    read('scripts/licenses/appimagekit-runtime-LICENSE.txt'),
    'squashfuse (BSD-2-Clause)',
    'Source: https://github.com/vasi/squashfuse',
    read('scripts/licenses/squashfuse-LICENSE.txt'),
    'zlib (zlib license)',
    'Source: https://zlib.net/',
    read('scripts/licenses/zlib-LICENSE.txt'),
    'liblzma from XZ Utils (public domain)',
    'Source: https://tukaani.org/xz/',
    'Libraries in usr/lib of the x86_64 AppImage',
    'electron-builder copies these unmodified shared libraries from its appimage-12.0.1 toolset into the x86_64 AppImage only. '
      + 'NoteMind does not link against them; each is used only if a program in the AppImage loads it. Their source code is '
      + 'available from the upstream projects and from the Ubuntu archive for the versions shipped there.\n'
      + 'libXss.so.1 (libXScrnSaver, MIT/X11): https://gitlab.freedesktop.org/xorg/lib/libxscrnsaver\n'
      + 'libXtst.so.6 (libXtst, MIT/X11): https://gitlab.freedesktop.org/xorg/lib/libxtst\n'
      + 'libnotify.so.4 (libnotify, LGPL-2.1-or-later): https://gitlab.gnome.org/GNOME/libnotify\n'
      + 'libgconf-2.so.4 (GConf, LGPL-2.0-or-later): https://gitlab.gnome.org/Archive/gconf\n'
      + 'libappindicator.so.1 (libappindicator, LGPL-2.1 or LGPL-3.0): https://launchpad.net/libappindicator\n'
      + 'libindicator.so.7 (libindicator, GPL-3.0): https://launchpad.net/libindicator',
    'GNU Lesser General Public License, version 2.1',
    read('scripts/licenses/LGPL-2.1.txt'),
    'GNU General Public License, version 3',
    read('scripts/licenses/GPL-3.0.txt'),
  );

  // The worker bundles onnxruntime-web and onnxruntime-common. macOS arm64 also
  // packages onnxruntime-node without its installation-only dependencies.
  const onnxPackages = ['onnxruntime-web', 'onnxruntime-common', 'onnxruntime-node'];
  for (const name of onnxPackages) {
    const pkg = packageRoot(name, root).pkg;
    if (pkg.version !== onnxVersion || pkg.license !== 'MIT') {
      throw new Error('Refresh the ONNX Runtime notices for ' + pkg.name + '@' + pkg.version);
    }
  }
  parts.push(
    'ONNX Runtime ' + onnxVersion + ' (MIT)',
    'onnxruntime-web and onnxruntime-common ship in the OCR worker. The onnxruntime-node binary ships on macOS arm64.',
    'Source: https://github.com/microsoft/onnxruntime/tree/v' + onnxVersion,
    read('scripts/licenses/onnxruntime-' + onnxVersion + '-LICENSE.txt'),
    'ONNX Runtime bundled third-party components',
    read('scripts/licenses/onnxruntime-' + onnxVersion + '-ThirdPartyNotices.txt'),
  );

  add('pdfjs-dist', root, { note: 'Copyright Mozilla Foundation. NoteMind modifies PDF.js to propagate rendering failures.' });
  const pdfjs = 'src/vendor/pdfjs';
  const pdfData = [
    ['Adobe CMap resources (BSD-3-Clause)', ['cmaps/LICENSE']],
    ['Foxit standard fonts (BSD-3-Clause)', ['standard_fonts/LICENSE_FOXIT']],
    ['Liberation Sans 1.07.4 (GPL-2.0 with the Liberation font exception)', ['standard_fonts/LICENSE_LIBERATION']],
    ['OpenJPEG decoder (BSD-2-Clause and Apache-2.0)', ['wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_PDFJS_OPENJPEG']],
    ['PDFium JBIG2 decoder (BSD-3-Clause and Apache-2.0)', ['wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_JBIG2']],
    ['qcms color management (MIT)', ['wasm/LICENSE_QCMS', 'wasm/LICENSE_PDFJS_QCMS']],
  ];
  for (const [name, files] of pdfData) {
    parts.push(name, ...files.map(file => read(path.join(pdfjs, file))));
  }
  parts.push(
    'Liberation Fonts source: https://github.com/liberationfonts/liberation-1.7-fonts',
    'PaddleOCR PP-OCRv5 text models, converted by RapidOCR, release 3.9.2 (Apache-2.0)',
    'https://github.com/PaddlePaddle/PaddleOCR\nhttps://github.com/RapidAI/RapidOCR',
    read('src/helpers/text-ocr/LICENSE'),
  );
  return parts.join('\n\n') + '\n';
}

if (require.main === module) {
  const output = generateNotices();
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(noticesFile, 'utf8') !== output) throw new Error('THIRD-PARTY-NOTICES.txt is stale. Run node scripts/notices.cjs.');
  } else {
    fs.writeFileSync(noticesFile, output);
  }
}

module.exports = { copiedPackages, generateNotices, noticesFile };
