import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import editions from './personal-editions.json'

export function personalPackage(resources: string): keyof typeof editions | undefined {
  const marker = join(resources, 'orca-personal-edition')
  if (!existsSync(marker)) return
  const edition = readFileSync(marker, 'utf8')
  if (edition !== 'development' && edition !== 'production')
    throw new Error('Invalid personal package.')
  return edition
}

export function personalNodePackage(entry = process.argv[1]): keyof typeof editions | undefined {
  if (!entry) return
  const root = resolve(dirname(entry), '../..')
  if (basename(root) !== 'app.asar.unpacked') return
  return personalPackage(dirname(root))
}
