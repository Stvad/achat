const home = async page => { await page.evaluate(() => { location.hash = '#/' }); await sleep(700) }
for (const page of [phone, computer]) {
  if (page === phone) await home(page)
  else await go(page, /Jonas/)
  await sleep(1500)
  for (const scheme of ['light', 'dark']) await shot(page, 'list', scheme)
}
