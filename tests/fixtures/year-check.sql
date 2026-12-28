-- Only for the synthetic history in ci-seed.sql. Keep both offsets across a clock change.
SET TIME ZONE 'America/Toronto';
SELECT json_agg(night ORDER BY night.day)
FROM (
    SELECT n.day, n.total_sleep AS sleep, n.deep_sleep AS deep, n.average_hrv AS hrv,
           n.light_sleep AS light, n.rem_sleep AS rem, n.lowest_heart_rate AS low, n.bedtime_start, n.bedtime_end,
           s.score AS "sleepScore", r.score AS readiness, a.steps
    FROM sleep_primary n
    LEFT JOIN daily_sleep s ON s.day = n.day
    LEFT JOIN daily_readiness r ON r.day = n.day
    LEFT JOIN daily_activity a ON a.day = n.day - 1
    WHERE n.id LIKE 'ci-sleep-%'
) night;
