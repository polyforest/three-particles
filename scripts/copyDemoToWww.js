// Copies the built example app (packages/example/dist) into www/demo/, the
// GitHub Pages site's demo folder. Run through `npm run www`, which builds
// first (prewww). www/demo/ is generated and not committed.
import { cpSync, existsSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const from = resolve(root, 'packages/example/dist')
const to = resolve(root, 'www/demo')

if (!existsSync(resolve(from, 'index.html'))) {
    console.error(`${from} has no build; run npm run build first.`)
    process.exit(1)
}
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
console.log(`Copied the example build to ${to}`)
