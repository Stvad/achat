for (const [name, label] of [[/Jonas/, 'chat'], [/Lake weekend/, 'group']]) {
  await go(phone, name)
  await sleep(1500)
  for (const scheme of ['light', 'dark']) await shot(phone, label, scheme)
}
