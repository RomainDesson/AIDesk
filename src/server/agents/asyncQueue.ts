/** A push-based AsyncIterable: an agent session feeds user messages into a long-running SDK query. */
export const createAsyncQueue = <T>() => {
    const buffer: T[] = [];
    const waiters: ((result: IteratorResult<T>) => void)[] = [];
    let ended = false;

    const push = (value: T) => {
        if (ended) {
            throw new Error('Queue is closed');
        }
        const waiter = waiters.shift();
        if (waiter) {
            waiter({ value, done: false });
        } else {
            buffer.push(value);
        }
    };

    const end = () => {
        ended = true;
        waiters.splice(0).forEach((waiter) => waiter({ value: undefined, done: true }));
    };

    const iterable: AsyncIterable<T> = {
        [Symbol.asyncIterator]: () => ({
            next: () => {
                const value = buffer.shift();
                if (value !== undefined) {
                    return Promise.resolve({ value, done: false });
                }
                if (ended) {
                    return Promise.resolve({ value: undefined, done: true });
                }
                return new Promise<IteratorResult<T>>((resolve) => waiters.push(resolve));
            },
            return: () => {
                end();
                return Promise.resolve({ value: undefined, done: true });
            },
        }),
    };

    return { push, end, iterable };
};
