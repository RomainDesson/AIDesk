import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { toUsageDto } from './usage.ts';

const AT = '2026-10-15T08:00:00.000Z';

describe('plan usage', () => {
    it('should keep the 5-hour and weekly windows, rounded', () => {
        // Given
        const response = {
            subscription_type: 'team',
            rate_limits_available: true,
            rate_limits: {
                five_hour: { utilization: 9.4, resets_at: '2026-10-15T12:00:00+00:00' },
                seven_day: { utilization: 5, resets_at: '2026-10-17T22:00:00+00:00' },
                seven_day_opus: null,
            },
        };

        // When
        const usage = toUsageDto(response, AT);

        // Then
        assert.deepEqual(usage, {
            available: true,
            plan: 'team',
            fiveHour: { utilization: 9, resetsAt: '2026-10-15T12:00:00+00:00' },
            sevenDay: { utilization: 5, resetsAt: '2026-10-17T22:00:00+00:00' },
            fetchedAt: AT,
        });
    });

    it('should leave out a window whose utilization is unknown', () => {
        // Given
        const response = {
            subscription_type: 'max',
            rate_limits_available: true,
            rate_limits: { five_hour: { utilization: null, resets_at: null }, seven_day: { utilization: 40, resets_at: null } },
        };

        // When
        const usage = toUsageDto(response, AT);

        // Then
        assert.equal(usage.fiveHour, undefined);
        assert.deepEqual(usage.sevenDay, { utilization: 40, resetsAt: undefined });
    });

    it('should say limits do not apply to an API-key login', () => {
        // Given
        const response = { subscription_type: null, rate_limits_available: false, rate_limits: null };

        // When
        const usage = toUsageDto(response, AT);

        // Then
        assert.equal(usage.available, false);
        assert.match(usage.error ?? '', /do not apply/);
    });

    it('should report limits not fetched yet as unavailable, so the probe asks again', () => {
        // Given
        const response = { subscription_type: 'team', rate_limits_available: true, rate_limits: null };

        // When
        const usage = toUsageDto(response, AT);

        // Then
        assert.equal(usage.available, false);
        assert.match(usage.error ?? '', /yet/);
    });
});
