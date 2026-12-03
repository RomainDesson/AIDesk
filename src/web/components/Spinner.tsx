import { useEffect, useState } from 'react';

import { spinnerFrame } from '../terminal.ts';

const FRAME_MS = 80;

const clockTick = () => Math.floor(Date.now() / FRAME_MS);

/** The braille activity spinner. The tick comes from the clock, so every spinner on screen shows the same frame. */
export const Spinner = ({ label }: { label?: string }) => {
    const [tick, setTick] = useState(clockTick);
    useEffect(() => {
        const timer = setInterval(() => setTick(clockTick()), FRAME_MS);
        return () => clearInterval(timer);
    }, []);
    return (
        <span className="spinner" aria-label={label} aria-hidden={label ? undefined : true}>
            {spinnerFrame(tick)}
        </span>
    );
};
