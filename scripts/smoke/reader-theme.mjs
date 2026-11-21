import assert from 'node:assert/strict';

async function surfaces(page, selectors) {
  return page.evaluate((targets) => targets.map((selector) => getComputedStyle(
    document.querySelector(selector),
  ).backgroundColor), selectors);
}

export async function siteChrome(page) {
  return page.evaluate(() => {
    const header = document.querySelector('.reader-header');
    const footer = document.querySelector('.reader-footer');
    const frame = header.querySelector('.reader-frame').getBoundingClientRect();
    const navigation = [...header.querySelectorAll('nav a')].map((a) => [a.textContent, a.getAttribute('href')]);
    return { left: frame.left, width: frame.width, navigation,
      header: getComputedStyle(header).backgroundColor, footer: getComputedStyle(footer).backgroundColor };
  });
}

export async function checkArticlePalette(page) {
  const selectors = ['.reader-site', '.reader-header', '.table-scroll', '.toc', '.code-block pre'];
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await surfaces(page, selectors);
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await surfaces(page, selectors);
  assert.deepEqual(light, [
    'rgb(243, 246, 246)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(229, 237, 237)',
  ]);
  assert.deepEqual(dark, [
    'rgb(16, 20, 26)', 'rgb(21, 27, 35)', 'rgb(21, 27, 35)', 'rgb(21, 27, 35)', 'rgb(13, 17, 23)',
  ]);
  await page.emulateMedia({ colorScheme: 'light' });
}

export async function checkDarkroomPalette(page, viewer, press) {
  const info = viewer.getByRole('button', { name: '媒体信息' });
  if (await info.getAttribute('aria-expanded') !== 'true') await press(info);
  const panel = viewer.locator('[data-photo-inspector]');
  const chart = panel.locator('canvas');
  await chart.waitFor({ state: 'visible' });
  const pixels = () => chart.evaluate((canvas) => canvas.toDataURL());
  const lightPixels = await pixels();
  const selectors = ['.gallery-viewer', '#gallery-viewer-info', '#gallery-viewer-info canvas'];
  assert.deepEqual(await surfaces(page, selectors),
    ['rgb(243, 246, 246)', 'rgb(255, 255, 255)', 'rgb(229, 237, 237)']);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction((before) => document.querySelector('#gallery-viewer-info canvas')
    .toDataURL() !== before, lightPixels);
  assert.deepEqual(await surfaces(page, selectors),
    ['rgb(16, 20, 26)', 'rgb(21, 27, 35)', 'rgb(13, 17, 23)']);
  await press(panel.getByRole('button', { name: '亮度' }));
  assert.equal(await panel.getByRole('button', { name: '亮度' }).getAttribute('aria-pressed'), 'true');
  await page.emulateMedia({ colorScheme: 'light' });
}
