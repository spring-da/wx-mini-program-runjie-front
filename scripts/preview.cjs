const fs = require('fs')
const path = require('path')
const automator = require('miniprogram-automator')
;(async () => {
  const mini = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' })
  const errors = []
  mini.on('exception', (e) => errors.push(e))
  const out = path.resolve('.cache/preview')
  fs.mkdirSync(out, { recursive: true })
  try {
    const page = await mini.reLaunch('/pages/index/index')
    await page.waitFor(async () => !(await page.data('loading')))
    console.log('Home:', JSON.stringify({ path: page.path, error: await page.data('error') }))
    await mini.screenshot({ path: path.join(out, 'home.png') })
    for (const route of ['/pages/catalog/catalog', '/pages/consult/consult', '/pages/mine/mine']) {
      const p = await mini.switchTab(route)
      await p.waitFor(800)
      console.log('Page:', JSON.stringify({ path: p.path, error: await p.data('error') }))
      await mini.screenshot({ path: path.join(out, p.path.split('/').pop() + '.png') })
    }
    console.log('Runtime exceptions:', JSON.stringify(errors))
    if (errors.length) process.exitCode = 1
  } finally {
    await mini.disconnect()
  }
})().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
