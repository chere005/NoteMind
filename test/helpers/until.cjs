// Waits for what a test expects to happen, however long the machine takes over it. The two minutes are only a guard against waiting for ever.
const {setImmediate, setTimeout} = require('node:timers'), {performance} = require('node:perf_hooks');
async function until(check, what = 'what the test waits for') {
  for (let looks = 0, end = performance.now() + 120000; !await check(); looks++) {
    if (performance.now() > end) throw Error('Waited in vain: ' + what);
    await new Promise(resolve => looks < 200 ? setImmediate(resolve) : setTimeout(resolve, 5));
  }
}
module.exports = {until};
