/** La note du jour telle que lue sur le disque; `text` vaut null quand elle n'existe pas encore. */
export type TodoNote = { date: string; text: string | null; mtimeMs: number }

declare module 'claude-code' {
  interface PluginState {
    'todo-du-jour': { note: Shaped<TodoNote> }
  }
}
