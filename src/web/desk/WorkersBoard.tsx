import {
  Bot,
  FolderOpen,
  Layers,
  MessageCircleQuestion,
  User,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import type { PendingPrompt, Project, WorkerInfo } from "../../shared/types.ts";
import { worktreePlace } from "../../shared/worktreePlace.ts";
import { useConfig, useDismissWorker, useHost, useProjects } from "../api.ts";
import { formatCost } from "../agent/Conversation.tsx";
import { liveSocket } from "../agent/liveSocket.ts";
import { projectOfWorker } from "../agent/projectOfWorker.ts";
import { needsYou, useWorkersBoard } from "../agent/useWorkersBoard.ts";
import {
  LinkTargetsProvider,
  MarkdownPreview,
} from "../components/Markdown.tsx";
import { QueryState } from "../components/QueryState.tsx";
import { Spinner } from "../components/Spinner.tsx";
import { shortPath, timeAgo } from "../format.ts";
import { RULE_WIDTH, stateGlyph, titledRule } from "../terminal.ts";
import { PlanSection } from "./PlanSection.tsx";

const byRecent = (a: WorkerInfo, b: WorkerInfo) =>
  b.lastActivity - a.lastActivity;

type Sections = {
  needsYou: WorkerInfo[];
  running: WorkerInfo[];
  idle: WorkerInfo[];
  stopped: WorkerInfo[];
};

export const groupWorkers = (workers: WorkerInfo[]): Sections => {
  const sections: Sections = {
    needsYou: [],
    running: [],
    idle: [],
    stopped: [],
  };
  [...workers].sort(byRecent).forEach((worker) => {
    if (needsYou(worker)) {
      sections.needsYou.push(worker);
    } else if (worker.state === "running" || worker.state === "starting") {
      sections.running.push(worker);
    } else if (worker.state === "stopped") {
      sections.stopped.push(worker);
    } else {
      sections.idle.push(worker);
    }
  });
  return sections;
};

export const PromptLine = ({
  worker,
  prompt,
}: {
  worker: WorkerInfo;
  prompt: PendingPrompt;
}) => {
  const navigate = useNavigate();
  const decide = (decision: "allow" | "deny") =>
    liveSocket.send({
      type: "permission",
      agentId: worker.id,
      requestId: prompt.requestId,
      decision,
    });

  return (
    <div className="worker-card__prompt">
      <div className="worker-card__prompt-text">
        <span className="mono">{prompt.toolName}</span>
        <span className="ellipsis" title={prompt.summary}>
          {prompt.summary}
        </span>
      </div>
      <div className="row" style={{ gap: 6 }}>
        {prompt.needsWorkerView ? (
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => navigate(`/workers/${worker.id}`)}
          >
            <MessageCircleQuestion size={13} /> Answer
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn--small btn--primary"
              onClick={() => decide("allow")}
            >
              Allow
            </button>
            <button
              type="button"
              className="btn btn--small btn--danger"
              onClick={() => decide("deny")}
            >
              Deny
            </button>
          </>
        )}
      </div>
    </div>
  );
};

/** Opens a worker in the Desk's side panel, keeping the other URL parameters (prefill…). */
export const useOpenWorkerPanel = () => {
  const [params, setParams] = useSearchParams();
  return (workerId: string) => {
    const next = new URLSearchParams(params);
    next.set("worker", workerId);
    setParams(next);
  };
};

const WorkerCard = ({ worker }: { worker: WorkerInfo }) => {
  const dismiss = useDismissWorker();
  const openPanel = useOpenWorkerPanel();
  // The feature page is gone while features is off: the badge stays, as plain text.
  const modules = useConfig().data?.modules;
  const projects = useProjects().data;
  const homeDir = useHost().data?.homeDir;
  const project =
    projects && homeDir !== undefined
      ? projectOfWorker(projects, worker.cwd, homeDir)
      : undefined;
  const lastText =
    needsYou(worker) || worker.state === "running"
      ? undefined
      : worker.lastText;
  const place = worktreePlace(worker.cwd);
  const ticketKeys =
    place?.ticket && !worker.ticketKeys.includes(place.ticket)
      ? [...worker.ticketKeys, place.ticket]
      : worker.ticketKeys;
  const state = needsYou(worker) ? "requires_action" : worker.state;

  return (
    <article
      className={`worker-card worker-card--${needsYou(worker) ? "needs-you" : worker.state}`}
      aria-label={worker.title}
    >
      <div className="worker-card__head">
        {state === "running" ? (
          <Spinner />
        ) : (
          <span className={`dot dot--${state}`} aria-hidden="true">
            {stateGlyph(state)}
          </span>
        )}
        <button
          type="button"
          className="worker-card__title worker-card__title--button ellipsis"
          onClick={() => openPanel(worker.id)}
          title="Quick view"
        >
          {worker.title}
        </button>
        {worker.state === "stopped" && (
          <button
            type="button"
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            title="Dismiss from the board"
            aria-label={`Dismiss ${worker.title}`}
            onClick={() => dismiss.mutate(worker.id)}
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="worker-card__meta">
        {project && (
          <span className="badge" title={project.root}>
            {project.name}
          </span>
        )}
        {worker.featureSlug &&
          (modules?.features ? (
            <Link
              to={`/features/${worker.featureSlug}`}
              className="badge badge--accent"
              style={{ textDecoration: "none" }}
            >
              <Layers size={11} /> {worker.featureSlug}
            </Link>
          ) : (
            <span className="badge badge--accent">
              <Layers size={11} /> {worker.featureSlug}
            </span>
          ))}
        {ticketKeys.map((key) => (
          <span key={key} className="key">
            {key}
          </span>
        ))}
        <span className="worker-card__cwd" title={worker.cwd}>
          <FolderOpen size={11} /> {shortPath(worker.cwd)}
        </span>
      </div>

      {worker.pendingPrompts.map((prompt) => (
        <PromptLine key={prompt.requestId} worker={worker} prompt={prompt} />
      ))}

      {lastText && (
        <LinkTargetsProvider cwd={worker.cwd} repo={worker.repo}>
          <MarkdownPreview className="worker-card__last">
            {lastText}
          </MarkdownPreview>
        </LinkTargetsProvider>
      )}

      <div className="worker-card__foot">
        <span className="row" style={{ gap: 3 }}>
          {worker.createdBy === "dispatcher" ? (
            <Bot size={11} />
          ) : (
            <User size={11} />
          )}
          {worker.createdBy === "dispatcher" ? "orchestrator" : "you"}
        </span>
        <span>· {timeAgo(worker.lastActivity)}</span>
        {worker.costUsd > 0 && <span>· {formatCost(worker.costUsd)}</span>}
      </div>
    </article>
  );
};

type SectionProps = {
  title: string;
  workers: WorkerInfo[];
  collapsible?: boolean;
  tone?: "alert";
};

const Section = ({
  title,
  workers,
  collapsible = false,
  tone,
}: SectionProps) => {
  const [open, setOpen] = useState(!collapsible);
  if (workers.length === 0) {
    return null;
  }
  const label = `${title} (${workers.length})`;
  const className = `board-section__title rule${tone === "alert" ? " board-section__title--alert" : ""}`;
  return (
    <section className="board-section" aria-label={title}>
      {collapsible ? (
        <button
          type="button"
          className={`${className} board-section__toggle`}
          aria-label={label}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {titledRule(`${open ? "▾" : "▸"} ${label}`, RULE_WIDTH)}
        </button>
      ) : (
        <h3 className={className} aria-label={label}>
          {titledRule(label, RULE_WIDTH)}
        </h3>
      )}
      {open && (
        <div className="board-section__cards">
          {workers.map((worker) => (
            <WorkerCard key={worker.id} worker={worker} />
          ))}
        </div>
      )}
    </section>
  );
};

/** `project`: the orchestrator selected on the Desk, whose plan shows above the workers. The workers are those of every project. */
export const WorkersBoard = ({ project }: { project: string | undefined }) => {
  const board = useWorkersBoard();

  return (
    <div className="board">
      <header className="board__header">
        <h2>Workers</h2>
      </header>
      <div className="board__scroll">
        <PlanSection workers={board.data} project={project} />
        <QueryState query={board} label="Loading workers">
          {(workers) => {
            if (workers.length === 0) {
              return (
                <div className="empty small">
                  No worker yet. Ask the orchestrator for something: it starts a
                  worker and it shows up here.
                </div>
              );
            }
            const sections = groupWorkers(workers);
            return (
              <>
                <Section
                  title="Needs you"
                  workers={sections.needsYou}
                  tone="alert"
                />
                <Section title="Running" workers={sections.running} />
                <Section title="Idle" workers={sections.idle} />
                <Section
                  title="Stopped"
                  workers={sections.stopped}
                  collapsible
                />
              </>
            );
          }}
        </QueryState>
      </div>
    </div>
  );
};
