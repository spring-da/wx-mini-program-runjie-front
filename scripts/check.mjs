import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { XMLValidator } from 'fast-xml-parser'
const root = path.resolve('miniprogram')
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
const builtins = new Set([
  'view',
  'text',
  'image',
  'button',
  'input',
  'textarea',
  'picker',
  'switch',
  'checkbox',
  'checkbox-group',
  'label',
  'block',
  'scroll-view',
  'swiper',
  'swiper-item',
  'navigator',
  'slot',
  'template',
  'import',
  'include',
  'wxs',
  'rich-text',
  'icon',
  'radio',
  'radio-group',
  'form',
  'canvas',
  'page-container',
])
const globalComponents = app.usingComponents || {}
const componentEntries = new Set(Object.values(globalComponents))
function checkTemplate(stem) {
  const template = fs.readFileSync(stem + '.wxml', 'utf8')
  const xml = template.replace(/\{\{[\s\S]*?\}\}/g, (v) =>
    v.replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
  )
  const valid = XMLValidator.validate('<root>' + xml + '</root>', { allowBooleanAttributes: true })
  assert.equal(valid, true, stem + ': ' + JSON.stringify(valid))
  const json = JSON.parse(fs.readFileSync(stem + '.json', 'utf8'))
  const components = { ...globalComponents, ...json.usingComponents }
  for (const entry of Object.values(components)) componentEntries.add(entry)
  for (const [, tag] of template.matchAll(/<([a-z][\w-]*)[\s/>]/g)) {
    assert.ok(builtins.has(tag) || tag in components, `Unknown WXML tag ${tag}: ${stem}`)
  }
  const source = ts.createSourceFile(
    stem + '.ts',
    fs.readFileSync(stem + '.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
  const names = new Set()
  function visit(n) {
    if (ts.isMethodDeclaration(n) && n.name) names.add(n.name.getText(source))
    ts.forEachChild(n, visit)
  }
  visit(source)
  for (const [, event] of template.matchAll(/(?:bind|catch)(?::)?[a-z]+="([\w]+)"/g)) {
    assert.ok(names.has(event), `Missing event handler ${event}: ${stem}`)
  }
}
function checkWxss(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      checkWxss(full)
      continue
    }
    if (!entry.name.endsWith('.wxss')) continue
    const stripped = fs
      .readFileSync(full, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@keyframes[\s\S]*?\{(?:\s*[^{}]*\{[^{}]*\})*\s*\}/g, '')
    for (const [, rawSelector] of stripped.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
      const selector = rawSelector.trim()
      if (!selector) continue
      const barePseudo = /(?:^|[,\s>+~]):(?!root\b)[a-zA-Z]/.test(selector)
      const universal = /(?:^|[,\s>+~])\*(?=[\s.,#:[>+~]|$)/.test(selector)
      assert.equal(barePseudo || universal, false, `Unsupported WXSS selector "${selector}" in ${full}`)
    }
  }
}
for (const page of app.pages) {
  const stem = path.join(root, page)
  for (const ext of ['.ts', '.json', '.wxml', '.wxss'])
    assert.ok(fs.existsSync(stem + ext), 'Missing ' + stem + ext)
  checkTemplate(stem)
}
for (const entry of componentEntries) checkTemplate(path.join(root, entry))
checkWxss(root)
for (const tab of app.tabBar.list) {
  assert.ok(app.pages.includes(tab.pagePath))
  for (const name of ['iconPath', 'selectedIconPath'])
    assert.ok(fs.existsSync(path.join(root, tab[name])))
}
assert.equal(new Set(app.pages).size, app.pages.length)
console.log(
  `Validated ${app.pages.length} pages, ${componentEntries.size} components, WXML events and navigation assets.`,
)
