import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { TodoNote } from '../types'

// Set at install time, never hard-coded: see ../README.md.
//   TODO_DU_JOUR_VAULT     folder of the notes vault (required)
//   TODO_DU_JOUR_JOURNAL   journal folder inside the vault (default "Journal")
// The daily note is <vault>/<journal>/YYYY/MM/YYYY-MM-DD.md.
const DEFAULT_JOURNAL = 'Journal'
const PANE = 'todo'
const TITLE = 'Ma todo'
const SECTIONS = ['Quotidien', 'Tâches du jour']
const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
const POLL_MS = 2000
const DATE_CHECK_MS = 60_000

const EMPTY: TodoNote = { date: '', text: null, mtimeMs: 0 }
// Change the tag when TodoNote changes: it declines what an earlier version stored.
const note = atom({ plugin: 'todo-du-jour', key: 'note' } as const, EMPTY, {
  shape: 'note-1',
})

/** One list line of a section; `line` is its index in the note and `raw` its exact text. */
type Item = {
  isTask: boolean
  isDone: boolean
  text: string
  depth: number
  line: number
  raw: string
}
type Section = { title: string; items: Item[] }

type Setting = { vault: string; journal: string }

export const notePath = ({ vault, journal }: Setting, date: string) =>
  `${vault}/${journal}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`

// Filled at session start, read by the pane and the checkbox handler.
let setting: Setting = { vault: '', journal: DEFAULT_JOURNAL }

/** Reads the setting from the environment of the Claude Code process. */
const readSetting = async ($: EngineInterface): Promise<Setting> => {
  const read = async (name: string) =>
    (await $.process.run(['sh', '-c', `printf %s "$${name}"`])).stdout.trim()
  const vault = (await read('TODO_DU_JOUR_VAULT')).replace(/\/+$/, '')
  const journal = (await read('TODO_DU_JOUR_JOURNAL')) || DEFAULT_JOURNAL

  return { vault, journal }
}

export const parseSections = (text: string): Section[] => {
  const sections: Section[] = []
  let current: Section | undefined
  text.split('\n').forEach((raw, line) => {
    const heading = raw.match(/^#{1,6}\s+(.*?)\s*$/)
    if (heading) {
      const title = heading[1] ?? ''
      current = SECTIONS.includes(title) ? { title, items: [] } : undefined
      if (current) sections.push(current)
      return
    }
    if (!current) return
    const item = raw.match(/^([ \t]*)[-*+] (?:\[([ xX])\] )?(.*)$/)
    if (!item) return
    const [, indent = '', box, content = ''] = item
    const width = indent.replace(/\t/g, '    ').length
    current.items.push({
      isTask: box !== undefined,
      isDone: box === 'x' || box === 'X',
      text: content,
      depth: width === 0 ? 0 : Math.max(1, Math.floor(width / 4)),
      line,
      raw,
    })
  })

  return sections
}

/** Flips the checkbox of one line; undefined when that line is no longer in the note. */
export const toggleLine = (text: string, line: number, raw: string) => {
  const lines = text.split('\n')
  const index = lines[line] === raw ? line : lines.indexOf(raw)
  const found = lines[index]
  if (index < 0 || found === undefined) return undefined
  lines[index] = found.replace(/\[([ xX])\]/, (_, mark: string) =>
    mark === ' ' ? '[x]' : '[ ]',
  )

  return lines.join('\n')
}

const dayLabel = (date: string) => {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number)
  const weekday = DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ''

  return `${weekday} ${date.slice(8, 10)}/${date.slice(5, 7)}`
}

const toggle = async ($: EngineInterface, setting: Setting, date: string, item: Item) => {
  const path = notePath(setting, date)
  const changed = toggleLine(await $.fs.read(path), item.line, item.raw)
  if (changed === undefined) {
    $.ui.toast('La note a changé entre-temps, réessaie.')

    return
  }
  await $.fs.write(path, changed)
  await update($, note, current => ({ ...current, text: changed }))
  // Only a task the person just checked tells Claude, so it can ask for a link to keep.
  if (!item.isDone) {
    void $.prompt.submit({ text: checkedMessage(date, item.text) })
  }
}

export const checkedMessage = (date: string, task: string) =>
  `Tâche cochée dans le panneau « Ma todo » (note du ${date}) : « ${task} »`

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'todo',
      description: 'Ouvre le panneau des tâches du jour',
    })

    setting = await readSetting($)
    if (!setting.vault) {
      $.ui.toast('todo-du-jour : définis TODO_DU_JOUR_VAULT (voir le README du mod).')

      return next(e)
    }

    let today = ''
    let checkedAt = 0
    let seenPath = ''
    let seenMtime = -1

    const refresh = async () => {
      const now = await $.clock.now()
      if (!today || now - checkedAt > DATE_CHECK_MS) {
        const { stdout } = await $.process.run(['date', '+%Y-%m-%d'])
        today = stdout.trim()
        checkedAt = now
      }
      const path = notePath(setting, today)
      const exists = await $.fs.exists(path)
      const mtimeMs = exists ? (await $.fs.stat(path)).mtimeMs : 0
      if (path === seenPath && mtimeMs === seenMtime) return
      const text = exists ? await $.fs.read(path) : null
      seenPath = path
      seenMtime = mtimeMs
      await update($, note, () => ({ date: today, text, mtimeMs }))
    }

    await refresh().catch(() => undefined)
    $.clock.every(POLL_MS, () => {
      void refresh().catch(() => undefined)
    })
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'todo' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Panneau « Ma todo » ouvert.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { date, text } = await read($, note)
    if (!date) return <Text dimColor>Chargement…</Text>

    const title = <Text bold>{dayLabel(date)}</Text>
    if (text === null) {
      return (
        <Box flexDirection="column" gap={1}>
          {title}
          <Text dimColor>Pas encore de note pour aujourd'hui.</Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {title}
        {parseSections(text).map(section => {
          const tasks = section.items.filter(one => one.isTask && one.depth === 0)
          const done = tasks.filter(one => one.isDone).length

          return (
            <Box flexDirection="column">
              <Text bold>
                {section.title} <Text dimColor>· {done}/{tasks.length}</Text>
              </Text>
              {section.items.length === 0 && (
                <Text dimColor italic>
                  Rien pour l'instant
                </Text>
              )}
              {section.items.map(item => {
                const indent = '   '.repeat(item.depth)
                const label = item.text.replace(/`/g, '')
                if (!item.isTask) {
                  return (
                    <Text dimColor>
                      {indent}• {label}
                    </Text>
                  )
                }

                return (
                  <Button
                    key={`ligne-${item.line}`}
                    plain
                    onPress={() => {
                      void toggle($, setting, date, item)
                    }}
                  >
                    {indent}
                    {item.isDone ? '☑' : '☐'}{' '}
                    <Text dimColor={item.isDone} strikethrough={item.isDone}>
                      {label}
                    </Text>
                  </Button>
                )
              })}
            </Box>
          )
        })}
      </Box>
    )
  })
}
