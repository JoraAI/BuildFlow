import { chromium } from 'playwright';
import { fileURLToPath } from 'url';
import path from 'path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fixture = `file://${path.join(dir, 'fixture.html')}`;
const states = [
  ['state-idle', '01-idle-closed.png'],
  ['state-open', '02-hover-lid-open.png'],
  ['state-enter', '03-po-entering.png'],
  ['state-close', '04-lid-closing.png'],
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 427, height: 952 } });

for (const [panelId, fileName] of states) {
  for (const id of ['state-idle', 'state-open', 'state-enter', 'state-close']) {
    await page.evaluate((hideId) => {
      for (const el of document.querySelectorAll('.panel')) {
        el.style.display = el.id === hideId ? 'block' : 'none';
      }
    }, panelId);
  }
  await page.goto(fixture, { waitUntil: 'load' });
  await page.evaluate((showId) => {
    for (const el of document.querySelectorAll('.panel')) {
      el.style.display = el.id === showId ? 'block' : 'none';
    }
  }, panelId);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(dir, fileName), fullPage: false });
}

await browser.close();
console.log('Captured 4 mailroom dock screenshots in', dir);