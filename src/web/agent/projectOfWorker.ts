import type { Project } from "../../shared/types.ts";

/** Like `projectOf` on the server, on the board's `~` folders: the project root, a sub-folder or a worktree (`<root>.worktrees/…`). */
export const projectOfWorker = (
  projects: Project[],
  cwd: string,
  homeDir: string,
) => {
  const folder =
    cwd === "~" || cwd.startsWith("~/") ? `${homeDir}${cwd.slice(1)}` : cwd;
  return projects.find(({ root }) =>
    [root, `${root}.worktrees`].some(
      (parent) => folder === parent || folder.startsWith(`${parent}/`),
    ),
  );
};
