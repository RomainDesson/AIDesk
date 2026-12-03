import {
  FileStack,
  FolderGit2,
  GitPullRequest,
  Hexagon,
  History,
  Layers,
  LayoutDashboard,
  Settings,
  Ticket,
} from "lucide-react";
import { useEffect } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";

import { projectOfWorker } from "../agent/projectOfWorker.ts";
import { needsYou, useWorkersBoard } from "../agent/useWorkersBoard.ts";
import {
  useConfig,
  useHost,
  useMyPrs,
  useMyTickets,
  useProjects,
} from "../api.ts";
import { RULE_WIDTH, stateGlyph, titledRule } from "../terminal.ts";
import { UsageMeter } from "./UsageMeter.tsx";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `nav-link${isActive ? " active" : ""}`;

/** "(2) AIDesk" in the tab when two workers wait for you. */
const useNeedsYouTitle = (count: number) => {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) AIDesk` : "AIDesk";
  }, [count]);
};

export const Sidebar = () => {
  // Modules turned off in Settings lose their entries, counters and section. Nothing shows until the config is read.
  const modules = useConfig().data?.modules;
  const projects = useProjects().data ?? [];
  const homeDir = useHost().data?.homeDir;
  const location = useLocation();
  const board = useWorkersBoard();
  const myTickets = useMyTickets(modules?.jira ?? false);
  const ticketCount = modules?.jira ? (myTickets.data?.tickets.length ?? 0) : 0;
  const myPrs = useMyPrs(modules?.github ?? false);
  const prCount = myPrs.data?.prs.length ?? 0;

  const liveWorkers = [...(board.data ?? [])]
    .filter((worker) => worker.state !== "stopped")
    .sort(
      (a, b) =>
        Number(needsYou(b)) - Number(needsYou(a)) ||
        b.lastActivity - a.lastActivity,
    );
  const needsYouCount = (board.data ?? []).filter(needsYou).length;
  useNeedsYouTitle(needsYouCount);

  // The Desk shows one orchestrator at a time: `?project=<slug>`, none for General.
  const onDesk = location.pathname === "/";
  const activeSlug = onDesk
    ? (new URLSearchParams(location.search).get("project") ?? undefined)
    : undefined;
  const waitingSlugs = new Set(
    homeDir === undefined
      ? []
      : (board.data ?? [])
          .filter(needsYou)
          .flatMap(
            (worker) =>
              projectOfWorker(projects, worker.cwd, homeDir)?.slug ?? [],
          ),
  );

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="sidebar__brand">
        <Hexagon size={20} color="var(--accent)" fill="var(--accent)" />
        AIDesk
      </div>

      <div className="sidebar__scroll">
        <div>
          <NavLink to="/" end className={navClass}>
            <LayoutDashboard size={16} />{" "}
            <span className="nav-link__label">Desk</span>
            {needsYouCount > 0 && (
              <span
                className="nav-badge"
                aria-label={`${needsYouCount} workers need you`}
              >
                {needsYouCount}
              </span>
            )}
          </NavLink>
          {modules?.features && (
            <NavLink to="/features" end className={navClass}>
              <Layers size={16} />{" "}
              <span className="nav-link__label">Features</span>
            </NavLink>
          )}
          <NavLink to="/tickets" className={navClass}>
            <Ticket size={16} />{" "}
            <span className="nav-link__label">My tickets</span>
            {ticketCount > 0 && (
              <span
                className="nav-count"
                aria-label={`${ticketCount} open tickets assigned to you`}
              >
                {ticketCount}
              </span>
            )}
          </NavLink>
          {modules?.github && (
            <NavLink to="/prs" className={navClass}>
              <GitPullRequest size={16} />{" "}
              <span className="nav-link__label">My PRs</span>
              {prCount > 0 && (
                <span className="nav-count" aria-label={`${prCount} open PRs`}>
                  {prCount}
                </span>
              )}
            </NavLink>
          )}
          <NavLink to="/projects" className={navClass}>
            <FolderGit2 size={16} />{" "}
            <span className="nav-link__label">Projects</span>
          </NavLink>
          <NavLink to="/sessions" className={navClass}>
            <History size={16} />{" "}
            <span className="nav-link__label">Sessions</span>
          </NavLink>
          {modules?.artifacts && (
            <NavLink to="/artifacts" className={navClass}>
              <FileStack size={16} />{" "}
              <span className="nav-link__label">Artifacts</span>
            </NavLink>
          )}
          <NavLink to="/settings" className={navClass}>
            <Settings size={16} />{" "}
            <span className="nav-link__label">Settings</span>
          </NavLink>
        </div>

        {liveWorkers.length > 0 && (
          <div role="group" aria-label="Workers">
            <div className="sidebar__section-title rule" aria-hidden="true">
              {titledRule("Workers", RULE_WIDTH)}
            </div>
            {liveWorkers.map((worker) => {
              const state = needsYou(worker) ? "requires_action" : worker.state;
              return (
                <NavLink
                  key={worker.id}
                  to={`/workers/${worker.id}`}
                  className={navClass}
                >
                  <span className={`dot dot--${state}`} aria-hidden="true">
                    {stateGlyph(state)}
                  </span>
                  <span className="nav-link__label">{worker.title}</span>
                </NavLink>
              );
            })}
          </div>
        )}

        <div role="group" aria-label="Projects">
          <div className="sidebar__section-title rule" aria-hidden="true">
            {titledRule("Projects", RULE_WIDTH)}
          </div>
          <Link
            to="/"
            className={`nav-link${onDesk && !activeSlug ? " active" : ""}`}
            aria-current={onDesk && !activeSlug ? "page" : undefined}
          >
            <span className="nav-link__label">General</span>
          </Link>
          {projects.map((project) => {
            const active = activeSlug === project.slug;
            const waiting = waitingSlugs.has(project.slug);
            return (
              <Link
                key={project.slug}
                to={`/?project=${encodeURIComponent(project.slug)}`}
                className={`nav-link${active ? " active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <span className="nav-link__label">{project.name}</span>
                {waiting && (
                  <span
                    className="dot dot--requires_action"
                    role="img"
                    aria-label="A worker needs you"
                  >
                    {stateGlyph("requires_action")}
                  </span>
                )}
              </Link>
            );
          })}
          {projects.length === 0 && (
            <NavLink to="/projects" className={navClass}>
              <span className="nav-link__label">Add a project</span>
            </NavLink>
          )}
        </div>
      </div>

      <UsageMeter />
    </nav>
  );
};
