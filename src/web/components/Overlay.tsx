import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

const useEscape = (onClose: () => void) => {
    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [onClose]);
};

type DrawerProps = { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; onClose: () => void; children: ReactNode };

export const Drawer = ({ title, subtitle, actions, onClose, children }: DrawerProps) => {
    useEscape(onClose);
    return (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <aside className="drawer" role="dialog" aria-modal="true">
                <header className="drawer__header">
                    <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                        {subtitle}
                        <h2>{title}</h2>
                    </div>
                    {actions}
                    <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
                        <X size={16} />
                    </button>
                </header>
                <div className="drawer__body">{children}</div>
            </aside>
        </div>
    );
};

type DialogProps = { title: string; onClose: () => void; children: ReactNode };

export const Dialog = ({ title, onClose, children }: DialogProps) => {
    useEscape(onClose);
    return (
        <div className="overlay overlay--center" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
                <div className="row">
                    <h2>{title}</h2>
                    <span className="spacer" />
                    <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
                        <X size={16} />
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
};
