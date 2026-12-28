// A pause in a hidden app check, counted in turns of the app and not only on the clock: on a busy machine the app gets less done in the
// same time, so after every 25 ms each page has to answer before the next ones count.
const {BrowserWindow} = require('electron');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

module.exports = async ms => {
  const silent = new Set();   // a page that does not answer (it closes, or a dialog holds it) is not asked again
  for (let left = ms; left > 0; left -= 25) {
    await delay(Math.min(left, 25));
    const pages = BrowserWindow.getAllWindows().map(window => window.webContents).filter(page => page && !silent.has(page) && page.getURL() && !page.isLoadingMainFrame());
    await Promise.all(pages.map(page => Promise.race([page.executeJavaScript('0'), delay(2000).then(() => silent.add(page))]).catch(() => {})));
  }
};
