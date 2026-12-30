await go(computer, /Lake weekend/)
await sleep(1500)
for (const scheme of ['light', 'dark']) await shot(computer, 'group', scheme)
