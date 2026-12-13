'use strict';

// NoteMind's own window processes (a project window, the Welcome hand-off) start visible. On Windows `windowsHide: true` puts
// SW_HIDE in the child's STARTUPINFO, and Windows applies it to that process's first ShowWindow even when the window asks for a
// normal show: the window never appeared until the project was opened a second time. Only test launchers set
// NOTEMIND_TEST_HIDE_WINDOWS=1 (inherited through the environment), so test windows stay off screen; normal use never sets it.
const windowProcessHidden = (env = process.env) => env.NOTEMIND_TEST_HIDE_WINDOWS === '1';

module.exports = {windowProcessHidden};
