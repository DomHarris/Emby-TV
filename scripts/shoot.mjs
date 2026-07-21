// Screenshot/verification harness driving installed Chrome via puppeteer-core.
// Usage: node scripts/shoot.mjs <scenario> [out.png]
// Scenarios: login | login-password | login-return | login-guide | guide | guide-switch | guide-mobile | detail | detail-mobile | picker | scrolled
import puppeteer from 'puppeteer-core';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE ?? 'http://localhost:5173';
const scenario = process.argv[2] ?? 'login';
const out = process.argv[3] ?? `/tmp/guide-${scenario}.png`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--hide-scrollbars', '--force-device-scale-factor=2'],
});
const page = await browser.newPage();
const mobile = scenario.endsWith('-mobile');
await page.setViewport(
  mobile ? { width: 390, height: 844, deviceScaleFactor: 2 } : { width: 1440, height: 900, deviceScaleFactor: 2 },
);

async function login() {
  // The backend is now the Emby plugin: authenticate against Emby itself and
  // store the session shape the client's adapter expects.
  const res = await fetch(`${BASE}/emby/Users/AuthenticateByName`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-emby-authorization':
        'Emby UserId="", Client="Emby Guide Shoot", Device="Harness", DeviceId="shoot-1", Version="1.0"',
    },
    body: JSON.stringify({ Username: process.env.GUIDE_USER ?? 'oz', Pw: '' }),
  });
  if (!res.ok) throw new Error(`login failed ${res.status}`);
  const auth = await res.json();
  const session = {
    token: auth.AccessToken,
    user: {
      id: auth.User.Id,
      name: auth.User.Name,
      isAdmin: auth.User.Policy?.IsAdministrator ?? false,
      imageUrl: null,
    },
  };
  await page.evaluateOnNewDocument((s) => {
    localStorage.setItem('emby-guide.session', JSON.stringify(s));
  }, session);
}

async function openFirstAiring(selector = '.block.airing') {
  await page.waitForSelector(selector, { timeout: 15000 });
  await page.click(selector);
  await page.waitForSelector('.detail .title', { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 900));
}

if (!scenario.startsWith('login')) await login();

await page.goto(BASE, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 1200));

switch (scenario.replace('-mobile', '')) {
  case 'login':
    await page.waitForSelector('.profile-cloud .user', { timeout: 15000 });
    break;
  case 'login-password':
  case 'login-return':
    await page.waitForSelector('.profile-cloud .face', { timeout: 15000 });
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.profile-cloud .face')].find((el) =>
        el.textContent?.trim().startsWith('cat'),
      );
      if (!(button instanceof HTMLElement)) throw new Error('password user not found');
      button.click();
    });
    await page.waitForSelector('.password-stage', { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 850));
    if (scenario === 'login-return') {
      await page.click('.change');
      await page.waitForSelector('.password-stage', { hidden: true, timeout: 3000 });
      await new Promise((r) => setTimeout(r, 700));
    }
    break;
  case 'login-guide':
    await page.waitForSelector('.profile-cloud .face', { timeout: 15000 });
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.profile-cloud .face')].find(
        (el) => el.querySelector('.name')?.textContent?.trim() === 'oz',
      );
      if (!(button instanceof HTMLElement)) throw new Error('passwordless user not found');
      button.click();
    });
    await page.waitForSelector('.guide .block', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1400));
    break;
  case 'login-grid':
    await page.waitForSelector('.profile-cloud .user', { timeout: 15000 });
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await new Promise((r) => setTimeout(r, 1200));
    break;
  case 'login-mid':
    await page.waitForSelector('.profile-cloud .user', { timeout: 15000 });
    await page.evaluate(() => window.scrollTo({ top: window.innerHeight * 0.35, behavior: 'instant' }));
    await new Promise((r) => setTimeout(r, 800));
    break;
  case 'guide':
    await page.waitForSelector('.block', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1500));
    break;
  case 'guide-switch':
    await page.waitForSelector('.block', { timeout: 15000 });
    await page.click('.who');
    await new Promise((r) => setTimeout(r, 550));
    break;
  case 'scrolled':
    await page.waitForSelector('.block', { timeout: 15000 });
    await page.evaluate(() => {
      document.querySelector('.scroller').scrollLeft += 2400;
    });
    await new Promise((r) => setTimeout(r, 1500));
    break;
  case 'detail':
    await openFirstAiring();
    break;
  case 'detail-series':
    await openFirstAiring('.block.airing[data-ch="tv"], .block.airing[data-ch="anime"]');
    break;
  case 'detail-random':
    // A series airing on a random-episodes curated channel — shows the
    // "On this channel" episode card instead of the Next Up card.
    await openFirstAiring('.block.airing[data-ch^="curated-"]');
    break;
  case 'picker':
    await openFirstAiring();
    await page.waitForSelector('.play-targets .target-button', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1200));
    break;
}

await page.screenshot({ path: out });
console.log(out);
await browser.close();
