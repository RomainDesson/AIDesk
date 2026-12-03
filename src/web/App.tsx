import type { ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';

import type { AppModule } from '../shared/types.ts';
import { ApiError, useConfig, useHost } from './api.ts';
import { LinkTargetsProvider } from './components/Markdown.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { DeskPage } from './desk/DeskPage.tsx';
import { ArtifactsPage } from './pages/ArtifactsPage.tsx';
import { FeaturePage } from './pages/FeaturePage.tsx';
import { FeaturesPage } from './pages/FeaturesPage.tsx';
import { MyPrsPage } from './pages/MyPrsPage.tsx';
import { MyTicketsPage } from './pages/MyTicketsPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { SessionPage } from './pages/SessionPage.tsx';
import { SessionsPage } from './pages/SessionsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { WorkerPage } from './pages/WorkerPage.tsx';

const NotAuthenticated = () => (
    <div className="page">
        <div className="callout callout--warning">
            <h2>Not connected</h2>
            <p>
                Open the link printed by the server in your terminal (<code>http://127.0.0.1:…/auth?token=…</code>). It sets a
                cookie for this browser only.
            </p>
        </div>
    </div>
);

/** The page of a module while it is on, a notice once it is turned off in Settings. */
const ModulePage = ({ module, children }: { module: AppModule; children: ReactNode }) => {
    const config = useConfig();
    if (!config.data) {
        return null;
    }
    return config.data.modules[module] ? <>{children}</> : <div className="page muted">Module désactivé dans les réglages</div>;
};

export const App = () => {
    // Cheap probe: tells apart "not authenticated" from a working session.
    const probe = useConfig();
    const host = useHost();
    if (probe.error instanceof ApiError && probe.error.status === 401) {
        return <NotAuthenticated />;
    }

    return (
        <LinkTargetsProvider jiraSiteUrl={probe.data?.jira.siteUrl} homeDir={host.data?.homeDir}>
            <div className="app">
                <Sidebar />
                <main className="main">
                    <Routes>
                        <Route path="/" element={<DeskPage />} />
                        <Route
                            path="/features"
                            element={
                                <ModulePage module="features">
                                    <FeaturesPage />
                                </ModulePage>
                            }
                        />
                        <Route
                            path="/features/:slug"
                            element={
                                <ModulePage module="features">
                                    <FeaturePage />
                                </ModulePage>
                            }
                        />
                        <Route path="/tickets" element={<MyTicketsPage />} />
                        <Route
                            path="/prs"
                            element={
                                <ModulePage module="github">
                                    <MyPrsPage />
                                </ModulePage>
                            }
                        />
                        <Route path="/projects" element={<ProjectsPage />} />
                        <Route path="/sessions" element={<SessionsPage />} />
                        <Route path="/sessions/:id" element={<SessionPage />} />
                        <Route
                            path="/artifacts"
                            element={
                                <ModulePage module="artifacts">
                                    <ArtifactsPage />
                                </ModulePage>
                            }
                        />
                        <Route path="/workers/:id" element={<WorkerPage />} />
                        <Route path="/settings" element={<SettingsPage />} />
                        <Route path="*" element={<div className="page muted">Page not found.</div>} />
                    </Routes>
                </main>
            </div>
        </LinkTargetsProvider>
    );
};
