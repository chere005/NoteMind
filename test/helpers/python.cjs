'use strict';
// The Python interpreter for test-only helper scripts. macOS and Linux keep the
// system /usr/bin/python3; Windows has no such path, and its `python3` is often
// the Store stub, so it uses the Python launcher (`py -3`).
// NOTEMIND_TEST_PYTHON overrides the executable on any platform.
function python(platform = process.platform, env = process.env) {
  if (env.NOTEMIND_TEST_PYTHON) return {command: env.NOTEMIND_TEST_PYTHON, args: []};
  if (platform === 'win32') return {command: 'py', args: ['-3']};
  return {command: '/usr/bin/python3', args: []};
}
module.exports = {python};
