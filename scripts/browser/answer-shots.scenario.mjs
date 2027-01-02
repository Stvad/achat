import {openRoom} from './fixture.mjs'

const SAID = {
 "Before": {
  "msgtype": "m.text",
  "body": "│ Here it is. It puts a small cup beside the time of messages about tea.\n│ \n│ ```\n│ js\n│ /**\n│  * @name Tea time\n│  * @description Shows a cup under messages about tea.\n│  */\n│ \n│ // Any word with \"tea\" at its start counts.\n│ const ABOUT = /\\btea/i\n│ \n│ export default ({messageExtrasFacet, React: {createElement: h}}) =>\n│   messageExtrasFacet.of({\n│     id: 'tea-time/cup', place: 'below',\n│     Component: ({message}) => {\n│       const isAbout = ABOUT.test(message.content.body ?? '')\n│       return isAbout ? h('small', null, 'Cup number ', 1) : null\n│     },\n│   })\n│ // End\n│ ```\n@bea:example.org asked for this. Nobody has checked the code, so read it before you turn it on.",
  "format": "org.matrix.custom.html",
  "formatted_body": "<blockquote>Here it is. It puts a small cup beside the time of messages about tea.<pre><code>js\n/**\n * @name Tea time\n * @description Shows a cup under messages about tea.\n */\n\n// Any word with &#34;tea&#34; at its start counts.\nconst ABOUT = /\\btea/i\n\nexport default ({messageExtrasFacet, React: {createElement: h}}) =&#62;\n  messageExtrasFacet.of({\n    id: 'tea-time/cup', place: 'below',\n    Component: ({message}) =&#62; {\n      const isAbout = ABOUT.test(message.content.body ?? '')\n      return isAbout ? h('small', null, 'Cup number ', 1) : null\n    },\n  })\n// End\n</code></pre></blockquote><p>@bea:example.org asked for this. Nobody has checked the code, so read it before you turn it on.</p>"
 },
 "After": {
  "msgtype": "m.text",
  "body": "│ Here it is. It puts a small cup beside the time of messages about tea.\n│ \n│ ```js\n│ /**\n│  * @name Tea time\n│  * @description Shows a cup under messages about tea.\n│  */\n│ \n│ // Any word with \"tea\" at its start counts.\n│ const ABOUT = /\\btea/i\n│ \n│ export default ({messageExtrasFacet, React: {createElement: h}}) =>\n│   messageExtrasFacet.of({\n│     id: 'tea-time/cup', place: 'below',\n│     Component: ({message}) => {\n│       const isAbout = ABOUT.test(message.content.body ?? '')\n│       return isAbout ? h('small', null, 'Cup number ', 1) : null\n│     },\n│   })\n│ // End\n│ ```\n@bea:example.org asked for this. Nobody has checked the code, so read it before you turn it on.",
  "format": "org.matrix.custom.html",
  "formatted_body": "<blockquote>Here it is. It puts a small cup beside the time of messages about tea.<pre><code class=\"language-js\">/**\n * @name Tea time\n * @description Shows a cup under messages about tea.\n */\n\n// Any word with &#34;tea&#34; at its start counts.\nconst ABOUT = /\\btea/i\n\nexport default ({messageExtrasFacet, React: {createElement: h}}) =&#62;\n  messageExtrasFacet.of({\n    id: 'tea-time/cup', place: 'below',\n    Component: ({message}) =&#62; {\n      const isAbout = ABOUT.test(message.content.body ?? '')\n      return isAbout ? h('small', null, 'Cup number ', 1) : null\n    },\n  })\n// End\n</code></pre></blockquote><p>@bea:example.org asked for this. Nobody has checked the code, so read it before you turn it on.</p>"
 }
}
export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Claude')
  const rooms = {}
  for (const [name, content] of Object.entries(SAID)) {
    rooms[name] = (await bob.createRoom({name, invite: [alice.getUserId()]})).room_id
    await alice.joinRoom(rooms[name])
    await bob.sendMessage(rooms[name], content)
  }
  await page.goto(app)
  await signIn()
  await unlock()
  for (const name of Object.keys(SAID)) {
    for (const [size, width, height] of [['phone', 390, 844], ['computer', 1280, 860]]) {
      await page.setViewportSize({width, height})
      await page.goto(`${app}/#/room/${encodeURIComponent(rooms[name])}`)
      await page.locator('.bubble pre').waitFor()
      if (name === 'After') await page.locator('.bubble pre .code-keyword').first().waitFor()
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({colorScheme})
        await page.waitForTimeout(1200)
        await shot(`${name.toLowerCase()}-${size}-${colorScheme}`)
      }
    }
    step(name)
  }
}
